/** T-27 on the real party server: Save my stuff over real party seats, My games, continue on another device, restart. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import type { Config } from "../src/config.ts";
import { partyDirectory } from "../src/accounts.ts";

let app: PartyServer;
let config: Config;
let base = "";
let ws = "";

before(async () => {
  config = await testConfig({ adminIds: [] });
  app = createPartyServer(config);
  await app.listen();
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
});
after(async () => app.close());

test("a guest saves their stuff: hosted and joined parties show in My games and continue elsewhere", async () => {
  // Gil hosts one party and joins Hana's as a guest.
  const mine = (await postJson(base, "/parties", { hostName: "Gil" })).json;
  const hanas = (await postJson(base, "/parties", { hostName: "Hana" })).json;
  const gilAsHost = await (await Friend.join(ws, mine.partyId, { hostToken: mine.hostToken })).ready();
  const gilAsGuest = await (await Friend.join(ws, hanas.partyId, { inviteToken: hanas.inviteToken, name: "Gil" })).ready();
  const guestMemberId = gilAsGuest.welcome!.memberId;
  gilAsGuest.send({ type: "addCard", kind: "pitch", title: "Glow garden", oneLine: "grow glowing mushrooms" });

  const browser = new Browser(base);
  const r = await browser.register("Gil", [
    { partyId: mine.partyId, hostToken: mine.hostToken },
    { partyId: hanas.partyId, memberToken: gilAsGuest.welcome!.memberToken },
  ]);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.claimed.linked.length, 2);

  const games = (await browser.req("GET", "/auth/me/games")).json.games as { partyId: string; role: string; title: string; memberName: string; lastPlayedAt: number }[];
  assert.deepEqual(games.map((g) => g.partyId).sort(), [mine.partyId, hanas.partyId].sort());
  assert.equal(games.find((g) => g.partyId === mine.partyId)!.role, "host");
  assert.equal(games.find((g) => g.partyId === hanas.partyId)!.title, "Hana's party");
  assert.ok(games.every((g) => g.lastPlayedAt > 0));

  // On a phone: sign in with the passkey, continue Hana's party as the same member.
  const phone = new Browser(base);
  phone.key = browser.key;
  assert.equal((await phone.login()).status, 200);
  const c = await phone.req("POST", `/auth/me/games/${hanas.partyId}/continue`, {});
  assert.equal(c.status, 200);
  assert.equal(c.json.memberId, guestMemberId);
  const again = await (await Friend.join(ws, hanas.partyId, { memberToken: c.json.memberToken })).ready();
  assert.equal(again.welcome!.memberId, guestMemberId);
  assert.equal(again.board!.members.filter((m) => m.name === "Gil").length, 1, "no second seat");

  // A stranger's account cannot take Gil's seat with a guessed token.
  const stranger = new Browser(base);
  await stranger.register("Stranger");
  const steal = await stranger.req("POST", "/auth/claim", { seats: [{ partyId: hanas.partyId, memberToken: "x".repeat(43) }] });
  assert.equal(steal.status, 400);
  // Nor with Gil's real (leaked) guest token, once Gil owns the seat: T-32a
  // revoked it when Gil claimed, so it is not even a valid token any more.
  const taken = await stranger.req("POST", "/auth/claim", { seats: [{ partyId: hanas.partyId, memberToken: gilAsGuest.welcome!.memberToken }] });
  assert.equal(taken.status, 400);
  assert.deepEqual(taken.json.refused, [{ partyId: hanas.partyId, reason: "bad-token" }]);

  for (const f of [gilAsHost, gilAsGuest, again]) await f.room.leave();
});

test("accounts and links survive a server restart", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Ivo" })).json;
  const b = new Browser(base);
  await b.register("Ivo", [{ partyId: p.partyId, hostToken: p.hostToken }]);
  await app.close();
  app = createPartyServer(config);
  await app.listen();
  // The first request may hit a pooled keep-alive socket of the old server.
  const mine = () => b.req("GET", "/auth/me/games").catch(() => b.req("GET", "/auth/me/games"));
  const games = (await mine()).json.games as { partyId: string }[];
  assert.ok(games.some((g) => g.partyId === p.partyId));
});

test("Save my stuff works after a restart, before anyone reopens the party", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Jo" })).json;
  const friend = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Kai" })).ready();
  const kaiToken = friend.welcome!.memberToken;
  const hostAsMember = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  const joToken = hostAsMember.welcome!.memberToken;
  await friend.room.leave();
  await hostAsMember.room.leave();
  await app.close();
  app = createPartyServer(config);
  await app.listen();
  const k = new Browser(base);
  const r = await k.register("Kai", [{ partyId: p.partyId, memberToken: kaiToken }]).catch(() => k.register("Kai", [{ partyId: p.partyId, memberToken: kaiToken }]));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.claimed.linked.length, 1);
  const j = new Browser(base);
  const rj = await j.register("Jo", [{ partyId: p.partyId, memberToken: joToken }]);
  assert.equal(rj.json.claimed.linked[0].role, "host", "a host claiming with a member token is the host");
});

test("the party directory answers from storage when no room is loaded (no room is opened for it)", async () => {
  const p = (await postJson(base, "/parties", { hostName: "Lu" })).json;
  const f = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Mo" })).ready();
  const dir = partyDirectory({ config, store: app.store, loadedRoom: () => undefined });
  const moId = f.welcome!.memberId;
  assert.equal(dir.memberForToken(p.partyId, f.welcome!.memberToken), moId);
  assert.equal(dir.memberForToken(p.partyId, "nope-nope-nope"), undefined);
  assert.equal(dir.hostOf(p.partyId), p.hostMemberId);
  assert.equal(dir.hostForToken(p.partyId, p.hostToken), p.hostMemberId);
  assert.equal(dir.hostForToken(p.partyId, "wrong"), undefined);
  const sum = await dir.summary(p.partyId, moId);
  assert.equal(sum?.memberName, "Mo");
  assert.equal(sum?.members, 2);
  assert.equal(sum?.title, "Lu's party");
  assert.equal(await dir.summary("p_nothere", moId), undefined);
  await f.room.leave();
});

test("party server lists only passkeys when Discord is not configured", async () => {
  const r = await fetch(`${base}/auth/providers`);
  assert.deepEqual((await r.json()).providers, [{ id: "passkey", label: "Passkey" }]);
  assert.equal((await fetch(`${base}/auth/oauth/discord/start`, { redirect: "manual" })).status, 404);
});
