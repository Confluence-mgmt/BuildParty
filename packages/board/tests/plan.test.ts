import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyClientMessage,
  approvePlan,
  claimLane,
  claimPath,
  normalizePath,
  pathsOverlap,
  proposeTasks,
  pushStatus,
  releaseClaims,
  releaseLane,
  setMode,
  setTaskStatus,
  startPhase,
} from "../src/index.ts";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { err, ok, party, withPitches, withPlan } from "./helpers.ts";

const PASS = { build: "pass", playtest: "pass", reviewer: "pass" } as const;

test("proposeTasks adds Director-held lanes and todo tasks, and resets approval", () => {
  const r = ok(proposeTasks(party(), {
    lanes: [{ id: "combat", name: "Combat" }],
    tasks: [{ id: "t1", laneId: "combat", title: "Slime jump", acceptance: ["jumps"], agent: "worker" }],
  }));
  assert.deepEqual(r.state.lanes, [{ id: "combat", name: "Combat", ownerId: "director" }]);
  assert.equal(r.state.tasks[0].status, "todo");
  assert.deepEqual(r.events, [{ type: "plan-proposed", laneIds: ["combat"], taskIds: ["t1"] }]);
  let s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  assert.equal(s.party.planApproved, true);
  s = ok(proposeTasks(s, { tasks: [{ id: "t3", laneId: "world", title: "Rocks", acceptance: ["rocks"], agent: "worker" }] })).state;
  assert.equal(s.party.planApproved, false, "a new proposal needs a new approval");
  err(proposeTasks(s, { lanes: [{ id: "combat", name: "Again" }], tasks: [{ id: "t9", laneId: "combat", title: "x", acceptance: ["y"], agent: "w" }] }), "duplicate-id");
  err(proposeTasks(s, { tasks: [{ id: "t1", laneId: "combat", title: "x", acceptance: ["y"], agent: "w" }] }), "duplicate-id");
  err(proposeTasks(s, { tasks: [{ id: "t9", laneId: "audio", title: "x", acceptance: ["y"], agent: "w" }] }), "unknown-lane");
  err(proposeTasks(s, { tasks: [] }), "invalid-input");
  err(proposeTasks(s, { tasks: [{ id: "t9", laneId: "combat", title: "x", acceptance: [], agent: "w" }] }), "invalid-input");
});

test("claimLane / releaseLane: double claim is a conflict", () => {
  let s = withPlan(party());
  const r = ok(claimLane(s, { memberId: "m2", laneId: "combat" }));
  assert.deepEqual(r.events, [{ type: "lane-claimed", laneId: "combat", memberId: "m2", previous: "director" }]);
  s = r.state;
  assert.deepEqual(s.members[1].lanes, ["combat"]);
  const dup = claimLane(s, { memberId: "m3", laneId: "combat" });
  err(dup, "lane-taken");
  if (!dup.ok) assert.deepEqual(dup.error.details, { laneId: "combat", ownerId: "m2" });
  assert.deepEqual(ok(claimLane(s, { memberId: "m2", laneId: "combat" })).events, [], "re-claiming your own lane is a no-op");
  err(claimLane(s, { memberId: "m2", laneId: "nope" }), "unknown-lane");
  err(claimLane(s, { memberId: "ghost", laneId: "combat" }), "unknown-member");
  err(releaseLane(s, { memberId: "m3", laneId: "combat" }), "not-owner");
  err(releaseLane(s, { memberId: "m3", laneId: "nope" }), "unknown-lane");
  err(releaseLane(s, { memberId: "ghost", laneId: "combat" }), "unknown-member");
  err(releaseLane(s, { memberId: "m3" } as never), "invalid-input");
  err(claimLane(s, { laneId: "combat" } as never), "invalid-input");
  const rel = ok(releaseLane(s, { memberId: "m2", laneId: "combat" }));
  assert.equal(rel.state.lanes[0].ownerId, "director");
  assert.deepEqual(rel.state.members[1].lanes, []);
  assert.deepEqual(rel.events, [{ type: "lane-released", laneId: "combat", memberId: "m2" }]);
  s = ok(claimLane(rel.state, { memberId: "m3", laneId: "combat" })).state;
  assert.equal(s.lanes[0].ownerId, "m3", "a released lane can be claimed again");
  // A lane with no owner at all (hand-built state) can be claimed too.
  const bare = structuredClone(s);
  delete bare.lanes[1].ownerId;
  assert.deepEqual(ok(claimLane(bare, { memberId: "m1", laneId: "world" })).events, [{ type: "lane-claimed", laneId: "world", memberId: "m1" }]);
});

test("approvePlan: host or leader, needs open tasks, idempotent", () => {
  const s = withPlan(party());
  err(approvePlan(s, { actorId: "m2" }), "not-allowed");
  err(approvePlan(party(), { actorId: "m1" }), "empty-plan");
  err(approvePlan(s, {} as never), "invalid-input");
  const r = ok(approvePlan(s, { actorId: "m1" }));
  assert.deepEqual(r.events, [{ type: "plan-approved", by: "m1" }]);
  assert.deepEqual(ok(approvePlan(r.state, { actorId: "m1" })).events, []);
  const led = ok(setMode(s, { actorId: "m1", mode: "leader", leaderId: "m3" })).state;
  ok(approvePlan(led, { actorId: "m3" }));
});

test("setTaskStatus: work waits for approval, done needs all gates", () => {
  let s = withPlan(party());
  err(setTaskStatus(s, { taskId: "t1", status: "doing" }), "plan-not-approved");
  s = ok(approvePlan(s, { actorId: "m1" })).state;
  err(setTaskStatus(s, { taskId: "t1", status: "done", gate: PASS }), "bad-transition");
  err(setTaskStatus(s, { taskId: "t9", status: "doing" }), "unknown-task");
  err(setTaskStatus(s, { taskId: "t1", status: "blocked" as never }), "invalid-input");
  let r = ok(setTaskStatus(s, { taskId: "t1", status: "doing" }));
  assert.deepEqual(r.events, [{ type: "task-status", taskId: "t1", status: "doing", previous: "todo" }]);
  s = ok(setTaskStatus(r.state, { taskId: "t1", status: "review", gate: { build: "pass" } })).state;
  assert.deepEqual(s.tasks[0].gate, { build: "pass", playtest: "pending", reviewer: "pending" });
  err(setTaskStatus(s, { taskId: "t1", status: "done" }), "gates-not-passed");
  s = ok(setTaskStatus(s, { taskId: "t1", status: "review", gate: { playtest: "pass" } })).state;
  assert.deepEqual(s.tasks[0].gate, { build: "pass", playtest: "pass", reviewer: "pending" });
  assert.deepEqual(ok(setTaskStatus(s, { taskId: "t1", status: "review" })).events, [], "same status, no gate: no-op");
  r = ok(setTaskStatus(s, { taskId: "t1", status: "done", gate: { reviewer: "pass" } }));
  assert.equal(r.state.tasks[0].status, "done");
  err(setTaskStatus(r.state, { taskId: "t1", status: "doing" }), "bad-transition");
  // Failed tasks can be retried.
  s = ok(setTaskStatus(s, { taskId: "t2", status: "doing" })).state;
  s = ok(setTaskStatus(s, { taskId: "t2", status: "failed", gate: { build: "fail" } })).state;
  s = ok(setTaskStatus(s, { taskId: "t2", status: "todo" })).state;
  assert.equal(s.tasks[1].status, "todo");
  assert.equal(s.tasks[1].gate, undefined, "retry clears old gate results");
});

test("setTaskStatus: rework after passing gates must pass them again", () => {
  let s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing" })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "review", gate: PASS })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing" })).state;
  assert.equal(s.tasks[0].gate, undefined);
  s = ok(setTaskStatus(s, { taskId: "t1", status: "review" })).state;
  err(setTaskStatus(s, { taskId: "t1", status: "done" }), "gates-not-passed");
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing", gate: { build: "pass" } })).state;
  assert.deepEqual(s.tasks[0].gate, { build: "pass", playtest: "pending", reviewer: "pending" }, "a gate given with the move is kept");
  ok(setTaskStatus(s, { taskId: "t1", status: "review", gate: PASS }));
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing", gate: { playtest: "pass" } })).state;
  assert.deepEqual(s.tasks[0].gate, { build: "pass", playtest: "pass", reviewer: "pending" }, "gate updates while staying in doing add up");
});

test("claimPath: another lane holding the path is a conflict", () => {
  let s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  const r = ok(claimPath(s, { path: "./scenes//slime.tscn", laneId: "combat", taskId: "t1" }));
  assert.deepEqual(r.events, [{ type: "path-claimed", path: "scenes/slime.tscn", laneId: "combat", taskId: "t1" }]);
  s = r.state;
  const c = claimPath(s, { path: "scenes/slime.tscn", laneId: "world", taskId: "t2" });
  err(c, "path-conflict");
  if (!c.ok) assert.deepEqual(c.error.details, { path: "scenes/slime.tscn", holder: { path: "scenes/slime.tscn", laneId: "combat", taskId: "t1" } });
  err(claimPath(s, { path: "scenes/", laneId: "world", taskId: "t2" }), "path-conflict");
  assert.deepEqual(ok(claimPath(s, { path: "scenes/slime.tscn", laneId: "combat", taskId: "t1" })).events, [], "same claim twice is a no-op");
  ok(claimPath(s, { path: "scenes/forest.tscn", laneId: "world", taskId: "t2" }));
  s = ok(claimPath(s, { path: "assets/", laneId: "world", taskId: "t2" })).state;
  err(claimPath(s, { path: "assets/trees/oak.png", laneId: "combat", taskId: "t1" }), "path-conflict");
  err(claimPath(s, { path: "../outside", laneId: "combat", taskId: "t1" }), "invalid-input");
  err(claimPath(s, { path: "./", laneId: "combat", taskId: "t1" }), "invalid-input");
  err(claimPath(s, { path: "a", laneId: "nope", taskId: "t1" }), "unknown-lane");
  err(claimPath(s, { path: "a", laneId: "combat", taskId: "t9" }), "unknown-task");
  err(claimPath(s, { path: "a", laneId: "combat", taskId: "t2" }), "task-lane-mismatch");
  err(claimPath(s, { path: "assets", laneId: "combat", taskId: "t1" }), "path-conflict");
  s = ok(claimPath(s, { path: "scripts", laneId: "combat", taskId: "t1" })).state;
  err(claimPath(s, { path: "scripts/tree.gd", laneId: "world", taskId: "t2" }), "path-conflict");
  err(claimPath(s, { path: "scripts/", laneId: "world", taskId: "t2" }), "path-conflict");
  s = ok(setTaskStatus(s, { taskId: "t2", status: "doing" })).state;
  s = ok(setTaskStatus(s, { taskId: "t2", status: "failed" })).state;
  err(claimPath(s, { path: "music/", laneId: "world", taskId: "t2" }), "bad-transition");
});

test("claims are released when a task ends, or by hand", () => {
  let s = ok(approvePlan(withPlan(party()), { actorId: "m1" })).state;
  s = ok(claimPath(s, { path: "scenes/slime.tscn", laneId: "combat", taskId: "t1" })).state;
  s = ok(claimPath(s, { path: "scripts/slime.gd", laneId: "combat", taskId: "t1" })).state;
  s = ok(setTaskStatus(s, { taskId: "t1", status: "doing" })).state;
  const f = ok(setTaskStatus(s, { taskId: "t1", status: "failed" }));
  assert.deepEqual(f.events[1], { type: "claims-released", taskId: "t1", paths: ["scenes/slime.tscn", "scripts/slime.gd"] });
  assert.deepEqual(f.state.claims, []);
  ok(claimPath(f.state, { path: "scenes/slime.tscn", laneId: "world", taskId: "t2" }));
  const h = ok(releaseClaims(s, { taskId: "t1" }));
  assert.deepEqual(h.state.claims, []);
  assert.deepEqual(ok(releaseClaims(h.state, { taskId: "t1" })).events, []);
  err(releaseClaims(s, { taskId: "" }), "invalid-input");
  assert.equal(ok(setTaskStatus(f.state, { taskId: "t2", status: "doing" })).events.length, 1, "no claims: no release event");
});

test("normalizePath and pathsOverlap", () => {
  assert.equal(normalizePath("./a//b/"), "a/b/");
  assert.equal(normalizePath("a/./b"), "a/b");
  assert.equal(normalizePath("./"), "");
  assert.ok(pathsOverlap("a/", "a/b"));
  assert.ok(pathsOverlap("a/b", "a/"));
  assert.ok(!pathsOverlap("a/b", "a/bc"));
  assert.ok(!pathsOverlap("ab/", "a/"));
  assert.ok(pathsOverlap("scenes", "scenes/main.tscn"), "a slash-less folder still covers its files");
  assert.ok(pathsOverlap("scenes", "scenes/"));
  assert.ok(!pathsOverlap("scenes", "scenes2/x"));
});

test("pushStatus keeps the latest line per agent", () => {
  let s = party();
  s = ok(pushStatus(s, { agent: "worker-1", text: "building", pct: 10 })).state;
  s = ok(pushStatus(s, { agent: "reviewer", text: "reading", pct: 0 })).state;
  const r = ok(pushStatus(s, { agent: "worker-1", text: "playtesting", pct: 80 }));
  assert.deepEqual(r.state.status, [
    { agent: "worker-1", text: "playtesting", pct: 80 },
    { agent: "reviewer", text: "reading", pct: 0 },
  ]);
  assert.deepEqual(r.events, [{ type: "status", agent: "worker-1" }]);
  err(pushStatus(s, { agent: "x", text: "y", pct: 150 }), "invalid-input");
});

test("applyClientMessage routes Board messages and rejects the rest", () => {
  const v = PROTOCOL_VERSION;
  let s = withPlan(withPitches(party()));
  s = ok(applyClientMessage(s, "m2", { v, type: "vote", cardId: "c1", value: 1 })).state;
  assert.deepEqual(s.cards[0].votes, { m2: 1 });
  s = ok(applyClientMessage(s, "m2", { v, type: "claim-lane", laneId: "combat" })).state;
  assert.equal(s.lanes[0].ownerId, "m2");
  s = ok(applyClientMessage(s, "m2", { v, type: "claim-lane", laneId: "combat", release: true })).state;
  assert.equal(s.lanes[0].ownerId, "director");
  err(applyClientMessage(s, "m2", { v, type: "approve-plan" }), "not-allowed");
  s = ok(applyClientMessage(s, "m1", { v, type: "set-mode", mode: "leader", leaderId: "m3" })).state;
  s = ok(applyClientMessage(s, "m3", { v, type: "start-phase", phase: "ideate" })).state;
  assert.equal(s.party.phase, "ideate");
  s = ok(applyClientMessage(s, "m3", { v, type: "approve-plan" })).state;
  assert.equal(s.party.planApproved, true);
  err(applyClientMessage(s, "m2", { v, type: "chat-to-buddy", text: "hi" }), "unsupported-message");
  err(applyClientMessage(s, "m2", { v: 999, type: "vote", cardId: "c1", value: 1 }), "invalid-input");
  err(applyClientMessage(s, "ghost", { v, type: "approve-plan" }), "unknown-member");
  // implement needs approval, which we have; realize first.
  s = ok(startPhase(s, { actorId: "m1", phase: "realize" })).state;
  ok(startPhase(s, { actorId: "m1", phase: "implement" }));
});
