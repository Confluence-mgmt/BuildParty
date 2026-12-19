// T-95: the plan's contract, replayed on the copy by the gate. Fake gates: the
// playtester's demo replay "passes" a contract expectation when the copy holds
// the change, so the gate's rule is checked exactly (no Godot).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { FakeChecks, PNG_1PX } from "../../harness/src/fake.ts";
import { contractReason, parseContract, scenarioOutcome, type Contract } from "../src/contract.ts";
import { DemoSchema, type Demo } from "../src/demo.ts";
import { FakePlaytester, FakeReviewer } from "../src/fake.ts";
import { GatePipeline } from "../src/pipeline.ts";
import type { DemoReport, PlaytestReport } from "../src/types.ts";

const root = mkdtempSync(join(tmpdir(), "bp-contract-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const CONTRACT: Contract = {
  version: 1,
  promise: "a new game starts with 5 lives",
  scenarios: [
    {
      version: 1, title: "a new game", duration_ms: 800, inputs: [],
      expect: [{ label: "a new game has 5 lives", subject: "node", path: "/root/GameManager", property: "lives", t_ms: 300, op: "eq", value: 5 }],
    },
  ],
};

function png(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "shot.png");
  writeFileSync(p, Buffer.from(PNG_1PX, "base64"));
  return p;
}

function playReport(out: string): PlaytestReport {
  return {
    ok: true, reason: "Played 10 s: no crash.", seconds: 10, frames: 300, errors: [], screenshots: [png(out)], probes: [],
    checks: [{ name: "no-crash", ok: true, detail: "no crash" }], logPath: join(out, "playtest.log"), logTail: "",
  };
}

function demoReport(out: string, d: Demo, ok: boolean, errors: string[] = []): DemoReport {
  const results = d.expect.map((e, index) => ({ index, label: e.label, ok, detail: ok ? "at 300 ms: 5.0 eq 5.0" : "at 300 ms: 3.0 eq 5.0" }));
  const checks = [
    { name: "no-crash" as const, ok: true, detail: "no crash" },
    ...(errors.length ? [{ name: "no-errors" as const, ok: false, detail: `${errors.length} error line(s)` }] : []),
    ...(ok && !errors.length ? [{ name: "demo" as const, ok: true, detail: "passed" }] : !ok && !errors.length ? [{ name: "demo" as const, ok: false, detail: "failed" }] : []),
  ];
  return {
    ...playReport(out), ok: ok && !errors.length, errors, reason: ok ? "passed" : "failed", checks,
    demo: { ok, file: "contract.json", passed: ok ? results.length : 0, failed: ok ? 0 : results.length, results, durationMs: d.duration_ms, frames: 24, screenshots: [png(out)], inputs: "" },
  };
}

function setup(name: string, o: { changed: boolean; contract?: unknown; errors?: string[] }) {
  const game = join(root, name, "game");
  const copy = join(root, name, "copy");
  for (const d of [game, copy]) {
    mkdirSync(join(d, "scripts"), { recursive: true });
    writeFileSync(join(d, "project.godot"), "config_version=5\n");
  }
  writeFileSync(join(game, "scripts/game_manager.gd"), "extends Node\nconst MAX_LIVES := 3\n");
  writeFileSync(join(copy, "scripts/game_manager.gd"), `extends Node\nconst MAX_LIVES := ${o.changed ? 5 : 4}\n`);
  const runs: { dir: string; demo: Demo }[] = [];
  const playtest = new FakePlaytester(
    (_c, out) => playReport(out),
    (dir, out, d) => {
      runs.push({ dir, demo: d });
      const has5 = readFileSync(join(dir, "scripts/game_manager.gd"), "utf8").includes(":= 5");
      return demoReport(out, d, has5, o.errors);
    },
  );
  const reviewer = new FakeReviewer();
  const pipeline = new GatePipeline({ build: new FakeChecks(), playtest, reviewer }, { mutantCheck: true, demoEvidence: true });
  const input = {
    task: "start with 5 lives", taskId: "L-1", mechanic: false, acceptance: ["probe: a new game has 5 lives"],
    gameDir: game, copyDir: copy, outDir: join(root, name, "out"), contract: o.contract ?? CONTRACT,
  };
  return { runs, reviewer, pipeline, input, copy };
}

test("contract: a change that does what the plan promised passes; the scenario runs on the copy, never written into it", async () => {
  const s = setup("pass", { changed: true });
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, true, r.reason);
  assert.equal(s.runs.length, 1);
  assert.equal(s.runs[0].dir, s.copy);
  assert.equal(s.reviewer.calls.length, 1, "then the reviewer");
  assert.ok(!existsSync(join(s.copy, ".buildparty")), "the contract is never put in the worker's copy");
  assert.deepEqual(JSON.parse(readFileSync(join(s.input.outDir, "contract.json"), "utf8")).failures, []);
});

test("contract: a wrong value is rejected at the playtest gate with the measured value, before the reviewer", async () => {
  const s = setup("wrong", { changed: false });
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, false);
  assert.equal(r.failedGate, "playtest");
  assert.match(r.reason!, /does not do what the plan promised \(a new game starts with 5 lives\): a new game: a new game has 5 lives \(at 300 ms: 3\.0 eq 5\.0\)/);
  assert.match(r.feedback!, /written before you coded/);
  assert.equal(s.reviewer.calls.length, 0, "the reviewer is never asked");
});

test("contract: no contract means today's gates (no replay); an invalid contract rejects", async () => {
  const none = setup("none", { changed: false });
  const { contract: _c, ...input } = none.input;
  assert.equal((await none.pipeline.run(input)).accepted, true);
  assert.equal(none.runs.length, 0);
  const bad = setup("bad", { changed: true, contract: { version: 1, promise: "x", scenarios: [] } });
  const r = await bad.pipeline.run(bad.input);
  assert.equal(r.accepted, false);
  assert.match(r.reason!, /contract is invalid/);
});

test("contract: error lines fail a scenario unless the contract lists them as the unchanged game's own", async () => {
  const err = ["ERROR: Removing a CollisionObject node during a physics callback is not allowed."];
  const strict = setup("errors", { changed: true, errors: err });
  const r = await strict.pipeline.run(strict.input);
  assert.equal(r.accepted, false);
  assert.match(r.reason!, /runs cleanly \(error while playing: ERROR: Removing a CollisionObject/);
  const allowed = setup("allowed", { changed: true, errors: err, contract: { ...CONTRACT, allow_errors: ["Removing a CollisionObject node during a physics callback"] } });
  assert.equal((await allowed.pipeline.run(allowed.input)).accepted, true);
});

test("scenarioOutcome and contractReason: plain rules", () => {
  const out = join(root, "units");
  const d = CONTRACT.scenarios[0];
  assert.equal(scenarioOutcome(demoReport(out, d, true)).ok, true);
  const failed = scenarioOutcome(demoReport(out, d, false));
  assert.equal(failed.ok, false);
  assert.equal(failed.failed.length, 1);
  assert.equal(failed.broken, undefined, "a failing expectation is a failure, not a broken run");
  const crash = { ...demoReport(out, d, true), checks: [{ name: "no-crash" as const, ok: false, detail: "crashed" }] };
  assert.equal(scenarioOutcome(crash).broken, "crashed");
  const many = contractReason(CONTRACT, [{ scenario: 1, title: "s", failed: Array.from({ length: 6 }, (_, i) => ({ label: `c${i}`, detail: "d" })) }]);
  assert.match(many, /and 2 more\.$/);
  assert.equal(parseContract({ ...CONTRACT, extra: 1 }).ok, false, "strict");
});

test("demo schema (T-95 probes): text, children, first and setup.set validate their fields", () => {
  const base = { version: 1, duration_ms: 1000, inputs: [] };
  const ok = (e: object) => DemoSchema.safeParse({ ...base, expect: [{ label: "x", t_ms: 100, op: "eq", value: 1, ...e }] }).success;
  assert.ok(ok({ subject: "text", pattern: "Moves: (\\d+)" }));
  assert.ok(!ok({ subject: "text" }), "text needs a pattern");
  assert.ok(!ok({ subject: "text", pattern: "(" }), "a bad regular expression");
  assert.ok(!ok({ subject: "text", pattern: "x", property: "text" }), "text reads no property");
  assert.ok(ok({ subject: "children", path: "HUD/Hearts" }));
  assert.ok(!ok({ subject: "children" }), "children needs a path");
  assert.ok(ok({ subject: "first", script: "res://scripts/block.gd", path: "Sprite2D", property: "texture:resource_path" }));
  assert.ok(ok({ subject: "first", group: "enemy", property: "velocity:x" }));
  assert.ok(ok({ subject: "first", class: "MeshInstance3D", under: "Level", deep: true, property: "visible" }));
  assert.ok(!ok({ subject: "first", class: "MeshInstance3D", property: "visible" }), "class needs under");
  assert.ok(!ok({ subject: "first", group: "a", script: "res://a.gd", property: "x" }), "one selector");
  assert.ok(!ok({ subject: "node", path: "A", property: "x", script: "res://a.gd" }), "script only for first");
  assert.ok(!ok({ subject: "group", group: "g", pattern: "x" }), "pattern only for text");
  const withSet = (set: unknown) => DemoSchema.safeParse({ ...base, setup: { set }, expect: [{ label: "x", subject: "group", group: "g", t_ms: 1, op: "ge", value: 0 }] }).success;
  assert.ok(withSet([{ path: "/root/LevelManager", property: "current_index", value: 4 }]));
  assert.ok(!withSet([{ path: "Level/Thing", property: "x", value: 1 }]), "autoloads only");
});

test("demo schema (T-95 blind smoke): a window cannot compare text (min/max need numbers), a point check can", () => {
  const e = { label: "brick art", subject: "node", path: "Ground", property: "texture:resource_path", op: "eq", value: "res://brick.jpg" };
  const demo = (x: Record<string, unknown>) => ({ version: 1, duration_ms: 800, inputs: [], expect: [{ ...e, ...x }] });
  assert.equal(DemoSchema.safeParse(demo({ from_ms: 100, to_ms: 700, reduce: "min" })).success, false);
  assert.equal(DemoSchema.safeParse(demo({ t_ms: 500 })).success, true);
});
