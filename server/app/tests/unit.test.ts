/** Unit tests: JSON patch, rate limiter, config, storage and the Party event log. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { diff, applyPatch } from "../src/patch.ts";
import { addressKey, RateLimiter } from "../src/ratelimit.ts";
import { loadConfig } from "../src/config.ts";
import { Store, hashToken, newToken, events } from "../src/db.ts";
import { Party, isServerAction, SERVER_ACTIONS } from "../src/party.ts";
import { StubBuddyGateway } from "../src/buddy.ts";
import { BoardState, PROTOCOL_VERSION, ServerMessage } from "@buildparty/protocol";
import { tmpDb } from "./helpers.ts";

// ------------------------------------------------------------------ patch

test("diff then applyPatch rebuilds the target", () => {
  const cases: [unknown, unknown][] = [
    [{ a: 1 }, { a: 2 }],
    [{ a: 1, b: { c: [1, 2, 3] } }, { a: 1, b: { c: [1, 3] }, d: "x" }],
    [{ list: [] }, { list: [{ id: "x" }, { id: "y" }] }],
    [{ list: [1, 2, 3, 4] }, { list: [] }],
    [{ "a/b": 1, "t~": 2 }, { "a/b": 3 }],
    [{ v: null }, { v: { deep: true } }],
    [[1, 2], { now: "object" }],
  ];
  for (const [a, b] of cases) {
    const ops = diff(a, b);
    assert.deepEqual(applyPatch(a, ops), b, JSON.stringify({ a, b, ops }));
  }
  assert.deepEqual(diff({ a: 1 }, { a: 1 }), []);
  assert.deepEqual(diff({ a: 1, u: undefined }, { a: 1 }), []);
});

test("diff/applyPatch on random JSON (seeded)", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const gen = (depth: number): unknown => {
    const r = rnd();
    if (depth > 3 || r < 0.3) return [1, "s", true, null, 2.5][Math.floor(rnd() * 5)];
    if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => gen(depth + 1));
    const o: Record<string, unknown> = {};
    for (let i = 0; i < Math.floor(rnd() * 4); i++) o[["a", "b", "c/d", "e~f"][Math.floor(rnd() * 4)]] = gen(depth + 1);
    return o;
  };
  for (let i = 0; i < 500; i++) {
    const a = { root: gen(0) };
    const b = { root: gen(0) };
    assert.deepEqual(applyPatch(a, diff(a, b)), b);
  }
});

test("applyPatch rejects bad paths and does not mutate its input", () => {
  const doc = { a: [1] };
  assert.throws(() => applyPatch(doc, [{ op: "replace", path: "/x/y", value: 1 }]));
  assert.throws(() => applyPatch(doc, [{ op: "add", path: "/a/5", value: 1 }]));
  assert.throws(() => applyPatch(doc, [{ op: "remove", path: "/nope" }]));
  assert.throws(() => applyPatch(doc, [{ op: "remove", path: "" }]));
  assert.throws(() => applyPatch(doc, [{ op: "replace", path: "/a/1", value: 2 }]));
  assert.throws(() => applyPatch(doc, [{ op: "replace", path: "/b", value: 2 }]));
  assert.throws(() => applyPatch(doc, [{ op: "remove", path: "/a/1" }]));
  assert.throws(() => applyPatch(doc, [{ op: "remove", path: "/toString" }]));
  assert.throws(() => applyPatch(doc, [{ op: "add", path: "/__proto__/x", value: 1 }]));
  assert.equal(({} as any).x, undefined);
  assert.deepEqual(applyPatch(doc, [{ op: "add", path: "/a/-", value: 2 }]), { a: [1, 2] });
  assert.deepEqual(applyPatch(doc, [{ op: "replace", path: "", value: { z: 1 } }]), { z: 1 });
  assert.deepEqual(doc, { a: [1] });
});

// --------------------------------------------------------------- limiter

test("rate limiter: burst, refill, per key", () => {
  let t = 0;
  const rl = new RateLimiter(2, 3, () => t);
  assert.deepEqual([rl.take("a"), rl.take("a"), rl.take("a"), rl.take("a")], [true, true, true, false]);
  assert.equal(rl.take("b"), true);
  t = 500; // one token back
  assert.equal(rl.take("a"), true);
  assert.equal(rl.take("a"), false);
  t = 10_000; // capped at burst
  assert.deepEqual([rl.take("a"), rl.take("a"), rl.take("a"), rl.take("a")], [true, true, true, false]);
  rl.forget("a");
  assert.equal(rl.take("a"), true);
});

// ---------------------------------------------------------------- config

test("T-32a rate-limit keys: IPv6 per /64, IPv4 per address", () => {
  assert.equal(addressKey("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
  assert.equal(addressKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"), "2001:db8:1:2::/64", "any address in the /64 is one client");
  assert.equal(addressKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(addressKey("2001:db8:1:3::1"), "2001:db8:1:3::/64", "the next /64 is another client");
  assert.equal(addressKey("::1"), "0:0:0:0::/64");
  assert.equal(addressKey("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(addressKey("203.0.113.7"), "203.0.113.7");
  assert.equal(addressKey("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(addressKey("::ffff:cb00:7107"), "203.0.113.7", "hex-mapped IPv4");
  assert.equal(addressKey("[2001:db8::1]"), "[2001:db8::1]", "not an address: unchanged");
  assert.equal(addressKey("garbage"), "garbage");
});

test("T-32a rate limiter: the key map stays bounded under a flood of new keys", () => {
  let t = 0;
  const rl = new RateLimiter(1, 2, () => t, 100);
  assert.equal(rl.take("busy"), true);
  assert.equal(rl.take("busy"), true);
  assert.equal(rl.take("busy"), false);
  for (let i = 0; i < 1000; i++) rl.take(`k${i}`);
  assert.ok(rl.size <= 100, `bounded: ${rl.size}`);
  // Idle keys that refilled are dropped first.
  t += 10_000;
  for (let i = 0; i < 99; i++) rl.take(`n${i}`);
  assert.ok(rl.size <= 100);
});

test("config defaults and env", () => {
  const d = loadConfig({});
  assert.equal(d.port, 2567);
  assert.equal(d.host, "0.0.0.0");
  assert.equal(d.webDir, undefined);
  const c = loadConfig({ PORT: "9000", DATABASE_PATH: "/data/x.sqlite", WEB_DIR: "/w", PUBLIC_URL: "https://a.b/", SNAPSHOT_EVERY: "0" });
  assert.equal(c.port, 9000);
  assert.equal(c.databasePath, "/data/x.sqlite");
  assert.equal(c.publicUrl, "https://a.b");
  assert.equal(c.snapshotEvery, 1);
  assert.throws(() => loadConfig({ PORT: "abc" }));
});

// ----------------------------------------------------------------- store

test("store: tokens are hashed, invites expire and revoke", () => {
  let now = 1_000;
  const s = new Store(":memory:", () => now);
  const host = newToken();
  assert.notEqual(newToken(), host);
  const state = BoardState.parse({
    party: { id: "p1", hostId: "m1", mode: "everyone", phase: "lobby", budgetUsd: 1, planApproved: false },
    members: [{ id: "m1", name: "A", role: "host", buddy: { name: "b" }, lanes: [], connected: false }],
    cards: [], lanes: [], tasks: [], claims: [], status: [],
  });
  s.createParty("p1", host, state);
  assert.ok(s.isHostToken("p1", host));
  assert.ok(!s.isHostToken("p1", "x"));
  assert.ok(!s.isHostToken("p2", host));
  const raw = s.sqlite.prepare("SELECT host_token_hash FROM parties").get() as { host_token_hash: string };
  assert.equal(raw.host_token_hash, hashToken(host));

  const inv = newToken();
  s.createInvite("p1", inv, 60);
  assert.deepEqual(s.checkInvite(inv), { ok: true, partyId: "p1", expiresAt: 61_000 });
  now = 61_000;
  assert.deepEqual(s.checkInvite(inv), { ok: false, reason: "expired" });
  const forever = newToken();
  s.createInvite("p1", forever);
  assert.equal(s.revokeInvite("p2", forever), false);
  assert.equal(s.revokeInvite("p1", forever), true);
  assert.equal(s.revokeInvite("p1", forever), false);
  assert.deepEqual(s.checkInvite(forever), { ok: false, reason: "revoked" });
  assert.deepEqual(s.checkInvite("nope"), { ok: false, reason: "unknown" });

  const mt = newToken();
  s.createMemberToken("p1", "m1", mt);
  assert.equal(s.memberForToken("p1", mt), "m1");
  assert.equal(s.memberForToken("p2", mt), undefined);
  // Only the newest 5 tokens per member stay valid.
  const more = Array.from({ length: 6 }, () => newToken());
  for (const t of more) { now += 1; s.createMemberToken("p1", "m1", t); }
  assert.equal(s.memberTokenCount("p1", "m1"), 5);
  assert.equal(s.memberForToken("p1", mt), undefined);
  assert.equal(s.memberForToken("p1", more[0]), undefined);
  assert.equal(s.memberForToken("p1", more[5]), "m1");

  s.append("p1", 1, "note", { a: 1 });
  s.append("p1", 2, "note", { a: 2 }, state);
  s.append("p1", 3, "note", { a: 3 });
  const loaded = s.load("p1")!;
  assert.equal(loaded.snapshotSeq, 2);
  assert.equal(loaded.lastSeq, 3);
  assert.deepEqual(loaded.events, [{ seq: 3, action: "note", input: { a: 3 } }]);
  assert.equal(s.db.select().from(events).all().length, 3);
  assert.throws(() => s.append("p1", 3, "note", {}), /UNIQUE|PRIMARY/);
  assert.equal(s.load("nope"), undefined);
  assert.deepEqual(s.partyIds(), ["p1"]);
  s.close();
});

// ----------------------------------------------------------------- party

function newParty(store: Store, snapshotEvery = 3) {
  const c = Party.create(store, { hostName: "Ana" }, snapshotEvery);
  if ("error" in c) throw new Error(c.error.message);
  return c;
}

test("party: accepted actions are logged, rejected and no-op ones are not", () => {
  const store = new Store(":memory:");
  const { party, hostMemberId } = newParty(store);
  assert.equal(party.state.members[0].connected, false);
  assert.ok(party.apply("join", { id: "m_b", name: "Ben" }).ok);
  assert.equal(party.eventSeq, 1);
  const bad = party.apply("client", { actorId: "m_b", message: { v: 1, type: "approve-plan" } });
  assert.equal(bad.ok, false);
  assert.equal(party.eventSeq, 1);
  assert.ok(party.apply("addCard", { id: "c1", authorId: "m_b", kind: "pitch", title: "T", oneLine: "O" }).ok);
  assert.ok(party.apply("vote", { memberId: hostMemberId, cardId: "c1", value: 1 }).ok);
  // Same vote again changes nothing: not logged.
  assert.ok(party.apply("vote", { memberId: hostMemberId, cardId: "c1", value: 1 }).ok);
  assert.equal(party.eventSeq, 3);
  // Connections are not history.
  assert.ok(party.setConnected("m_b", false).ok);
  assert.ok(party.setConnected("m_b", false).ok);
  assert.equal(party.setConnected("nope", true).ok, false);
  assert.equal(party.eventSeq, 3);
  assert.equal(store.eventCount(party.id), 3);
  assert.ok(party.apply("note", { anything: true }).ok);
  assert.equal(party.eventSeq, 4);
  // Malformed client input is an error, not a throw.
  assert.equal(party.apply("client", null).ok, false);
  store.close();
});

test("party: restore = snapshot + replay, identical Board, everyone disconnected", () => {
  const path = tmpDb();
  const store = new Store(path);
  const { party, hostMemberId } = newParty(store, 3);
  party.apply("join", { id: "m_b", name: "Ben" });
  party.apply("join", { id: "m_c", name: "Cy" });
  party.apply("addCard", { id: "c1", authorId: "m_b", kind: "pitch", title: "T", oneLine: "O" });
  party.apply("proposeTasks", { lanes: [{ id: "w", name: "World" }], tasks: [{ id: "t1", laneId: "w", title: "x", acceptance: ["y"], agent: "worker" }] });
  party.apply("client", { actorId: "m_c", message: { v: 1, type: "claim-lane", laneId: "w" } });
  party.apply("client", { actorId: hostMemberId, message: { v: 1, type: "approve-plan" } });
  party.apply("pushStatus", { agent: "worker", text: "building", pct: 10 });
  party.setConnected("m_b", true);
  assert.equal(party.eventSeq, 7);
  const want = structuredClone(party.state);
  for (const m of want.members) m.connected = false;
  store.close();

  const again = new Store(path);
  const loaded = again.load(party.id)!;
  assert.equal(loaded.snapshotSeq, 6);
  assert.equal(loaded.events.length, 1);
  const restored = Party.restore(again, party.id, 3)!;
  assert.deepEqual(restored.state, want);
  assert.equal(restored.eventSeq, 7);
  assert.deepEqual(restored.replayErrors, []);
  // Keeps counting from where it stopped.
  assert.ok(restored.apply("join", { id: "m_d", name: "Dee" }).ok);
  assert.equal(restored.eventSeq, 8);
  assert.equal(Party.restore(again, "nope", 3), undefined);
  again.close();
});

test("party: an event that no longer replays is reported, not hidden", () => {
  const store = new Store(":memory:");
  const { party } = newParty(store, 100);
  party.apply("join", { id: "m_b", name: "Ben" });
  store.append(party.id, 2, "vote", { memberId: "m_b", cardId: "missing", value: 1 });
  store.append(party.id, 3, "retired-action", {});
  const r = Party.restore(store, party.id, 100)!;
  assert.deepEqual(r.replayErrors.map((e) => e.code), ["unknown-card", "unsupported-message"]);
  assert.equal(r.state.members.length, 2);
  store.close();
});

test("server actions list", () => {
  for (const a of ["join", "addCard", "client", "note", "setTaskStatus", "claimPath"]) assert.ok(isServerAction(a));
  assert.ok(!isServerAction("toString"));
  assert.ok(!isServerAction("setConnected"));
  assert.ok(SERVER_ACTIONS.length >= 15);
});

test("stub buddy greets and echoes through the link; messages fit the protocol", () => {
  const store = new Store(":memory:");
  const { party, hostMemberId } = newParty(store);
  const said: { memberId: string; text: string }[] = [];
  const g = new StubBuddyGateway();
  g.say(hostMemberId, "before attach is a no-op");
  g.attach({ partyId: party.id, board: () => party.state, say: (memberId, text) => said.push({ memberId, text }), act: (a, i) => party.apply(a, i) });
  g.onMemberJoined(hostMemberId);
  g.onMemberJoined("nobody");
  g.onChat(hostMemberId, "a cozy farm");
  assert.equal(said.length, 2);
  assert.match(said[0].text, /Ana/);
  assert.match(said[1].text, /a cozy farm/);
  const msg = { v: PROTOCOL_VERSION, type: "buddy-say", memberId: hostMemberId, buddyName: "Ana's buddy", text: said[1].text };
  assert.ok(ServerMessage.safeParse(msg).success);
  store.close();
});

test("protocol 2 restore (T-15): version 1 client messages and string-ref cards replay from the event log", async () => {
  const { cardLinks } = await import("@buildparty/board");
  const path = tmpDb();
  const store = new Store(path);
  const { party, hostMemberId } = newParty(store, 1000); // no snapshot: every event replays
  party.apply("join", { id: "m_b", name: "Ben" });
  party.apply("client", { actorId: hostMemberId, message: { v: 1, type: "start-phase", phase: "ideate" } });
  party.apply("addCard", { id: "c0", authorId: "m_b", kind: "pitch", title: "Base", oneLine: "the base" });
  party.apply("addCard", { id: "c1", authorId: "m_b", kind: "idea", title: "Add", oneLine: "an add-on", refs: ["to:" + hostMemberId, "card:c0"] });
  party.apply("client", { actorId: "m_b", message: { v: 1, type: "vote", cardId: "c0", value: 1 } });
  party.apply("addCard", { id: "c2", authorId: "m_b", kind: "idea", title: "New", oneLine: "typed", links: [{ kind: "card", value: "c0" }] });
  const want = structuredClone(party.state);
  for (const m of want.members) m.connected = false;
  store.close();

  const again = new Store(path);
  assert.equal(again.load(party.id)!.events.length, 6, "all six events replay (none in a snapshot)");
  const restored = Party.restore(again, party.id, 1000)!;
  assert.deepEqual(restored.replayErrors, []);
  assert.deepEqual(restored.state, want);
  assert.equal(restored.state.cards[0].votes.m_b, 1, "the version 1 vote replayed");
  assert.deepEqual(cardLinks(restored.state.cards[1]), [{ kind: "member", value: hostMemberId }, { kind: "card", value: "c0" }]);
  assert.deepEqual(cardLinks(restored.state.cards[2]), [{ kind: "card", value: "c0" }]);
  again.close();
});
