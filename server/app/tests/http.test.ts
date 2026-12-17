/** HTTP routes, invites, party size and rate limits against a live server. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchMaker } from "@colyseus/core";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import type { BuddyGateway, PartyLink } from "../src/buddy.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

let app: PartyServer;
let base = "";
let ws = "";
const gatewayCalls: string[] = [];

class RecordingGateway implements BuddyGateway {
  link?: PartyLink;
  attach(link: PartyLink) { this.link = link; }
  onMemberJoined(memberId: string) { gatewayCalls.push(`joined:${memberId}`); }
  onChat(memberId: string, text: string) {
    gatewayCalls.push(`chat:${memberId}:${text}`);
    // A buddy can pitch on its member's behalf through the link.
    const r = this.link!.act("addCard", { authorId: memberId, kind: "pitch", title: text.slice(0, 50), oneLine: text });
    this.say(memberId, r.ok ? "pinned it to the Board" : `could not: ${r.error.code}`);
  }
  say(memberId: string, text: string) { this.link!.say(memberId, text); }
}

before(async () => {
  const web = mkdtempSync(join(tmpdir(), "bp-web-"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>shell</title>");
  writeFileSync(join(web, "app.js"), "console.log(1)");
  const config = await testConfig({ webDir: web, publicUrl: "https://party.example.test" });
  app = createPartyServer(config, {
    buddies: () => new RecordingGateway(),
    rate: { perSecond: 1, burst: 5 },
    chatRate: { perSecond: 0.1, burst: 2 },
    createPerMinute: 30,
  });
  await app.listen();
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
});
after(async () => app.close());

test("health", async () => {
  const r = await fetch(`${base}/health`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.protocol, PROTOCOL_VERSION);
});

test("POST /parties accepts {} and validates the body", async () => {
  const r = await postJson(base, "/parties", {});
  assert.equal(r.status, 201);
  assert.match(r.json.partyId, /^p_[A-Za-z0-9]{12}$/);
  assert.ok(r.json.hostToken.length >= 40);
  assert.equal(r.json.inviteUrl, `https://party.example.test/join/${r.json.inviteToken}`);
  assert.equal((await postJson(base, "/parties", { hostName: "" })).status, 400);
  assert.equal((await postJson(base, "/parties", { budgetUsd: -1 })).status, 400);
  assert.equal((await postJson(base, "/parties", { surprise: true })).status, 400);
  const info = await (await fetch(`${base}/parties/${r.json.partyId}`)).json();
  assert.equal(info.phase, "lobby");
  assert.equal((await fetch(`${base}/parties/p_nope`)).status, 404);
});

test("invites: unknown 404, new invite with expiry, revoke 410, host only", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Ana" });
  assert.equal((await fetch(`${base}/invite/nope`)).status, 404);
  const auth = { authorization: `Bearer ${p.hostToken}` };
  assert.equal((await postJson(base, `/parties/${p.partyId}/invites`, {})).status, 403);
  const { status, json: inv } = await postJson(base, `/parties/${p.partyId}/invites`, { ttlSeconds: 3600 }, auth);
  assert.equal(status, 201);
  assert.ok(inv.expiresAt > Date.now());
  assert.equal((await fetch(`${base}/invite/${inv.inviteToken}`)).status, 200);
  // Another party's host cannot revoke it.
  const { json: other } = await postJson(base, "/parties", {});
  const otherDel = await fetch(`${base}/parties/${other.partyId}/invites/${inv.inviteToken}`, { method: "DELETE", headers: { authorization: `Bearer ${other.hostToken}` } });
  assert.equal(otherDel.status, 404);
  const del = await fetch(`${base}/parties/${p.partyId}/invites/${inv.inviteToken}`, { method: "DELETE", headers: auth });
  assert.equal(del.status, 204);
  assert.equal((await fetch(`${base}/invite/${inv.inviteToken}`)).status, 410);
  await assert.rejects(Friend.join(ws, p.partyId, { name: "Late", inviteToken: inv.inviteToken }));
  // The original invite still works; an invite of another party does not.
  const ok = await (await Friend.join(ws, p.partyId, { name: "Ben", inviteToken: p.inviteToken })).ready();
  await assert.rejects(Friend.join(ws, p.partyId, { name: "Eve", inviteToken: other.inviteToken }));
  // Exactly one credential.
  await assert.rejects(Friend.join(ws, p.partyId, { name: "Eve", inviteToken: p.inviteToken, hostToken: p.hostToken }));
  await assert.rejects(Friend.join(ws, p.partyId, { name: "Eve" }));
  await ok.room.leave(true);
});

test("party size: 6 people max, the 7th is refused", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Ana" });
  const people: Friend[] = [];
  people.push(await (await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken })).ready());
  for (const n of ["B", "C", "D", "E", "F"]) people.push(await (await Friend.join(ws, p.partyId, { name: n, inviteToken: p.inviteToken })).ready());
  await until(() => people[0].board!.members.length === 6, "6 members");
  await assert.rejects(Friend.join(ws, p.partyId, { name: "G", inviteToken: p.inviteToken }));
  const info = await (await fetch(`${base}/invite/${p.inviteToken}`)).json();
  assert.equal(info.full, true);
  // A member can still open a second tab with their member token, but not a third.
  const tab2 = await (await Friend.join(ws, p.partyId, { memberToken: people[1].welcome!.memberToken })).ready();
  assert.equal(tab2.welcome!.memberId, people[1].welcome!.memberId);
  assert.equal(tab2.welcome!.memberToken, people[1].welcome!.memberToken, "a member token join reuses the token");
  await assert.rejects(Friend.join(ws, p.partyId, { memberToken: people[1].welcome!.memberToken }));
  await tab2.room.leave(true);
  await until(() => people[0].board!.members.find((m) => m.id === people[1].welcome!.memberId)?.connected === true, "still connected via first tab");
  for (const f of people) await f.room.leave(true);
});

test("rate limits: Board messages and buddy chat", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Ana" });
  const ana = await (await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken })).ready();
  for (let i = 0; i < 8; i++) ana.send({ type: "set-mode", mode: i % 2 ? "everyone" : "inspire" });
  await ana.lastNotice("rate-limited");
  await ana.room.leave(true);

  const { json: q } = await postJson(base, "/parties", { hostName: "Bo" });
  const bo = await (await Friend.join(ws, q.partyId, { name: "Bo", hostToken: q.hostToken })).ready();
  for (const t of ["one", "two", "three"]) bo.send({ type: "chat-to-buddy", text: t });
  const n = await bo.lastNotice("rate-limited");
  assert.match(n.text, /buddy/);
  await until(() => bo.buddy.length === 2, "two buddy replies");
  assert.ok(gatewayCalls.includes(`joined:${bo.welcome!.memberId}`));
  assert.ok(gatewayCalls.includes(`chat:${bo.welcome!.memberId}:one`));
  // The buddy's pitch landed on the Board through the link.
  await until(() => bo.board!.cards.some((c) => c.title === "one"), "pitch on the Board");
  await bo.room.leave(true);
});

test("reloading a tab (drop without consent) never locks a member out", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Rae" });
  const host = await (await Friend.join(ws, p.partyId, { name: "Rae", hostToken: p.hostToken })).ready();
  let tab = await (await Friend.join(ws, p.partyId, { name: "Guy", inviteToken: p.inviteToken })).ready();
  const { memberId, memberToken } = tab.welcome!;
  for (let i = 0; i < 4; i++) {
    await tab.room.leave(false); // like a page reload: the socket just goes away
    tab = await (await Friend.join(ws, p.partyId, { memberToken })).ready();
    assert.equal(tab.welcome!.memberId, memberId);
  }
  // With two live tabs and a third reloading, the reload still gets back in.
  const other = await (await Friend.join(ws, p.partyId, { memberToken })).ready();
  await other.room.leave(false);
  const back = await (await Friend.join(ws, p.partyId, { memberToken })).ready();
  await assert.rejects(Friend.join(ws, p.partyId, { memberToken }), "a third live tab is refused");
  await until(() => host.board!.members.find((m) => m.id === memberId)?.connected === true, "shown connected");
  for (const f of [host, tab, back]) await f.room.leave(true);
});

test("leaving and rejoining does not refill the chat limit", async () => {
  const { json: p } = await postJson(base, "/parties", { hostName: "Cat" });
  const a = await (await Friend.join(ws, p.partyId, { name: "Cat", hostToken: p.hostToken })).ready();
  a.send({ type: "chat-to-buddy", text: "one" });
  a.send({ type: "chat-to-buddy", text: "two" });
  await until(() => a.buddy.length === 2, "two replies");
  await a.room.leave(true);
  const b = await (await Friend.join(ws, p.partyId, { memberToken: a.welcome!.memberToken })).ready();
  b.send({ type: "chat-to-buddy", text: "three" });
  await b.lastNotice("rate-limited");
  await b.room.leave(true);
});

test("a 4000-character multibyte chat fits (no 4 KB socket cap)", async () => {
  const { json: p } = await postJson(base, "/parties", {});
  const a = await (await Friend.join(ws, p.partyId, { name: "Uli", hostToken: p.hostToken })).ready();
  const text = "é".repeat(2000) + "🎮".repeat(1000);
  assert.equal(text.length, 4000);
  a.send({ type: "chat-to-buddy", text });
  await until(() => gatewayCalls.some((c) => c === `chat:${a.welcome!.memberId}:${text}`), "chat reached the buddy");
  await until(() => a.buddy.length === 1, "buddy answered");
  await a.room.leave(true);
});

test("rooms cannot be created through the public matchmake routes", async () => {
  const { json: p } = await postJson(base, "/parties", {});
  const count = async () => (await matchMaker.query({ name: "party" })).filter((r) => r.roomId === p.partyId).length;
  assert.equal(await count(), 1);
  for (const route of ["create", "joinOrCreate"]) {
    const r = await postJson(base, `/matchmake/${route}/party`, { partyId: p.partyId });
    assert.notEqual(r.status, 200, `${route} must be refused`);
    const forged = await postJson(base, `/matchmake/${route}/party`, { partyId: p.partyId, internal: "guess" });
    assert.notEqual(forged.status, 200);
  }
  assert.equal(await count(), 1);
  assert.equal((await app.ensureRoom(p.partyId))?.roomId, p.partyId);
});

test("playtest notes are accepted; join twice is refused", async () => {
  const { json: p } = await postJson(base, "/parties", {});
  const h = await (await Friend.join(ws, p.partyId, { name: "Host", hostToken: p.hostToken })).ready();
  h.send({ type: "playtest", fun: 4, note: "jump feels floaty" });
  await h.lastNotice("noted");
  h.send({ type: "join", name: "again" });
  await h.lastNotice("not-allowed");
  h.room.send("vote", { v: 1, type: "approve-plan" });
  await h.lastNotice("invalid-input");
  assert.equal(app.store.eventCount(p.partyId), 1);
  await h.room.leave(true);
});

test("creating parties is rate limited per address", async () => {
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) limited = (await postJson(base, "/parties", {})).status === 429;
  assert.ok(limited);
});

test("WEB_DIR is served with an SPA fallback", async () => {
  const js = await fetch(`${base}/app.js`);
  assert.equal(await js.text(), "console.log(1)");
  const page = await fetch(`${base}/join/sometoken`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>shell<\/title>/);
});
