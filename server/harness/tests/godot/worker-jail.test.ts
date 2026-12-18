// T-26e with real Godot: a normal worker task still passes inside the
// workspace jail. The worker edits a GDScript file in its copy; the build
// check (import plus Genex's whole-project parse) passes, a broken edit
// fails, and a short headless run of the game (the demo) works, all through
// the same sandbox, with isolation required (no --allow-unisolated).
// Runs when Godot is available (GODOT set) or may be installed (CI=true or
// BP_GODOT_TESTS=1). Otherwise skips.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GodotChecks } from "../../src/checks.ts";
import { runSandboxed, workerIsolation } from "../../src/sandbox.ts";
import { createWorkerCopy } from "../../src/workspace.ts";
import { scratchGame } from "../helpers.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const iso = workerIsolation();
const skip = (!process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)") || (!iso.ok && `no isolation here: ${iso.why}`);

test("a worker's GDScript edit passes the build check and runs, inside the jail", { skip, timeout: 15 * 60_000 }, async () => {
  const g = scratchGame();
  // This test is about the jail, not GUT: without tests/ the build check needs no GUT download.
  rmSync(join(g.game, "tests"), { recursive: true, force: true });
  const checks = new GodotChecks({ timeoutMs: 8 * 60_000, mode: "import" });
  checks.prepare(g.game, { templates: false });

  const copy = createWorkerCopy(g.game, join(g.work, "good", "smoke"));
  // The worker's change: a new helper in player.gd, used nowhere else yet.
  writeFileSync(join(copy, "player.gd"), readFileSync(join(copy, "player.gd"), "utf8") + "\n\nfunc bp_speed_boost(x: float) -> float:\n\treturn x * 1.5\n");
  const ok = await checks.run(copy, join(g.out, "good"));
  assert.equal(ok.ok, true, JSON.stringify(ok.steps) + ok.logTail.slice(-3000));
  const log = readFileSync(ok.logPath, "utf8");
  assert.match(log, /filesystem=confined/);
  assert.match(log, /isolation=(userns|uid)/);

  // The demo: run the game headless for a few seconds in the same jail.
  const box = checks.sandbox(copy, join(g.out, "good"), join(g.out, "good", "demo.log"));
  const demo = await runSandboxed(checks.godotBin!, ["--headless", "--path", copy, "--quit-after", "90"], { ...box, cwd: copy, timeoutMs: 120_000, cpuSeconds: 120 });
  assert.equal(demo.code, 0, demo.stdout.slice(-1500) + demo.stderr.slice(-1500));
  assert.doesNotMatch(demo.stdout + demo.stderr, /SCRIPT ERROR|Parse Error/);

  const bad = createWorkerCopy(g.game, join(g.work, "bad", "smoke"));
  writeFileSync(join(bad, "player.gd"), readFileSync(join(bad, "player.gd"), "utf8") + "\nfunc broken(:\n");
  const r = await checks.run(bad, join(g.out, "bad"));
  assert.equal(r.ok, false, "a broken edit still fails the check inside the jail");
  assert.equal(r.steps.find((s) => s.name === "genex-check")?.ok, false);
});
