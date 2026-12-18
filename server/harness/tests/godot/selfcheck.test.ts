// T-54b on real Godot: the worker's check, run_demo and screenshot tools run
// through the engine adapter and the sandbox (T-26c's launcher; T-26e's
// worker jail where it is merged) on a copy of the platformer kit, and return
// the shapes the worker reads. Runs when Godot is available (GODOT set) or may
// be installed (CI=true or BP_GODOT_TESTS=1). Otherwise skips.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { godotEngine } from "../../../engines/godot/adapter.ts";
import { SelfCheck } from "../../src/selfcheck.ts";
import { callTool } from "../../src/workertools.ts";
import { createWorkerCopy } from "../../src/workspace.ts";
import { REPO } from "../helpers.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const skip = !process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)";
const display = !!process.env.DISPLAY || spawnSync("which", ["xvfb-run"]).status === 0;

function godotBin(): string {
  if (process.env.GODOT) return process.env.GODOT;
  const r = spawnSync(join(REPO, "scripts/ci/install-godot.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  return (process.env.GODOT = r.stdout.trim().split("\n").pop()!);
}

const DEMO = {
  version: 1,
  duration_ms: 1500,
  inputs: [{ t_ms: 400, action: "move_right", pressed: true }, { t_ms: 1300, action: "move_right", pressed: false }],
  shots: [{ t_ms: 1200, label: "after running right" }],
  expect: [{ label: "the hero runs right", subject: "player", property: "global_position:x", from_ms: 400, to_ms: 1400, reduce: "max", relative: true, op: "gt", value: 60 }],
};

test("worker tools on real Godot through the sandbox: check, run_demo (copy and base), screenshot", { skip: skip || (!display && "no display or xvfb-run"), timeout: 20 * 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-selfcheck-"));
  const base = join(root, "base", "platformer");
  cpSync(join(REPO, "games/_kits/platformer"), base, { recursive: true, filter: (s) => !s.includes("/.godot") && !s.includes("/addons/gut") && !s.includes("/tests") });
  const copy = createWorkerCopy(base, join(root, "work", "platformer"));
  mkdirSync(join(copy, ".buildparty/demos"), { recursive: true });
  writeFileSync(join(copy, ".buildparty/demos/T-RUN.json"), JSON.stringify(DEMO));
  const engine = godotEngine({ godot: godotBin(), allowUnisolated: true });
  const sc = new SelfCheck({ engine, copyDir: copy, baseDir: base, outDir: join(root, "tools"), taskId: "T-RUN", needsDemo: true });

  const c = JSON.parse(((await callTool(sc, "check")).content[0] as { text: string }).text);
  console.log("check", c);
  assert.equal(c.ok, true, `clean check on the kit: ${JSON.stringify(c.errors)}`);
  assert.deepEqual(c.errors, []);

  const d = await callTool(sc, "run_demo");
  const jd = JSON.parse((d.content[0] as { text: string }).text);
  console.log("run_demo", jd);
  assert.equal(jd.ok, true, JSON.stringify(jd));
  assert.equal(jd.results[0].label, "the hero runs right");
  assert.match(jd.results[0].detail, /\d/, "the measured value is in the detail");
  assert.ok(jd.frames >= 1, "marked frames come back");
  assert.equal(d.content[1]?.type, "image");
  assert.equal(sc.finishBlock(), undefined, "clean check and passing demo: the worker may finish");

  // The same demo on the base passes too (running right is not new): the mutant hint says so.
  const b = JSON.parse(((await callTool(sc, "run_demo", { on: "base" })).content[0] as { text: string }).text);
  assert.equal(b.on, "base");
  assert.equal(b.ok, true);
  assert.match(b.meaning, /proves nothing/);
  assert.equal(readFileSync(join(base, "kit/player.gd"), "utf8").length > 0, true);

  const s = await callTool(sc, "screenshot", { t_ms: 800 });
  const js = JSON.parse((s.content[0] as { text: string }).text);
  console.log("screenshot", js);
  assert.equal(js.ok, true, JSON.stringify(js));
  assert.equal(js.likelyBlank, false, "the kit renders a level");
  assert.equal(s.content[1]?.type, "image");

  // A broken script: check returns the error line with its location, and the finish is refused.
  writeFileSync(join(copy, "kit/coin.gd"), readFileSync(join(copy, "kit/coin.gd"), "utf8") + "\nfunc broken(:\n");
  const bad = JSON.parse(((await callTool(sc, "check")).content[0] as { text: string }).text);
  console.log("broken check", bad);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e: string) => /coin\.gd/.test(e)), JSON.stringify(bad.errors));
  assert.match(sc.finishBlock()!, /still reports errors/);
});
