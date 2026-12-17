import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardState } from "@buildparty/protocol";
import {
  MAX_MEMBERS,
  claimLane,
  createBoard,
  join,
  leave,
  nextId,
  setConnected,
  setMode,
  startPhase,
  validateState,
  vote,
} from "../src/index.ts";
import { err, ok, party, withPitches, withPlan } from "./helpers.ts";

test("createBoard puts the host in the lobby; leader mode makes the host leader", () => {
  const r = ok(createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 20 }));
  assert.equal(r.state.party.phase, "lobby");
  assert.equal(r.state.party.mode, "everyone");
  assert.equal(r.state.members[0].role, "host");
  assert.equal(r.state.members[0].buddy.name, "Mike's buddy");
  assert.deepEqual(r.events, [{ type: "member-joined", memberId: "m1" }]);
  assert.ok(BoardState.safeParse(r.state).success);
  const l = ok(createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 0, mode: "leader" }));
  assert.equal(l.state.party.leaderId, "m1");
  err(createBoard({ partyId: "p1", host: { id: "director", name: "D" }, budgetUsd: 20 }), "duplicate-id");
  err(createBoard({ partyId: "p 1", host: { id: "m1", name: "Mike" }, budgetUsd: 20 }), "invalid-input");
  err(createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: -5 }), "invalid-input");
});

test("join adds friends up to 6 and rejects taken ids", () => {
  let s = party();
  assert.equal(s.members.length, 3);
  assert.equal(s.members[1].buddy.voice, "warm");
  err(join(s, { id: "m2", name: "Dup" }), "duplicate-id");
  err(join(s, { id: "director", name: "Sneaky" }), "duplicate-id");
  err(join(s, { id: "m9", name: "" }), "invalid-input");
  for (let i = 4; i <= MAX_MEMBERS; i++) s = ok(join(s, { id: `m${i}`, name: `F${i}` })).state;
  assert.equal(s.members.length, 6);
  err(join(s, { id: "m7", name: "Seventh" }), "party-full");
});

test("actions never mutate the input state", () => {
  const s = party();
  const before = structuredClone(s);
  ok(join(s, { id: "m4", name: "Cy" }));
  ok(leave(s, { memberId: "m2" }));
  assert.deepEqual(s, before);
});

test("a friend leaving while owning lanes gives them to the Director", () => {
  let s = withPlan(withPitches(party()));
  s = ok(claimLane(s, { memberId: "m2", laneId: "combat" })).state;
  s = ok(claimLane(s, { memberId: "m2", laneId: "world" })).state;
  s = ok(vote(s, { memberId: "m2", cardId: "c1", value: 1 })).state;
  const r = ok(leave(s, { memberId: "m2" }));
  assert.deepEqual(r.events, [{ type: "member-left", memberId: "m2", lanesToDirector: ["combat", "world"] }]);
  assert.ok(r.state.lanes.every((l) => l.ownerId === "director"));
  assert.equal(r.state.members.some((m) => m.id === "m2"), false);
  assert.deepEqual(r.state.cards[0].votes, {}, "their votes are withdrawn");
  assert.equal(r.state.cards[1].authorId, "m2", "their cards stay");
  ok(validateState(r.state));
});

test("leave: host cannot leave, unknown member, leader falls back to host", () => {
  let s = party();
  err(leave(s, { memberId: "m1" }), "host-cannot-leave");
  err(leave(s, { memberId: "nobody" }), "unknown-member");
  err(leave(s, { memberId: "" }), "invalid-input");
  s = ok(setMode(s, { actorId: "m1", mode: "leader", leaderId: "m3" })).state;
  assert.equal(ok(leave(s, { memberId: "m3" })).state.party.leaderId, "m1");
});

test("setConnected keeps lanes and votes", () => {
  let s = withPlan(party());
  s = ok(claimLane(s, { memberId: "m3", laneId: "world" })).state;
  const r = ok(setConnected(s, { memberId: "m3", connected: false }));
  assert.equal(r.state.members[2].connected, false);
  assert.deepEqual(r.state.members[2].lanes, ["world"]);
  assert.equal(r.state.lanes[1].ownerId, "m3");
  err(setConnected(s, { memberId: "zz", connected: true }), "unknown-member");
  err(setConnected(s, { memberId: "m3" } as never), "invalid-input");
});

test("setMode: host only, leader needs a member, only before realize", () => {
  const s = party();
  err(setMode(s, { actorId: "m2", mode: "inspire" }), "not-allowed");
  err(setMode(s, { actorId: "m1", mode: "leader" }), "invalid-input");
  err(setMode(s, { actorId: "m1", mode: "leader", leaderId: "ghost" }), "unknown-member");
  err(setMode(s, { actorId: "m1", mode: "everyone", leaderId: "m2" }), "invalid-input");
  err(setMode(s, { actorId: "m1", mode: "chaos" as never }), "invalid-input");
  const l = ok(setMode(s, { actorId: "m1", mode: "leader", leaderId: "m2" }));
  assert.equal(l.state.party.leaderId, "m2");
  assert.deepEqual(l.events, [{ type: "mode-set", mode: "leader", leaderId: "m2" }]);
  const back = ok(setMode(l.state, { actorId: "m1", mode: "inspire" }));
  assert.equal(back.state.party.leaderId, undefined);
  assert.deepEqual(back.events, [{ type: "mode-set", mode: "inspire" }]);
  let r = ok(startPhase(s, { actorId: "m1", phase: "ideate" })).state;
  ok(setMode(r, { actorId: "m1", mode: "inspire" }));
  r = ok(startPhase(r, { actorId: "m1", phase: "realize" })).state;
  err(setMode(r, { actorId: "m1", mode: "inspire" }), "bad-transition");
});

test("startPhase follows the creation cycle and needs plan approval to implement", () => {
  let s = party();
  err(startPhase(s, { actorId: "m2", phase: "ideate" }), "not-allowed");
  err(startPhase(s, { actorId: "m1", phase: "play" }), "bad-transition");
  err(startPhase(s, { actorId: "m1", phase: "nap" as never }), "invalid-input");
  s = ok(startPhase(s, { actorId: "m1", phase: "ideate" })).state;
  const r = ok(startPhase(s, { actorId: "m1", phase: "realize" }));
  assert.deepEqual(r.events, [{ type: "phase-started", phase: "realize", previous: "ideate" }]);
  s = withPlan(r.state);
  err(startPhase(s, { actorId: "m1", phase: "implement" }), "plan-not-approved");
});

test("leader mode: the leader can move phases too", () => {
  let s = ok(setMode(party(), { actorId: "m1", mode: "leader", leaderId: "m2" })).state;
  s = ok(startPhase(s, { actorId: "m2", phase: "ideate" })).state;
  err(startPhase(s, { actorId: "m3", phase: "realize" }), "not-allowed");
});

test("nextId skips used ids", () => {
  assert.equal(nextId("c", []), "c1");
  assert.equal(nextId("c", ["c1", "c2"]), "c3");
  assert.equal(nextId("c", ["c2"]), "c3");
  assert.equal(nextId("c", ["x", "c2"]), "c3");
});

test("validateState catches cross-record problems", () => {
  const s = withPlan(party());
  ok(validateState(s));
  err(validateState({}), "invalid-input");
  const bad = structuredClone(s);
  bad.party.hostId = "ghost";
  bad.party.leaderId = "ghost";
  bad.lanes[0].ownerId = "ghost";
  bad.members[1].lanes = ["world"];
  bad.tasks[0].laneId = "nolane";
  const r = validateState(bad);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal((r.error.details?.problems as string[]).length, 5);
});

test("setGameSlug: the server names the game once; same slug is a no-op; bad ids refused", async () => {
  const { setGameSlug } = await import("../src/index.ts");
  const { ok: okR, err: errR, party: p } = await import("./helpers.ts");
  const s = p();
  const r = okR(setGameSlug(s, { slug: "glow-caves" }));
  assert.equal(r.state.party.gameSlug, "glow-caves");
  assert.deepEqual(r.events, [{ type: "game-set", slug: "glow-caves" }]);
  assert.deepEqual(okR(setGameSlug(r.state, { slug: "glow-caves" })).events, []);
  errR(setGameSlug(s, { slug: "../etc" }), "invalid-input");
});
