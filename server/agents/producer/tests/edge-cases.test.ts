// Spec "Edge cases" (T-32b) realize and the studio handle: a friend leaves
// (their lanes pause, the Director asks the host, in-flight tasks finish,
// the rest is parked, never dropped), and cost runaway (an estimate before a
// big build that waits for the host's yes; at 100% of the budget new tasks
// queue until the host raises it). Mocked models and a fake harness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DIRECTOR } from "@buildparty/protocol";
import { budgets } from "../../../budget/src/registry.ts";
import { chatAsks } from "../../buddy/src/asks.ts";
import type { HarnessCall, HarnessOutcome } from "../src/adapter.ts";
import { allVote, FRIENDS, newSession, TestLink } from "./helpers.ts";

// T-48: what players and hosts read never talks money.
const MONEY = /\bbudget|\bcosts?\b|\bspen[dt]|\bdollar|\$\s?\d/i;

/** A harness that can hold one task in flight until the test lets it finish. */
function heldHarness(holdTaskId?: string, costUsd = 0) {
  const calls: HarnessCall[] = [];
  let release!: () => void;
  let reached!: () => void;
  const inFlight = new Promise<void>((r) => (reached = r));
  const gate = new Promise<void>((r) => (release = r));
  const runner = async (c: HarnessCall): Promise<HarnessOutcome> => {
    calls.push(c);
    if (c.taskId === holdTaskId) {
      reached();
      await gate;
    }
    return { status: "passed", cost: { usd: costUsd } };
  };
  return { calls, runner, release: () => release(), inFlight };
}

async function approved(runner: (c: HarnessCall) => Promise<HarnessOutcome>) {
  const link = new TestLink(FRIENDS);
  const { s } = newSession(link, { interests: { m2: "sound effects and music", m3: "levels" }, harness: { runner, outDir: "/tmp/bp-edge-runs" } });
  await s.start();
  await allVote(s, link, "ok");
  await s.approve("m2");
  await s.approve("m3");
  assert.equal(s.stage, "approved");
  return { link, s };
}

const status = (link: TestLink, id: string) => link.state.tasks.find((t) => t.id === id)?.status;
const hostAsk = () => chatAsks.for("p1", "m1");
const tick = () => new Promise((r) => setTimeout(r, 5));

test("Friend leaves: their lanes pause, the task in flight finishes, the rest is parked; the Director asks the host; keep, then reassign", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const h = heldHarness("P-02");
  const { link, s } = await approved(h.runner);
  assert.equal(link.owner("world"), "m3");
  const build = s.build();
  await h.inFlight; // Raj's World task P-02 is being built
  const events = link.must("leave", { memberId: "m3" });
  const left = events.find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m3", left.lanesToDirector);
  assert.ok(s.paused.has("world"));
  const ask = link.last("m1");
  assert.match(ask, /^The Director asks: Raj left, so World and goal went back to the Director and is paused; Core loop still finishes; 1 task waits\./);
  assert.match(ask, /"reassign".*"give World and goal to <name>".*"keep"/);
  assert.match(link.last("m2"), /Raj left, so World and goal .*paused.*The Director is asking Mike/);
  h.release();
  await build;
  assert.equal(status(link, "P-02"), "done", "the task in flight finished");
  assert.equal(status(link, "P-08"), "todo", "the rest of the lane is parked, not dropped");
  assert.ok(!h.calls.some((c) => c.taskId === "P-08"));
  for (const id of ["P-03", "P-04", "P-05", "P-06", "P-07"]) assert.equal(status(link, id), "done", `${id} in other lanes ran`);
  assert.ok(link.state.status.some((l) => /World and goal: .*parked \(lane paused\)/.test(l.text)));
  assert.ok(s.events.some((e) => e.type === "run" && e.taskId === "P-08" && e.status === "parked"));

  // The host keeps it for later: still parked.
  const [a] = hostAsk();
  assert.ok(a, "the host's chat reads the answer first");
  assert.equal(await a.hear("what is for dinner?"), false, "other chat still reaches the buddy");
  assert.equal(await a.hear("keep it for later"), true);
  assert.match(link.last("m1"), /Kept for later: World and goal/);
  await tick();
  assert.equal(status(link, "P-08"), "todo");
  assert.equal(s.paused.get("world")?.kept, true);

  // Later the host reassigns it: the parked task runs.
  assert.equal(await a.hear("ok reassign it"), true);
  for (let i = 0; i < 50 && status(link, "P-08") !== "done"; i++) await tick();
  assert.equal(status(link, "P-08"), "done", "nothing dropped: the parked task ran");
  assert.equal(link.owner("world"), DIRECTOR);
  assert.equal(s.paused.size, 0);
  assert.equal(s.stage, "built");
});

test("Friend leaves: the host gives the lane to a friend, and a task that needs a parked one waits too", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const h = heldHarness();
  const { link, s } = await approved(h.runner);
  // Ana leaves before the build: Audio (P-07) parks, and World's P-08 (needs P-07) waits with it.
  const left = link.must("leave", { memberId: "m2" }).find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m2", left.lanesToDirector);
  await s.build();
  assert.equal(status(link, "P-07"), "todo");
  assert.equal(status(link, "P-08"), "todo");
  assert.equal(status(link, "P-06"), "done");
  const [a] = hostAsk();
  assert.equal(await a.hear("give audio to raj"), true);
  assert.equal(link.owner("audio"), "m3");
  assert.match(link.last("m3"), /Mike gave you Audio/);
  for (let i = 0; i < 50 && status(link, "P-08") !== "done"; i++) await tick();
  assert.equal(status(link, "P-07"), "done");
  assert.equal(status(link, "P-08"), "done");
});

test("Friend leaves: claiming a paused lane from the Board picks it back up", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const h = heldHarness();
  const { link, s } = await approved(h.runner);
  const left = link.must("leave", { memberId: "m2" }).find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m2", left.lanesToDirector);
  await s.build();
  assert.equal(status(link, "P-07"), "todo");
  assert.equal(s.claim("m3", "audio").ok, true);
  for (let i = 0; i < 50 && status(link, "P-08") !== "done"; i++) await tick();
  assert.equal(status(link, "P-07"), "done");
  assert.ok(s.events.some((e) => e.type === "lanes-resumed" && e.how === "claimed"));
});

test("Cost runaway: a big build states its cost estimate first and waits for the host's yes", async () => {
  budgets.reset({ taskUsd: 1 });
  chatAsks.clear("p1");
  const h = heldHarness(undefined, 0.5);
  const { link, s } = await approved(h.runner);
  budgets.party("p1").raise(20);
  let done = false;
  const build = s.build().then(() => (done = true));
  await tick();
  assert.equal(h.calls.length, 0, "nothing runs before the yes");
  // T-48: plain words before a big job, never money (the estimate stays on the meter).
  assert.match(link.last("m1"), /Before the studio starts: this is a big one, 8 tasks, so it'll take a while \(about (\d+ minutes|an hour|\d+ hours)\)\. Go ahead\?/);
  assert.match(link.last("m2"), /This build is a big one \(8 tasks\)\. Waiting for Mike's OK/);
  for (const m of ["m1", "m2"]) assert.doesNotMatch(link.last(m), MONEY, "no money words in the buddy's lines");
  const v = budgets.party("p1").view();
  assert.equal(v.asks.length, 1);
  assert.equal(v.asks[0].usd, 8);
  const [a] = hostAsk();
  assert.equal(await a.hear("not now"), true);
  assert.match(link.last("m1"), /OK, holding the build/);
  assert.doesNotMatch(link.last("m1"), MONEY);
  await tick();
  assert.equal(h.calls.length, 0, "not now keeps it waiting");
  assert.equal(budgets.party("p1").view().asks[0].held, true);
  assert.equal(await a.hear("yes"), true);
  await build;
  assert.equal(done, true);
  assert.equal(h.calls.length, 8);
  assert.ok(s.events.some((e) => e.type === "cost-approved"));
  // Costs are stored per task and lane.
  const after = budgets.party("p1").view();
  assert.equal(after.spentUsd, 4);
  assert.equal(after.perLane.reduce((n, l) => n + l.tasks, 0), 8);
});

test("Cost runaway: the meter's Yes button answers the same estimate", async () => {
  budgets.reset({ taskUsd: 1 });
  chatAsks.clear("p1");
  const h = heldHarness();
  const { s } = await approved(h.runner);
  budgets.party("p1").raise(20);
  const build = s.build();
  await tick();
  const id = budgets.party("p1").view().asks[0].id;
  assert.equal(budgets.party("p1").answer(id, "m1", true).ok, true);
  await build;
  assert.equal(h.calls.length, 8);
  assert.equal(hostAsk().length, 0, "the chat ask is closed");
});

test("Cost runaway: a free (dry) build or a small one never asks", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const h = heldHarness();
  const { s } = await approved(h.runner);
  await s.build();
  assert.equal(h.calls.length, 8);
  assert.equal(budgets.party("p1").view().asks.length, 0);
});

test("budget threshold: at 100% the next task queues until the host raises the budget", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const h = heldHarness(undefined, 2); // $2 a task on a $5 budget
  const { link, s } = await approved(h.runner);
  let done = false;
  const build = s.build().then(() => (done = true));
  for (let i = 0; i < 50 && h.calls.length < 2; i++) await tick();
  await tick();
  // T-32c: estimate + spent <= budget. Tasks 1 and 2 have no history ($0 estimate, $4 spent);
  // task 3's estimate is the party's $2 average and $4 + $2 > $5, so it waits instead of overshooting.
  assert.equal(h.calls.length, 2, "$4 spent of $5: the 3rd task ($2 estimate) waits");
  assert.equal(done, false);
  assert.equal(budgets.party("p1").view().waiting.length, 1);
  assert.ok(link.state.status.some((l) => /paused until building resumes/.test(l.text)));
  assert.ok(link.state.status.every((l) => !MONEY.test(l.text)), "status lines never talk money");
  budgets.party("p1").raise(30);
  await build;
  assert.equal(h.calls.length, 8);
  assert.equal(budgets.party("p1").view().spentUsd, 16);
});

/** How the buddy hub routes a host chat line: open asks in order, the first that takes it wins. */
async function hostSays(text: string): Promise<boolean> {
  for (const a of hostAsk()) if (await a.hear(text)) return true;
  return false;
}

test("Friend leaves: a parked task whose dependency failed meanwhile is skipped when its lane resumes", async () => {
  budgets.reset();
  chatAsks.clear("p1");
  const calls: string[] = [];
  let release!: () => void;
  let reached!: () => void;
  const inFlight = new Promise<void>((r) => (reached = r));
  const gate = new Promise<void>((r) => (release = r));
  const runner = async (c: HarnessCall): Promise<HarnessOutcome> => {
    calls.push(c.taskId!);
    if (c.taskId === "P-02") {
      reached();
      await gate;
    }
    return c.taskId === "P-07" ? { status: "failed", error: "audio broke", cost: { usd: 0 } } : { status: "passed", cost: { usd: 0 } };
  };
  const { link, s } = await approved(runner);
  const build = s.build();
  await inFlight;
  // Raj (World) leaves while World's P-02 builds: P-08 (World, needs Audio's P-07) parks; P-07 then fails.
  const left = link.must("leave", { memberId: "m3" }).find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m3", left.lanesToDirector);
  release();
  await build;
  assert.equal(status(link, "P-07"), "failed");
  assert.equal(status(link, "P-08"), "todo");
  assert.equal(await hostSays("reassign"), true);
  for (let i = 0; i < 50 && !s.events.some((e) => e.type === "run" && e.taskId === "P-08" && e.status === "skipped"); i++) await tick();
  assert.ok(s.events.some((e) => e.type === "run" && e.taskId === "P-08" && e.status === "skipped"), "skipped, not built on a broken base");
  assert.ok(!calls.includes("P-08"));
});

test("Cost runaway: the host's yes goes to the cost estimate, not to lanes kept for later", async () => {
  budgets.reset({ taskUsd: 1 });
  chatAsks.clear("p1");
  const h = heldHarness();
  const { link, s } = await approved(h.runner);
  budgets.party("p1").raise(20);
  const left = link.must("leave", { memberId: "m3" }).find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m3", left.lanesToDirector);
  assert.equal(await hostSays("keep"), true);
  const build = s.build();
  await tick();
  assert.equal(budgets.party("p1").view().asks.length, 1, "the estimate waits");
  assert.equal(await hostSays("yes"), true);
  await build;
  assert.ok(h.calls.length > 0, "the build started");
  assert.ok(s.paused.has("world"), "the kept lane stays kept");
  // A long chat line that mentions "later" is not a lane answer.
  assert.equal(await hostSays("I think we should talk about the boss fight later tonight with everyone"), false);
});

test("Cost runaway: the host can cancel an estimate on hold, and the build stops cleanly", async () => {
  budgets.reset({ taskUsd: 1 });
  chatAsks.clear("p1");
  const h = heldHarness();
  const { link, s } = await approved(h.runner);
  budgets.party("p1").raise(20);
  const build = s.build();
  await tick();
  assert.equal(await hostSays("not now"), true);
  assert.equal(await hostSays("cancel"), true);
  await assert.rejects(build, /cancelled/);
  assert.match(link.last("m1"), /dropped that build/);
  assert.equal(h.calls.length, 0);
  assert.equal(budgets.party("p1").view().asks.length, 0);
  assert.equal(hostAsk().length, 0);
});
