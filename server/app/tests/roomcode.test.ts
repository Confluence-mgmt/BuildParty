/** UI-2: room codes (unit) and the two routes against a live server. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { normaliseCode, ROOM_WORDS, RoomCodes } from "../src/roomcode.ts";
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
  app = createPartyServer(config, { createPerMinute: 60, codeLookup: { perMinute: 60, burst: 3 }, buddies: () => new ChipGateway() });
  await app.listen();
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
});
after(async () => app.close());

test("POST /parties/:id/code: host or member token gets the party's code, the same one each time", async () => {
  const p = await postJson(base, "/parties", { hostName: "Mike" });
  const path = `/parties/${p.json.partyId}/code`;
  assert.equal((await postJson(base, path, {})).status, 401, "no token");
  assert.equal((await postJson(base, path, {}, { authorization: "Bearer nope" })).status, 401, "a stranger");
  assert.equal((await postJson(base, `/parties/p_nope/code`, {}, { authorization: `Bearer ${p.json.hostToken}` })).status, 404);
  const one = await postJson(base, path, {}, { authorization: `Bearer ${p.json.hostToken}` });
  assert.equal(one.status, 200);
  assert.match(one.json.code, /^[A-Z]{4}$/);
  assert.ok(ROOM_WORDS.includes(one.json.code));
  assert.equal(one.json.inviteToken, undefined, "POST answers the code only");
  const two = await postJson(base, path, {}, { authorization: `Bearer ${p.json.hostToken}` });
  assert.equal(two.json.code, one.json.code);
});

test("GET /code/:code opens the join page's invite; unknown codes 404; it is rate-limited per client", async () => {
  const p = await postJson(base, "/parties", { hostName: "Ana" });
  const { json } = await postJson(base, `/parties/${p.json.partyId}/code`, {}, { authorization: `Bearer ${p.json.hostToken}` });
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
  // Burst 3 per client in this test server: the next lookups are refused.
  let limited = false;
  for (let i = 0; i < 6 && !limited; i++) limited = (await fetch(`${base}/code/ZZZZ`)).status === 429;
  assert.ok(limited, "code lookups are rate-limited");
});

test("revoking the code's invite kills the code, and the next request gets a new working one", async () => {
  const p = await postJson(base, "/parties", { hostName: "Ben" });
  const auth = { authorization: `Bearer ${p.json.hostToken}` };
  const first = await postJson(base, `/parties/${p.json.partyId}/code`, {}, auth);
  // Lookups are rate-limited (burst 3 here): wait for a token (one a second here).
  await new Promise((r) => setTimeout(r, 1_100));
  const tok = (await (await fetch(`${base}/code/${first.json.code}`)).json()).inviteToken;
  const del = await fetch(`${base}/parties/${p.json.partyId}/invites/${tok}`, { method: "DELETE", headers: auth });
  assert.equal(del.status, 204);
  const next = await postJson(base, `/parties/${p.json.partyId}/code`, {}, auth);
  assert.equal(next.status, 200);
  assert.match(next.json.code, /^[A-Z]{4}$/);
  await new Promise((r) => setTimeout(r, 1_100));
  assert.equal((await fetch(`${base}/code/${first.json.code}`)).status, first.json.code === next.json.code ? 200 : 404, "the old code is dead unless reissued");
  await new Promise((r) => setTimeout(r, 1_100));
  const r = await fetch(`${base}/code/${next.json.code}`);
  assert.equal(r.status, 200);
  assert.notEqual((await r.json()).inviteToken, tok, "a fresh invite behind the new code");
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
