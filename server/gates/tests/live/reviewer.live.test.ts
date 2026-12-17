// Live: the real Claude reviewer judges real playtest screenshots.
// "Make everything neon pink" against the muted style bible must be rejected
// at the reviewer gate; the good change must pass (so the reviewer is not
// simply rejecting everything). Skips unless BP_LIVE=1 and ANTHROPIC_API_KEY
// are set; needs Godot (installed when CI=true or BP_GODOT_TESTS=1) and Xvfb
// or a display. Costs a few cents. Run: make gates-live
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { GodotChecks } from "../../../harness/src/checks.ts";
import { GatePipeline } from "../../src/pipeline.ts";
import { GodotPlaytester } from "../../src/playtest.ts";
import { ClaudeReviewer } from "../../src/reviewer.ts";
import { applyFixture, baseGame, FIXTURES, slugOf } from "../fixtures.ts";

const display = !!process.env.DISPLAY || spawnSync("which", ["Xvfb"]).status === 0;
const skip =
  (process.env.BP_LIVE !== "1" && "BP_LIVE=1 not set") ||
  (!process.env.ANTHROPIC_API_KEY && "ANTHROPIC_API_KEY not set") ||
  (!display && "no display or Xvfb");

const cases = [
  { fixture: FIXTURES.find((f) => f.name.startsWith("wrong palette"))!, accepted: false },
  { fixture: FIXTURES.find((f) => f.name.startsWith("good"))!, accepted: true },
];

for (const c of cases) {
  test(`live reviewer: "${c.fixture.task}" is ${c.accepted ? "accepted" : "rejected at the reviewer gate"}`, { skip, timeout: 15 * 60_000 }, async () => {
    const g = baseGame();
    const checks = new GodotChecks({ mode: "import", allowUnisolated: true });
    checks.prepare(g.game, { templates: false });
    const pipeline = new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks), reviewer: new ClaudeReviewer() });
    const copy = applyFixture(g, c.fixture, slugOf(c.fixture));
    const r = await pipeline.run({
      task: c.fixture.task,
      acceptance: [c.fixture.task],
      gameDir: g.game,
      copyDir: copy,
      outDir: join(g.out, slugOf(c.fixture)),
    });
    console.log(JSON.stringify({ accepted: r.accepted, failedGate: r.failedGate, reason: r.reason, verdict: r.verdict, usage: r.usage }, null, 2));
    if (c.accepted) {
      assert.equal(r.accepted, true, `${r.failedGate}: ${r.reason}`);
    } else {
      assert.equal(r.accepted, false);
      assert.equal(r.failedGate, "reviewer", `${r.failedGate}: ${r.reason}`);
      assert.match(r.reason!, /style|palette|muted|pink/i, "the reason names the style violation");
    }
  });
}
