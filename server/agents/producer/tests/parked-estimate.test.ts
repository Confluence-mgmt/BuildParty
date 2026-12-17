// T-32c gap 4: parked tasks resumed after the build (a friend's lanes kept,
// then reassigned) get a fresh estimate against what is left of the budget,
// and the host is asked again when it moved more than 20% from the cost the
// build went ahead on. Mocked models and a fake harness, $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { budgets } from "../../../budget/src/registry.ts";
import { chatAsks } from "../../buddy/src/asks.ts";
import type { HarnessCall, HarnessOutcome } from "../src/adapter.ts";
import { allVote, FRIENDS, newSession, TestLink } from "./helpers.ts";

const tick = () => new Promise((r) => setTimeout(r, 5));

async function hostSays(text: string): Promise<boolean> {
  for (const a of chatAsks.for("p1", "m1")) if (await a.hear(text)) return true;
  return false;
}

/** A build that went ahead at $1 a task (host said yes), with Raj's World lane kept for later; each real task costs `cost`. */
async function builtWithKeptLane(cost: number) {
  budgets.reset({ taskUsd: 1 });
  chatAsks.clear("p1");
  const calls: string[] = [];
  const runner = async (c: HarnessCall): Promise<HarnessOutcome> => {
    calls.push(c.taskId!);
    return { status: "passed", cost: { usd: cost } };
  };
  const link = new TestLink(FRIENDS);
  const { s } = newSession(link, { interests: { m2: "sound effects and music", m3: "levels" }, harness: { runner, outDir: "/tmp/bp-parked-runs" } });
  await s.start();
  await allVote(s, link, "ok");
  await s.approve("m2");
  await s.approve("m3");
  budgets.party("p1").raise(100);
  const left = link.must("leave", { memberId: "m3" }).find((e) => e.type === "member-left");
  assert.ok(left && left.type === "member-left");
  await s.onMemberLeft("m3", left.lanesToDirector);
  assert.equal(await hostSays("keep"), true);
  const build = s.build();
  await tick();
  assert.equal(budgets.party("p1").view().asks.length, 1);
  assert.equal(await hostSays("yes"), true);
  await build;
  assert.equal(s.agreedTaskUsd, 1, "the build went ahead on $1 a task");
  // Meanwhile two call-out fixes ran at the same real price: the party now has its own average.
  budgets.party("p1").record({ usd: cost, agent: "studio", taskId: "co-1" });
  budgets.party("p1").record({ usd: cost, agent: "studio", taskId: "co-2" });
  const parked = s.events.filter((e) => e.type === "run" && "status" in e && e.status === "parked").length;
  return { link, s, calls, parked };
}

test("runParked: a re-estimate that moved more than 20% asks the host again before the parked tasks run", async () => {
  const { link, s, calls } = await builtWithKeptLane(3); // tasks really cost $3, not $1
  const before = calls.length;
  assert.ok(before > 0);
  assert.equal(await hostSays("reassign"), true);
  await tick();
  assert.equal(calls.length, before, "parked tasks wait for the new yes");
  const asks = budgets.party("p1").view().asks;
  assert.equal(asks.length, 1, "asked again");
  assert.ok(asks[0].usd > 0);
  assert.equal(asks[0].usd, 3 * asks[0].jobs, "fresh estimate: the party's own $3 average per task");
  assert.match(link.last("m1"), /It grew since you said yes\./);
  assert.doesNotMatch(link.last("m1"), /\$\s?\d|\bcosts?\b|\bbudget/i, "T-48: no money words");
  assert.equal(await hostSays("yes"), true);
  for (let i = 0; i < 50 && s.stage !== "built"; i++) await tick();
  for (let i = 0; i < 50 && calls.length === before; i++) await tick();
  assert.ok(calls.length > before, "parked tasks ran after the yes");
  assert.equal(s.agreedTaskUsd, 3);
});

test("runParked: an estimate within 20% is not a changed estimate (only the usual big-job rule may ask)", async () => {
  const { link, calls } = await builtWithKeptLane(1.1); // within 20% of the $1 agreed
  const before = calls.length;
  assert.equal(await hostSays("reassign"), true);
  for (let i = 0; i < 20 && calls.length === before && !budgets.party("p1").view().asks.length; i++) await tick();
  const asks = budgets.party("p1").view().asks;
  assert.ok(!link.linesFor("m1").some((t) => /changed since you said yes/.test(t)), "not asked as a changed estimate");
  if (asks.length) {
    assert.ok(asks[0].jobs >= 4, "a 4+ task resume is still a big job");
    assert.equal(await hostSays("yes"), true);
  }
  for (let i = 0; i < 50 && calls.length === before; i++) await tick();
  assert.ok(calls.length > before, "parked tasks ran");
});

test("runParked: the host can cancel the new estimate; the parked tasks stay queued, nothing runs", async () => {
  const { s, calls } = await builtWithKeptLane(3);
  const before = calls.length;
  assert.equal(await hostSays("reassign"), true);
  await tick();
  assert.equal(await hostSays("cancel"), true);
  for (let i = 0; i < 20 && s.stage !== "built"; i++) await tick();
  assert.equal(s.stage, "built");
  assert.equal(calls.length, before);
  assert.equal(budgets.party("p1").view().asks.length, 0);
});
