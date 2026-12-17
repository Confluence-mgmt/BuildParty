// Live end to end: real Claude lead, worker and judge, real Godot checks.
// Skips unless ANTHROPIC_API_KEY is set. Costs real money (a few dollars per
// run, capped by the budgets below). Run: BP_LIVE=1 npm run test:live
import assert from "node:assert/strict";
import { test } from "node:test";
import { GodotChecks } from "../../src/checks.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../src/claude.ts";
import { runHarness } from "../../src/harness.ts";
import { scratchGame } from "../helpers.ts";

const skip = !process.env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY not set";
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
      caps: { taskUsd: 6, workerUsd: 1.5, workerTurns: 25 },
    },
    d,
  );
  console.log(JSON.stringify({ status: r.status, attempts: r.attempts.map((a) => a.outcome), report: r.failureReport }, null, 2));
  assert.notEqual(r.status, "passed");
  assert.notEqual(r.status, "error", r.error);
  assert.equal(r.merged, false);
  if (r.status === "failed") assert.equal(r.attempts.length, 3);
  assert.ok(r.failureReport);
});
