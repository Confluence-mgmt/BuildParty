/** UI-2: room codes (unit) and the two routes against a live server. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { normaliseCode, ROOM_CODE_INVITE_TTL_S, ROOM_WORDS, RoomCodes } from "../src/roomcode.ts";
import type { BuddyGateway, PartyLink } from "../src/buddy.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

/** Asks a yes/no question with chips (and a bad set of chips, which is dropped) on every chat line. */
class ChipGateway implements BuddyGateway {
  link?: PartyLink;
  attach(link: PartyLink) { this.link = link; }
  onMemberJoined() {}
  onChat(memberId: string) {
    this.link!.say(memberId, "May I post this to the Board?", ["Yes, post it", "Change something", "Drop it"]);
    this.link!.say(memberId, "One chip is not a choice", ["Only one"]);
  }
  say(memberId: string, text: string) { this.link!.say(memberId, text); }
}

// A short blocklist the word list must never touch (whole words and as a part).
const RUDE = ["ASS", "FUCK", "SHIT", "DAMN", "HELL", "CRAP", "PISS", "COCK", "DICK", "TIT", "CUM", "SEX", "NAZI", "KILL", "DEAD", "DIE", "GUN", "RAPE", "SLUT", "HOE", "FAG", "POO", "PEE", "BUTT", "BOOB", "NUDE", "DRUG", "METH", "WEED", "BOMB", "HATE", "SUCK", "PORN", "KKK", "JEW", "GAY"];

test("the word list: 4 letters A to Z, no repeats, nothing rude, enough for many parties", () => {
  assert.ok(ROOM_WORDS.length >= 200, `only ${ROOM_WORDS.length} words`);
  assert.equal(new Set(ROOM_WORDS).size, ROOM_WORDS.length);
  for (const w of ROOM_WORDS) {
    assert.match(w, /^[A-Z]{4}$/);
    for (const bad of RUDE) assert.ok(!w.includes(bad), `${w} contains ${bad}`);
  }
});

test("normaliseCode reads what people type", () => {
  assert.equal(normaliseCode("moss"), "MOSS");
  assert.equal(normaliseCode(" M O S S "), "MOSS");
  assert.equal(normaliseCode("mo-ss"), "MOSS");
  assert.equal(normaliseCode("mos"), undefined);
  assert.equal(normaliseCode("mo55"), undefined);
  assert.equal(normaliseCode("../x"), undefined);
});

test("codes are unique while live, renew on use, and die with their invite or after the ttl", () => {
  let now = 1000;
  const dead = new Set<string>();
  const codes = new RoomCodes({ inviteLive: (t) => !dead.has(t), now: () => now, ttlMs: 10_000, words: ["MOSS", "FERN"], random: () => 0 });
  const a = codes.issue("pa", "tokA")!;
  const b = codes.issue("pb", "tokB")!;
  assert.equal(a.code, "MOSS");
  assert.equal(b.code, "FERN", "the next free word");
  assert.equal(codes.issue("pc", "tokC"), undefined, "every word taken: no code");
  assert.equal(codes.lookup("moss")?.inviteToken, "tokA");
  assert.equal(codes.current("pa")?.code, "MOSS");

  // The invite is revoked: the code stops working and is free again.
  dead.add("tokA");
  assert.equal(codes.lookup("MOSS"), undefined);
  assert.equal(codes.current("pa"), undefined);
  assert.equal(codes.issue("pc", "tokC")?.code, "MOSS");

  // FERN is renewed by current(); without that it would expire.
  now += 8000;
  assert.equal(codes.current("pb")?.code, "FERN");
  now += 8000;
  assert.equal(codes.lookup("FERN")?.partyId, "pb", "renewed 8 s ago");
  now += 10_001;
  assert.equal(codes.lookup("FERN"), undefined, "expired");
  assert.equal(codes.lookup("ZZZZ"), undefined);
});

test("a full word list makes no invite; remove() frees the code", () => {
  const codes = new RoomCodes({ inviteLive: () => true, words: ["MOSS"], random: () => 0 });
  codes.issue("pa", "t1");
  let made = 0;
  assert.equal(codes.issue("pb", () => `t${++made}`), undefined);
  assert.equal(made, 0, "the invite maker is not called when no word is free");
  assert.equal(codes.remove("pa")?.inviteToken, "t1");
  assert.equal(codes.lookup("MOSS"), undefined);
  assert.equal(codes.issue("pb", () => `t${++made}`)?.code, "MOSS");
  assert.equal(made, 1);
  // remove() is the host turning the code off: it stays off until enable().
  assert.equal(codes.isOff("pa"), true);
  assert.equal(codes.issue("pa", "t9"), undefined, "off: no new code for pa");
  codes.remove("pb");
  codes.enable("pa");
  assert.equal(codes.isOff("pa"), false);
  assert.equal(codes.issue("pa", "t9")?.code, "MOSS");
});

test("every way a code dies calls onDrop (TTL, takeover, replace, remove), so its invite is revoked", () => {
  let now = 0;
  const dropped: string[] = [];
  const codes = new RoomCodes({
    inviteLive: () => true,
    now: () => now,
    ttlMs: 1000,
    words: ["MOSS"],
    random: () => 0,
    onDrop: (e) => dropped.push(`${e.partyId}:${e.inviteToken}`),
  });
  codes.issue("pa", "t1");
  now += 1001;
  assert.equal(codes.current("pa"), undefined, "unrenewed past the ttl");
  assert.deepEqual(dropped, ["pa:t1"], "TTL");
  codes.issue("pa", "t2");
  now += 1001;
  assert.equal(codes.issue("pb", "t3")?.code, "MOSS", "pb takes the stale word");
  assert.deepEqual(dropped, ["pa:t1", "pa:t2"], "takeover revokes the old owner's invite");
  codes.issue("pb", "t4");
  assert.deepEqual(dropped.at(-1), "pb:t3", "replace");
  codes.remove("pb");
  assert.deepEqual(dropped.at(-1), "pb:t4", "remove");
  assert.equal(dropped.length, 4);
});

test("a new code for a party replaces its old one", () => {
  const codes = new RoomCodes({ inviteLive: () => true, words: ["MOSS", "FERN"], random: () => 0 });
  codes.issue("pa", "t1");
  const again = codes.issue("pa", "t2")!;
  assert.equal(codes.size, 1);
  assert.equal(codes.lookup(again.code)?.inviteToken, "t2");
});

let app: PartyServer;
let base = "";
let ws = "";
before(async () => {
  const config = await testConfig({ publicUrl: "https://party.example.test" });
  // Generous per-client limits so the tests do not trip them; a miss budget of 3 with a 1 s pause (the last test).
  app = createPartyServer(config, {
    createPerMinute: 60,
    codeLookup: { perClient: 600, perPrefix48: 600, global: 600, misses: 3, lockMs: 1000 },
    buddies: () => new ChipGateway(),
  });
  await app.listen();
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
});
after(async () => app.close());

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

test("POST /parties/:id/code: the host makes the code (same one each time); a member only reads it", async () => {
  const p = await postJson(base, "/parties", { hostName: "Mike" });
  const path = `/parties/${p.json.partyId}/code`;
  assert.equal((await postJson(base, path, {})).status, 401, "no token");
  assert.equal((await postJson(base, path, {}, bearer("nope"))).status, 401, "a stranger");
  assert.equal((await postJson(base, `/parties/p_nope/code`, {}, bearer(p.json.hostToken))).status, 404);

  // A member cannot make a code (that would open a new invite the host never made).
  const ana = await (await Friend.join(ws, p.json.partyId, { name: "Ana", inviteToken: p.json.inviteToken })).ready();
  const memberToken = ana.welcome!.memberToken;
  const early = await postJson(base, path, {}, bearer(memberToken));
  assert.equal(early.status, 404, "no code until the host makes one");

  const one = await postJson(base, path, {}, bearer(p.json.hostToken));
  assert.equal(one.status, 200);
  assert.match(one.json.code, /^[A-Z]{4}$/);
  assert.ok(ROOM_WORDS.includes(one.json.code));
  assert.equal(one.json.inviteToken, undefined, "POST answers the code only");
  assert.equal((await postJson(base, path, {}, bearer(p.json.hostToken))).json.code, one.json.code);
  const read = await postJson(base, path, {}, bearer(memberToken));
  assert.equal(read.status, 200);
  assert.equal(read.json.code, one.json.code, "the member reads the host's code");
  await ana.room.leave();
});

test("GET /code/:code opens the join page's invite", async () => {
  const p = await postJson(base, "/parties", { hostName: "Ana" });
  const { json } = await postJson(base, `/parties/${p.json.partyId}/code`, {}, bearer(p.json.hostToken));
  const r = await fetch(`${base}/code/${json.code.toLowerCase()}`);
  assert.equal(r.status, 200);
  const info = await r.json();
  assert.equal(info.partyId, p.json.partyId);
  assert.equal(info.hostName, "Ana");
  assert.equal(typeof info.inviteToken, "string");
  assert.equal(r.headers.get("cache-control"), "no-store");
  // The token it gives is a normal invite: GET /invite/:token works with it.
  assert.equal((await fetch(`${base}/invite/${info.inviteToken}`)).status, 200);
  assert.equal((await fetch(`${base}/code/abc`)).status, 400, "not a code shape");
});

test("DELETE /parties/:id/code: the host turns the code off, its invite stops working, and refreshes keep it off until {enable: true}", async () => {
  const p = await postJson(base, "/parties", { hostName: "Ben" });
  const path = `/parties/${p.json.partyId}/code`;
  const first = await postJson(base, path, {}, bearer(p.json.hostToken));
  assert.equal(first.json.off, false);
  const tok = (await (await fetch(`${base}/code/${first.json.code}`)).json()).inviteToken;
  const ana = await (await Friend.join(ws, p.json.partyId, { name: "Ana", inviteToken: p.json.inviteToken })).ready();
  assert.equal((await fetch(base + path, { method: "DELETE", headers: bearer(ana.welcome!.memberToken) })).status, 403, "host only");
  assert.equal((await fetch(base + path, { method: "DELETE", headers: bearer(p.json.hostToken) })).status, 204);
  assert.equal((await fetch(`${base}/invite/${tok}`)).status, 410, "the code's invite is revoked");
  const memberRead = await postJson(base, path, {}, bearer(ana.welcome!.memberToken));
  assert.equal(memberRead.status, 404, "members see no code now");
  assert.equal(memberRead.json.off, true);
  // The host page's 60 s refresh does not bring it back.
  for (let i = 0; i < 2; i++) {
    const refresh = await postJson(base, path, {}, bearer(p.json.hostToken));
    assert.equal(refresh.status, 404, "still off after a refresh");
    assert.equal(refresh.json.off, true);
  }
  assert.equal((await postJson(base, path, { enable: true }, bearer(ana.welcome!.memberToken))).status, 404, "a member cannot turn it on");
  const next = await postJson(base, path, { enable: true }, bearer(p.json.hostToken));
  assert.equal(next.status, 200);
  assert.equal(next.json.off, false);
  const r = await fetch(`${base}/code/${next.json.code}`);
  assert.equal(r.status, 200);
  assert.notEqual((await r.json()).inviteToken, tok, "a fresh invite behind the new code");
  await ana.room.leave();
});

test("a code's invite expires by itself (code life plus 5 minutes), so a restart leaves nothing that works for good", async () => {
  const p = await postJson(base, "/parties", { hostName: "Eve" });
  const t0 = Date.now();
  const { json } = await postJson(base, `/parties/${p.json.partyId}/code`, {}, bearer(p.json.hostToken));
  const tok = (await (await fetch(`${base}/code/${json.code}`)).json()).inviteToken;
  const info = await (await fetch(`${base}/invite/${tok}`)).json();
  assert.equal(typeof info.expiresAt, "number", "finite");
  const ttl = ROOM_CODE_INVITE_TTL_S * 1000;
  assert.ok(info.expiresAt >= t0 + ttl - 1000 && info.expiresAt <= Date.now() + ttl + 1000, "about 20 minutes from now");
  assert.equal(ROOM_CODE_INVITE_TTL_S, 20 * 60);
});

test("revoking the code's invite another way kills the code too", async () => {
  const p = await postJson(base, "/parties", { hostName: "Dee" });
  const first = await postJson(base, `/parties/${p.json.partyId}/code`, {}, bearer(p.json.hostToken));
  const tok = (await (await fetch(`${base}/code/${first.json.code}`)).json()).inviteToken;
  assert.equal((await fetch(`${base}/parties/${p.json.partyId}/invites/${tok}`, { method: "DELETE", headers: bearer(p.json.hostToken) })).status, 204);
  const next = await postJson(base, `/parties/${p.json.partyId}/code`, {}, bearer(p.json.hostToken));
  assert.equal(next.status, 200);
  const r = await fetch(`${base}/code/${next.json.code}`);
  assert.notEqual((await r.json()).inviteToken, tok);
});

test("buddy-say carries the gateway's choices to the member; an invalid set is dropped, the line still goes", async () => {
  const p = await postJson(base, "/parties", { hostName: "Cy" });
  const cy = await (await Friend.join(ws, p.json.partyId, { name: "Cy", hostToken: p.json.hostToken })).ready();
  cy.room.send("chat-to-buddy", { v: PROTOCOL_VERSION, type: "chat-to-buddy", text: "a cozy farm" });
  await until(() => cy.buddy.length >= 2, "two buddy lines");
  const [ask, plain] = cy.buddy as { text: string; choices?: string[] }[];
  assert.deepEqual(ask.choices, ["Yes, post it", "Change something", "Drop it"]);
  assert.equal(plain.text, "One chip is not a choice");
  assert.equal(plain.choices, undefined);
  assert.deepEqual(cy.invalid, [], "every message fits the protocol");
  await cy.room.leave();
});

test("guessing: past the server-wide miss budget every lookup pauses, hits included, then recovers", async () => {
  const p = await postJson(base, "/parties", { hostName: "Eve" });
  const { json } = await postJson(base, `/parties/${p.json.partyId}/code`, {}, bearer(p.json.hostToken));
  const misses = ["ZZZZ", "QQQQ", "XXXX", "JJJJ"];
  const statuses = [];
  for (const m of misses) statuses.push((await fetch(`${base}/code/${m}`)).status);
  assert.deepEqual(statuses, [404, 404, 404, 429], "the 4th miss is over the budget of 3");
  const hit = await fetch(`${base}/code/${json.code}`);
  assert.equal(hit.status, 429, "a real code waits too, so hits and misses look the same");
  assert.ok(hit.headers.get("retry-after"));
  await new Promise((r) => setTimeout(r, 1_100));
  assert.equal((await fetch(`${base}/code/${json.code}`)).status, 200, "back after the pause");
});
