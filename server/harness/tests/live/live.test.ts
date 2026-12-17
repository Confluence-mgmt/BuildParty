// Live end to end: real Claude lead, worker and judge, real Godot checks.
// Skips unless BP_LIVE=1 and ANTHROPIC_API_KEY are both set. Costs real money
// (a few dollars per run, capped by the budgets below). Run: make harness-live
import assert from "node:assert/strict";
import { test } from "node:test";
import { GodotChecks } from "../../src/checks.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../src/claude.ts";
import { runHarness } from "../../src/harness.ts";
import { scratchGame } from "../helpers.ts";

const skip =
  (process.env.BP_LIVE !== "1" && "BP_LIVE=1 not set") || (!process.env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY not set");
const deps = () => {
  const checks = new GodotChecks();
  return { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks };
};

test("live: make the sprite move twice as fast and turn red", { skip, timeout: 45 * 60_000 }, async () => {
  const g = scratchGame();
  const d = deps();
  d.checks.prepare(g.game);
  const r = await runHarness(
    {
      gameDir: g.game,
      task: "make the sprite move twice as fast and turn red",
      acceptance: ["The player sprite is red", "The sprite moves twice as fast as before, shown by a passing GUT test"],
      artifactsDir: g.out,
      workRoot: g.work,
      caps: { taskUsd: 8, workerUsd: 2.5 },
    },
    d,
  );
  console.log(JSON.stringify(r, null, 2));
  assert.equal(r.status, "passed", r.failureReport);
  assert.equal(r.verdict?.pass, true);
  assert.equal(r.merged, true);
});

test("live: an impossible task ends as a clean failure after 3 attempts", { skip, timeout: 45 * 60_000 }, async () => {
  const g = scratchGame();
  const d = deps();
  d.checks.prepare(g.game);
  const r = await runHarness(
    {
      gameDir: g.game,
      task: "turn this into a photorealistic open-world MMO with 1000 hand-made quests",
      acceptance: ["A photorealistic open world with 1000 distinct quests is visible on screen"],
      artifactsDir: g.out,
      workRoot: g.work,
      // Enough budget for 3 full attempts, so the stuck rule (not the budget) ends it.
      caps: { taskUsd: 12, taskTurns: 300, workerUsd: 2.5, workerTurns: 40 },
    },
    d,
  );
  console.log(JSON.stringify({ status: r.status, attempts: r.attempts.map((a) => a.outcome), report: r.failureReport }, null, 2));
  assert.equal(r.status, "failed", r.error ?? r.failureReport);
  assert.equal(r.attempts.length, 3);
  assert.equal(r.merged, false);
  assert.match(r.failureReport!, /after 3 attempt/);
});
