// T-98: a friend's change runs first: the party's running plan-task workers pause (SIGSTOP on their whole
// process tree) and their wall clock stops until no friend's change runs (clean series 2 run 2, T-96).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { contTree, FriendsFirst, processTree, stopTree } from "../src/friend-first.ts";
import { friendsFirstFor, isFriendTask, runChild, runnerQueue } from "../src/workers.ts";

const state = (pid: number) => readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ")[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("friend tasks are the t- ids, plan tasks are not", () => {
  assert.equal(isFriendTask("t-co_abc"), true);
  assert.equal(isFriendTask("P-04"), false);
});

test("plan workers pause while a friend's change runs and resume after, in the order they came", () => {
  const calls: string[] = [];
  const q = new FriendsFirst({ stop: (p) => calls.push(`stop ${p}`), cont: (p) => calls.push(`cont ${p}`) });
  const hooks = { paused: () => calls.push("paused"), resumed: () => calls.push("resumed") };
  q.add(10, false, hooks);
  assert.deepEqual(calls, [], "no friend: the plan runs");
  q.add(20, true);
  assert.deepEqual(calls, ["stop 10", "paused"]);
  q.add(11, false, hooks);
  assert.deepEqual(q.pausedPids().sort(), [10, 11], "a plan task that starts meanwhile waits too");
  q.add(21, true);
  q.remove(20);
  assert.deepEqual(q.pausedPids().sort(), [10, 11], "still a friend's change running");
  q.remove(21);
  assert.deepEqual(q.pausedPids(), []);
  assert.deepEqual(calls.slice(-4), ["cont 10", "resumed", "cont 11", "resumed"]);
});

test("stopTree stops a worker and the processes under it; contTree runs them again", { skip: process.platform !== "linux" }, async () => {
  const p = spawn("sh", ["-c", "sleep 30 & sleep 30 & wait"], { detached: true, stdio: "ignore" });
  try {
    await sleep(300);
    const tree = processTree(p.pid!);
    assert.ok(tree.length >= 3, `the shell and its two sleeps: ${tree}`);
    stopTree(p.pid!);
    await sleep(100);
    for (const pid of tree) assert.equal(state(pid), "T", `${pid} stopped`);
    contTree(p.pid!);
    await sleep(100);
    for (const pid of tree) assert.notEqual(state(pid), "T", `${pid} runs`);
  } finally {
    process.kill(-p.pid!, "SIGKILL");
  }
});

test("a paused plan worker's wall clock stops: it finishes after the friend's change instead of timing out", { skip: process.platform !== "linux" }, async () => {
  const q = new FriendsFirst();
  const out = '{"status":"passed"}';
  // The plan worker needs 1.2 s of running time; its wall is 1.8 s; a friend's change holds it for 1.5 s.
  const plan = runChild("node", ["-e", `setTimeout(() => process.stdout.write('${out}'), 1200)`], { cwd: "/tmp", env: process.env, input: "", wallMs: 1800, priority: { q, friend: false } });
  await sleep(300);
  const friend = runChild("node", ["-e", `setTimeout(() => process.stdout.write('${out}'), 1500)`], { cwd: "/tmp", env: process.env, input: "", wallMs: 5000, priority: { q, friend: true } });
  assert.equal(q.pausedPids().length, 1, "the plan worker is paused");
  let friendAt = 0;
  let planAt = 0;
  const [f, pl] = await Promise.all([friend.then((r) => ((friendAt = Date.now()), r)), plan.then((r) => ((planAt = Date.now()), r))]);
  assert.equal(f.status, "passed");
  assert.equal(pl.status, "passed", "no time-out: the 1.5 s pause did not count against the 1.8 s wall");
  assert.ok(planAt >= friendAt, "the plan worker finished only after the friend's change");
});

test("a plan worker that stays over its running time is still killed at its wall", { skip: process.platform !== "linux" }, async () => {
  const q = new FriendsFirst();
  const r = await runChild("node", ["-e", "setTimeout(() => {}, 5000)"], { cwd: "/tmp", env: process.env, input: "", wallMs: 600, priority: { q, friend: false } });
  assert.equal(r.status, "error");
  assert.match(String(r.error), /ran out of time/);
});

test("every runner of a party shares one queue (the live e2e builds plan tasks and requests with two runners)", () => {
  assert.equal(friendsFirstFor("p_same"), friendsFirstFor("p_same"));
  assert.notEqual(friendsFirstFor("p_same"), friendsFirstFor("p_other"));
});

test("a friend's own worker is never stopped, and a plan worker waits at most its pause budget", async () => {
  const calls: string[] = [];
  const q = new FriendsFirst({ stop: (p) => calls.push(`stop ${p}`), cont: (p) => calls.push(`cont ${p}`) }, undefined, { maxPauseMs: 150 });
  q.add(30, true);
  q.add(31, true);
  q.add(40, false);
  assert.deepEqual(calls, ["stop 40"], "only the plan worker is stopped");
  await sleep(300);
  assert.deepEqual(calls, ["stop 40", "cont 40"], "past its budget it runs beside the friends' changes");
  q.add(32, true);
  assert.deepEqual(calls, ["stop 40", "cont 40"], "and is not stopped again");
  q.remove(30);
  q.remove(31);
  q.remove(32);
  q.remove(40);
});

test("friendsFirst: false gives a runner no queue; by default it gets the party's", () => {
  assert.equal(runnerQueue({ partyId: "p_off", friendsFirst: false }), undefined);
  assert.equal(runnerQueue({ partyId: "p_on" }), friendsFirstFor("p_on"));
});

test("worker children the party may pause get BP_PAUSABLE=1; others don't", { skip: process.platform !== "linux" }, async () => {
  const print = ["-e", "process.stdout.write(JSON.stringify({ status: String(process.env.BP_PAUSABLE) }))"];
  const env = { ...process.env, BP_PAUSABLE: undefined };
  const on = await runChild("node", print, { cwd: "/tmp", env, input: "", wallMs: 5000, priority: { q: new FriendsFirst(), friend: false } });
  const off = await runChild("node", print, { cwd: "/tmp", env, input: "", wallMs: 5000 });
  assert.equal(on.status, "1");
  assert.equal(off.status, "undefined");
});
