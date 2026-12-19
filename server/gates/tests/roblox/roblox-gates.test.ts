// T-37 on the real Roblox tools (BP_ENGINE_RUNTIME=roblox, the CI `roblox`
// job via `make roblox-test`): the task "add a double-jump pad to the obby"
// runs through the RobloxAdapter's checks (tools/roblox/check.sh in the
// sandbox) with mocked models. The good change passes every gate and
// merges; a Luau type error and a failing spec stop at the build gate; a
// remote that trusts the client builds fine and the reviewer catches it.
// `gates check --fake` on a Roblox game runs instead of throwing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { getEngine } from "../../../engines/registry.ts";
import { FakeJudge, FakeLead, FakeWorker } from "../../../harness/src/fake.ts";
import { runHarness } from "../../../harness/src/harness.ts";
import { nonVisualGates, RemoteTrustReviewer } from "../../src/nonvisual.ts";
import { ACCEPTANCE, CHANGES, obbyGame, TASK } from "../roblox-changes.ts";

const GATES = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const CLI = join(GATES, "src/cli.ts");
const runtime = (process.env.BP_ENGINE_RUNTIME ?? "").split(",").includes("roblox");
// Like the engines' Roblox toolchain tests: the CI runner has no unprivileged namespaces, and the
// sandbox itself is tested in server/harness and server/engines; these tests are about the gates.
const allowUnisolated = true;

describe("Roblox gates on the real tools", { skip: !runtime && "set BP_ENGINE_RUNTIME=roblox (make roblox-test)" }, () => {
  const engine = () => getEngine("roblox");

  for (const c of CHANGES) {
    it(`${c.name}: ${c.gate ? `caught at the ${c.gate} gate` : "passes every gate and merges"}`, async () => {
      const g = obbyGame();
      const checks = engine().checks({ allowUnisolated });
      const reviewer = new RemoteTrustReviewer();
      const worker = new FakeWorker([(t) => { for (const [p, text] of Object.entries(c.files)) t.write(p, text); }]);
      const r = await runHarness(
        { gameDir: g.game, task: TASK, acceptance: ACCEPTANCE, artifactsDir: g.out, workRoot: g.work, maxAttempts: 1 },
        { lead: new FakeLead(), worker, judge: new FakeJudge(), checks, gates: nonVisualGates(checks, { reviewer, engineLabel: engine().label }) },
      );
      const gates = r.attempts[0].gates!.map((x) => `${x.gate}:${x.skipped ? "skip" : x.ok}`);
      if (!c.gate) {
        assert.equal(r.status, "passed", r.failureReport);
        assert.equal(r.merged, true);
        assert.deepEqual(gates, ["build:true", "playtest:skip", "reviewer:true", "merge:true"]);
        const e = reviewer.calls[0].evidence;
        assert.equal(e.built, true);
        assert.deepEqual(e.steps.map((s) => s.name), ["roblox-project", "roblox-lint", "roblox-format", "roblox-analyze", "roblox-test", "roblox-build"]);
        assert.ok(e.tests.some((t) => t.ok && /DoubleJump > allows exactly one extra jump after the pad$/.test(t.name)), JSON.stringify(e.tests));
        assert.ok(e.tree.some((l) => /DoubleJumpPad \(Script\) <- src\/server\/DoubleJumpPad\.server\.luau/.test(l)), e.tree.join("\n"));
        assert.ok(e.remotes.some((h) => h.remote === "request" && h.unchecked.length === 0));
      } else {
        assert.equal(r.status, "failed");
        assert.equal(r.merged, false);
        assert.equal(r.failedGate, c.gate, r.failureReport);
        assert.match(r.attempts[0].gates!.find((x) => x.gate === c.gate)!.reason, c.reason!);
        assert.ok(!existsSync(join(g.game, "src/shared/DoubleJump.luau")), "nothing merged");
        if (c.gate === "build") assert.equal(reviewer.calls.length, 0);
      }
    });
  }

  it("gates check --fake on a Roblox game skips the playtest instead of throwing", async () => {
    const g = obbyGame();
    for (const [p, text] of Object.entries(CHANGES[0].files)) {
      mkdirSync(join(g.game, p, ".."), { recursive: true });
      writeFileSync(join(g.game, p), text);
    }
    const r = spawnSync(process.execPath, ["--import", "tsx", CLI, "check", "--fake", "--game", g.game, "--task", TASK, "--out", g.out, ...(allowUnisolated ? ["--allow-unisolated"] : [])], {
      encoding: "utf8", cwd: GATES, timeout: 300_000,
    });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    const report = JSON.parse(r.stdout);
    assert.deepEqual(report.gates.map((x: { gate: string; skipped?: boolean; ok: boolean }) => `${x.gate}:${x.skipped ? "skip" : x.ok}`), ["build:true", "playtest:skip", "reviewer:true", "merge:true"]);
  });
});
