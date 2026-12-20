// T-38: real AI workers on a Roblox game: the party's real harness deps use
// T-37's non-visual gates and the roblox-programmer worker role, and the
// lead's test criteria stay (the non-visual reviewer reads tests by name).
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NonVisualGatePipeline } from "../../../gates/src/nonvisual.ts";
import { robloxEngine } from "../../../engines/roblox/adapter.ts";
import { FakeJudge, FakeLead, FakeWorker } from "../../../harness/src/fake.ts";
import { runHarness } from "../../../harness/src/harness.ts";
import type { CheckRunner, GateRunner } from "../../../harness/src/types.ts";
import { REPO_ROOT } from "../../src/agents.ts";
import { engineWorkerProfile, realHarnessDeps } from "../../src/realtask.ts";

function obbyCopy(): { root: string; game: string } {
  mkdirSync(join(REPO_ROOT, "build"), { recursive: true });
  const root = mkdtempSync(join(REPO_ROOT, "build", "t38-workers-"));
  const game = join(root, "game");
  cpSync(join(REPO_ROOT, "games/_roblox/obby"), game, { recursive: true });
  // A party's Roblox game names its engine in plan.json (server/flow robloxPlan).
  mkdirSync(join(game, ".buildparty"), { recursive: true });
  writeFileSync(join(game, ".buildparty/plan.json"), JSON.stringify({ engine: "roblox" }));
  return { root, game };
}

test("real harness deps for a Roblox game: non-visual gates, the roblox-programmer role, no plan contracts", () => {
  const { root, game } = obbyCopy();
  try {
    const d = realHarnessDeps(game, {});
    assert.ok(d.gates instanceof NonVisualGatePipeline, "T-37's non-visual gates");
    assert.equal(d.engine?.id, "roblox");
    assert.equal(d.contracts, undefined, "no plan contracts: Roblox can't replay scenarios");
    const profile = (d.worker as unknown as { o: { profile?: { role: string; prompt: string } } }).o.profile;
    assert.equal(profile?.role, "roblox-programmer");
    assert.match(profile!.prompt, /tools\/roblox\/check\.sh/);
    assert.throws(() => engineWorkerProfile("unity"), /no worker role/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("with no playtester (Roblox) the lead's test criteria reach the gates", async () => {
  const { root, game } = obbyCopy();
  try {
    const criteria = ["The unit tests in tests/Course.spec.luau pass", "The course has a new checkpoint"];
    const lead = new FakeLead(() => ({ summary: "add a checkpoint", steps: ["edit Course.luau"], acceptance: criteria }));
    const checks: CheckRunner = { run: async () => ({ ok: true, steps: [], logPath: "", logTail: "", durationMs: 0 }) };
    const seen: string[][] = [];
    const gates: GateRunner = {
      run: async (i) => {
        seen.push(i.acceptance);
        return { accepted: true, gates: [], screenshots: [], usage: { costUsd: 0, turns: 0 } } as never;
      },
    };
    const worker = new FakeWorker([(t) => void t.write("src/shared/Note.luau", "--!strict\nreturn {}\n")]);
    const r = await runHarness(
      { gameDir: game, task: "add a checkpoint", workRoot: join(root, "work"), artifactsDir: join(root, "out"), attemptsDir: null } as never,
      { lead, worker, judge: new FakeJudge(), checks, gates, engine: robloxEngine() },
    );
    assert.equal(r.status, "passed", JSON.stringify(r.error ?? r));
    assert.deepEqual(seen[0], criteria);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
