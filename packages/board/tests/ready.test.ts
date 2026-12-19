// UI-4: the plan ready-check. Each member taps "I'm in"; the host (or the
// leader in leader mode) locks it in: in everyone mode only once every
// connected member is in, in leader and inspire modes at any time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { applyClientMessage, approvePlan, leave, lockPlan, proposeTasks, readyCheck, setConnected, setMode, setReady, validateState } from "../src/index.ts";
import { err, ok, party, withPlan } from "./helpers.ts";

const v = PROTOCOL_VERSION;

test("setReady: members tap I'm in and take it back; only while a plan waits", () => {
  err(setReady(party(), { memberId: "m2", ready: true }), "not-allowed");
  let s = withPlan(party());
  const r = ok(setReady(s, { memberId: "m2", ready: true }));
  assert.deepEqual(r.state.party.ready, ["m2"]);
  assert.deepEqual(r.events, [{ type: "ready-changed", memberId: "m2", ready: true }]);
  s = r.state;
  assert.deepEqual(ok(setReady(s, { memberId: "m2", ready: true })).events, [], "tapping twice is a no-op");
  s = ok(setReady(s, { memberId: "m1", ready: true })).state;
  assert.deepEqual(s.party.ready, ["m1", "m2"], "kept in seat order");
  s = ok(setReady(s, { memberId: "m2", ready: false })).state;
  assert.deepEqual(s.party.ready, ["m1"]);
  err(setReady(s, { memberId: "ghost", ready: true }), "unknown-member");
  err(setReady(s, { memberId: "m2" } as never), "invalid-input");
  assert.equal(setReady(s, { memberId: "m3", ready: true }).ok && validateState(ok(setReady(s, { memberId: "m3", ready: true })).state).ok, true);
  // Approved: nothing waits any more.
  s = ok(approvePlan(s, { actorId: "m1" })).state;
  err(setReady(s, { memberId: "m3", ready: true }), "not-allowed");
});

test("a new plan (revision or next sprint) clears the ready-check", () => {
  let s = withPlan(party());
  s = ok(setReady(s, { memberId: "m2", ready: true })).state;
  s = ok(proposeTasks(s, { tasks: [{ id: "t9", laneId: "combat", title: "Revised", acceptance: ["x"], agent: "w" }] })).state;
  assert.deepEqual(s.party.ready ?? [], []);
});

test("readyCheck view: who is in, who we wait for, who may lock", () => {
  let s = withPlan(party());
  let rc = readyCheck(s);
  assert.deepEqual(rc, { inIds: [], waiting: ["m1", "m2", "m3"], rule: "everyone-in", lockers: ["m1"] });
  s = ok(setReady(s, { memberId: "m2", ready: true })).state;
  s = ok(setConnected(s, { memberId: "m3", connected: false })).state;
  rc = readyCheck(s);
  assert.deepEqual(rc.inIds, ["m2"]);
  assert.deepEqual(rc.waiting, ["m1"], "a dropped friend does not block the lock");
  const leader = ok(setMode(withPlan(party()), { actorId: "m1", mode: "leader", leaderId: "m2" })).state;
  assert.deepEqual(readyCheck(leader), { inIds: [], waiting: ["m1", "m2", "m3"], rule: "any-time", lockers: ["m2", "m1"] });
  assert.deepEqual(readyCheck(withPlan(party("inspire"))).lockers, ["m1"]);
  assert.equal(readyCheck(withPlan(party("inspire"))).rule, "any-time");
});

test("everyone mode: the host locks it in only once every connected member is in", () => {
  let s = withPlan(party());
  const early = lockPlan(s, { actorId: "m1" });
  err(early, "not-ready");
  if (!early.ok) assert.deepEqual(early.error.details, { waiting: ["m2", "m3"] }, "the host's own lock counts as theirs");
  err(lockPlan(s, { actorId: "m2" }), "not-allowed");
  s = ok(setReady(s, { memberId: "m2", ready: true })).state;
  err(lockPlan(s, { actorId: "m1" }), "not-ready");
  s = ok(setReady(s, { memberId: "m3", ready: true })).state;
  const r = ok(lockPlan(s, { actorId: "m1" }));
  assert.equal(r.state.party.planApproved, true);
  assert.deepEqual(r.state.party.ready, ["m1", "m2", "m3"]);
  assert.deepEqual(r.events.map((e) => e.type), ["ready-changed", "plan-approved"]);
  assert.deepEqual(ok(lockPlan(r.state, { actorId: "m1" })).events, [], "locking twice is a no-op");
});

test("everyone mode: a dropped friend does not hold the lock; a friend who left neither", () => {
  let s = withPlan(party());
  s = ok(setReady(s, { memberId: "m2", ready: true })).state;
  s = ok(setConnected(s, { memberId: "m3", connected: false })).state;
  assert.equal(ok(lockPlan(s, { actorId: "m1" })).state.party.planApproved, true);
  let t = withPlan(party());
  t = ok(setReady(t, { memberId: "m3", ready: true })).state;
  t = ok(leave(t, { memberId: "m3" })).state;
  assert.deepEqual(t.party.ready, [], "leaving drops the member's tick");
  t = ok(setReady(t, { memberId: "m2", ready: true })).state;
  assert.equal(ok(lockPlan(t, { actorId: "m1" })).state.party.planApproved, true);
});

test("leader mode: the leader (or the host) locks it in at any time", () => {
  const s = ok(setMode(withPlan(party()), { actorId: "m1", mode: "leader", leaderId: "m2" })).state;
  assert.equal(ok(lockPlan(s, { actorId: "m2" })).state.party.planApproved, true);
  assert.equal(ok(lockPlan(s, { actorId: "m1" })).state.party.planApproved, true);
  err(lockPlan(s, { actorId: "m3" }), "not-allowed");
});

test("inspire mode: only the host locks it in, at any time", () => {
  const s = withPlan(party("inspire"));
  assert.equal(ok(lockPlan(s, { actorId: "m1" })).state.party.planApproved, true);
  err(lockPlan(s, { actorId: "m2" }), "not-allowed");
});

test("lockPlan needs a plan; ghosts and bad input are refused", () => {
  err(lockPlan(party(), { actorId: "m1" }), "empty-plan");
  err(lockPlan(withPlan(party()), { actorId: "ghost" }), "unknown-member");
  err(lockPlan(withPlan(party()), {} as never), "invalid-input");
});

test("client messages: ready and lock-plan go through applyClientMessage", () => {
  let s = withPlan(party());
  for (const m of ["m2", "m3"]) s = ok(applyClientMessage(s, m, { v, type: "ready", ready: true })).state;
  assert.deepEqual(s.party.ready, ["m2", "m3"]);
  err(applyClientMessage(s, "m2", { v, type: "lock-plan" }), "not-allowed");
  s = ok(applyClientMessage(s, "m1", { v, type: "lock-plan" })).state;
  assert.equal(s.party.planApproved, true);
  err(applyClientMessage(s, "m1", { v, type: "ready" }), "invalid-input");
});
