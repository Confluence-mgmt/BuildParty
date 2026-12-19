// T-54b fix (sweep 50231179263, 0/26 with 26/26 verified): the worker's
// self-check tools use the same Godot binary and isolation setting as the
// gates' checks, and a $0 preflight stops a sweep before any spend when the
// tools cannot reach the engine (INFRA_ERROR, exit 70).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GodotAdapter } from "../../../server/engines/godot/adapter.ts";
import { INFRA_EXIT, toolEngine, toolsPreflight } from "../src/engine.ts";
import { prepareBase } from "../src/bases.ts";
import { loadBases, loadTasks } from "../src/tasks.ts";

const [task] = loadTasks(["plat-coin-value"]);
const game = () => prepareBase(task, loadBases(), join(mkdtempSync(join(tmpdir(), "bp-tools-eng-")), "game", task.base));

test("the tools' engine gets the binary the gates' checks resolved, even with GODOT unset", () => {
  const saved = { g: process.env.GODOT, b: process.env.BP_GODOT };
  delete process.env.GODOT;
  delete process.env.BP_GODOT;
  try {
    const e = toolEngine(game(), { godotBin: "/opt/godot/Godot_v4.6" }) as GodotAdapter;
    assert.equal(e.godot, "/opt/godot/Godot_v4.6");
    assert.equal(e.available(), true);
  } finally {
    if (saved.g !== undefined) process.env.GODOT = saved.g;
    if (saved.b !== undefined) process.env.BP_GODOT = saved.b;
  }
});

test("preflight: an engine with no binary is an infra_error before any spend", async () => {
  const saved = { g: process.env.GODOT, b: process.env.BP_GODOT };
  delete process.env.GODOT;
  delete process.env.BP_GODOT;
  try {
    const g = game();
    const why = await toolsPreflight(toolEngine(g, {}), g, join(g, "..", "pre"));
    assert.match(why ?? "", /no engine binary/);
    assert.equal(INFRA_EXIT, 70);
  } finally {
    if (saved.g !== undefined) process.env.GODOT = saved.g;
    if (saved.b !== undefined) process.env.BP_GODOT = saved.b;
  }
});

test("preflight: a check that fails on the untouched base is an infra_error", async () => {
  const g = game();
  const fake = {
    label: "Fake", available: () => true, supports: { runHeadless: false },
    check: async () => ({ ok: false, steps: [{ name: "import", ok: false }], logPath: "/x.log", logTail: "", durationMs: 1 }),
  };
  const why = await toolsPreflight(fake as never, g, join(g, "..", "pre"));
  assert.match(why ?? "", /fails on an untouched base game \(steps: import/);
});

test("preflight: tools that import and replay pass", async () => {
  const g = game();
  const fake = {
    label: "Fake", available: () => true, supports: { runHeadless: true },
    check: async () => ({ ok: true, steps: [{ name: "import", ok: true }], logPath: "/x.log", logTail: "", durationMs: 1 }),
    runDemo: async () => ({ ok: true, frames: 30, reason: "ok" }),
  };
  assert.equal(await toolsPreflight(fake as never, g, join(g, "..", "pre")), undefined);
});
