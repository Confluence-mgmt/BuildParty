// T-47 mutant check (research R3): the task's demo must FAIL on the unchanged
// game, and (mechanic demos that press keys) differ from a hands-off replay
// of the same length. Fake gates: the playtester's demo replay "passes" an
// expectation when the copy it runs on holds the change (and, for the input
// kind, when the demo pressed keys), so each rule is checked exactly.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { FakeChecks, PNG_1PX } from "../../harness/src/fake.ts";
import type { Demo } from "../src/demo.ts";
import { FakePlaytester, FakeReviewer } from "../src/fake.ts";
import { GatePipeline, MUTANT_BASE_REASON, MUTANT_HANDS_OFF_REASON } from "../src/pipeline.ts";
import type { DemoReport, PlaytestReport } from "../src/types.ts";

const root = mkdtempSync(join(tmpdir(), "bp-mutant-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const DEMO: Demo = {
  version: 1,
  duration_ms: 2000,
  inputs: [
    { t_ms: 500, action: "jump", pressed: true },
    { t_ms: 600, action: "jump", pressed: false },
  ],
  shots: [{ t_ms: 900, label: "top of the jump" }],
  expect: [{ label: "the jump goes higher than before", subject: "player", property: "global_position:y", from_ms: 500, to_ms: 1500, reduce: "min", relative: true, op: "lt", value: -150 }],
};

function png(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, Buffer.from(PNG_1PX, "base64"));
  return p;
}

function playReport(out: string): PlaytestReport {
  const shot = png(out, "shot-1.png");
  return {
    ok: true, reason: "Played 10 s: no crash.", seconds: 10, frames: 300, errors: [], screenshots: [shot], probes: [],
    checks: [{ name: "no-crash", ok: true, detail: "no crash" }], logPath: join(out, "playtest.log"), logTail: "",
  };
}

function demoReport(out: string, demo: Demo, ok: boolean): DemoReport {
  const shot = png(out, "demo-1.png");
  const results = demo.expect.map((e, index) => ({ index, label: e.label, ok, detail: ok ? "change -200 lt -150" : "change -90 lt -150" }));
  return {
    ...playReport(out), ok, reason: ok ? "The demo's checks passed." : "A demo check failed.",
    demo: { ok, file: ".buildparty/demos/P-02.json", passed: ok ? results.length : 0, failed: ok ? 0 : results.length, results, durationMs: demo.duration_ms, frames: 60, screenshots: [shot], inputs: "" },
  };
}

type Rule = "change-and-input" | "always" | "change-only";

function setup(name: string, rule: Rule, o: { mutant?: boolean; demo?: Demo } = {}) {
  const game = join(root, name, "game");
  mkdirSync(join(game, "scripts"), { recursive: true });
  writeFileSync(join(game, "project.godot"), "config_version=5\n");
  writeFileSync(join(game, "scripts/player.gd"), "extends Node\nconst JUMP := -560.0\n");
  const copy = join(root, name, "copy");
  mkdirSync(join(copy, "scripts"), { recursive: true });
  mkdirSync(join(copy, ".buildparty/demos"), { recursive: true });
  writeFileSync(join(copy, "project.godot"), "config_version=5\n");
  writeFileSync(join(copy, "scripts/player.gd"), "extends Node\nconst JUMP := -700.0\n");
  writeFileSync(join(copy, "scripts/new_power.gd"), "extends Node\n");
  const demo = o.demo ?? DEMO;
  writeFileSync(join(copy, ".buildparty/demos/P-02.json"), JSON.stringify(demo));
  const runs: { dir: string; inputs: number; changed: boolean }[] = [];
  const playtest = new FakePlaytester(
    (_c, out) => playReport(out),
    (dir, out, d) => {
      const changed = readFileSync(join(dir, "scripts/player.gd"), "utf8").includes("-700") && existsSync(join(dir, "scripts/new_power.gd"));
      runs.push({ dir, inputs: d.inputs.length, changed });
      const ok = rule === "always" ? true : rule === "change-only" ? changed : changed && d.inputs.length > 0;
      return demoReport(out, d, ok);
    },
  );
  const reviewer = new FakeReviewer();
  const pipeline = new GatePipeline({ build: new FakeChecks(), playtest, reviewer }, { mutantCheck: o.mutant ?? true });
  const input = {
    task: "make the jump higher", taskId: "P-02", mechanic: true,
    acceptance: ["demo: the jump goes higher than before"], gameDir: game, copyDir: copy, outDir: join(root, name, "out"),
  };
  return { game, copy, runs, reviewer, pipeline, input };
}

test("mutant check: a real mechanic demo (fails on the base, differs hands-off) passes the gates", async () => {
  const s = setup("real", "change-and-input");
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, true, r.reason);
  assert.equal(s.runs.length, 3, "the demo, the base replay and the hands-off replay");
  assert.deepEqual(s.runs.map((x) => [x.changed, x.inputs]), [[true, 2], [false, 2], [true, 0]]);
  assert.notEqual(s.runs[1].dir, s.copy, "the base replay runs on its own copy");
  assert.equal(s.reviewer.calls.length, 1);
  assert.match(readFileSync(join(s.input.outDir, "mutant/mutant.txt"), "utf8"), /base: failed[\s\S]*hands-off: different results/);
  assert.match(readFileSync(join(s.copy, "scripts/player.gd"), "utf8"), /-700/, "the worker's copy is untouched");
  // The code-first verdict (T-54c) gets the mutant result as evidence M1.
  const bundle = JSON.parse(readFileSync(join(s.input.outDir, "bundle.json"), "utf8"));
  assert.deepEqual({ base: bundle.mutant.baseAllPass, same: bundle.mutant.handsOffSame }, { base: false, same: false });
});

test("mutant check: a demo that passes on the unchanged game fails fast, before the reviewer", async () => {
  const s = setup("base-pass", "always");
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, false);
  assert.equal(r.failedGate, "playtest");
  assert.equal(r.reason, MUTANT_BASE_REASON);
  assert.match(r.reason!, /your demo passes without your change/i);
  assert.match(r.feedback!, /check something only the new mechanic does/);
  assert.equal(s.reviewer.calls.length, 0, "no reviewer spend");
  assert.deepEqual(r.gates.map((x) => `${x.gate}:${x.skipped ? "skip" : x.ok}`), ["build:true", "playtest:false", "reviewer:skip", "merge:skip"]);
});

test("mutant check: a mechanic demo whose results equal the hands-off replay fails", async () => {
  const s = setup("hands-off", "change-only");
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, false);
  assert.equal(r.failedGate, "playtest");
  assert.equal(r.reason, MUTANT_HANDS_OFF_REASON);
  assert.equal(s.runs.at(-1)!.inputs, 0, "the last replay pressed nothing");
  assert.equal(s.reviewer.calls.length, 0);
});

test("mutant check: a passive demo (no inputs) needs only to fail on the base", async () => {
  const s = setup("passive", "change-only", { demo: { ...DEMO, inputs: [] } });
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, true, r.reason);
  assert.equal(s.runs.length, 2, "no hands-off replay of a demo that presses nothing");
});

test("mutant check: off by default, so older callers keep today's gates", async () => {
  const s = setup("off", "always", { mutant: false });
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, true);
  assert.equal(s.runs.length, 1);
});
