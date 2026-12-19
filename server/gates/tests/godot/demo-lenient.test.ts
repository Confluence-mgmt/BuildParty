// T-54b fix, real Godot: the demo replayer's two traps that rejected 8 of the
// baseline sweep's correct changes (run 50216997114). (1) A flag compared with
// a number ("airborne eq 1", or min/max over a flag) used to fail with "cannot
// compare true with 1.0"; flags now count as 1/0. (2) A node that is not there
// yet at its check time (a late-spawning player) used to fail at once with
// "node not found at 0 ms"; a point check now retries for a second, a range
// check skips the frames without it. A node that never appears still fails.
// Model calls: none. Skips like demos.test.ts without Godot or a display.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { GodotChecks } from "../../../harness/src/checks.ts";
import { createWorkerCopy } from "../../../harness/src/workspace.ts";
import { DemoSchema } from "../../src/demo.ts";
import { GodotPlaytester } from "../../src/playtest.ts";
import { REPO } from "../fixtures.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const display = !!process.env.DISPLAY || spawnSync("which", ["Xvfb"]).status === 0;
const skip = (!process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)") || (!display && "no display or Xvfb");

const KIT = join(REPO, "games/_kits/platformer");
const root = mkdtempSync(join(tmpdir(), "bp-demo-lenient-"));
const game = join(root, "games/platformer");
let player: GodotPlaytester;

/** The player adds a Node2D "BpLate" (x = 7) to the scene about 300 ms in. */
function lateNode(dir: string): void {
  const p = join(dir, "kit/player.gd");
  const s = readFileSync(p, "utf8");
  const at = "func _physics_process(delta: float) -> void:\n";
  if (!s.includes(at)) throw new Error("fixture edit found no _physics_process");
  writeFileSync(
    p,
    s.replace(
      at,
      "var _bp_t := 0.0\n\n" + at +
        "\t_bp_t += delta\n" +
        "\tif _bp_t > 0.3 and get_tree().current_scene.get_node_or_null(\"BpLate\") == null and not Engine.has_meta(\"bp_late\"):\n" +
        "\t\tEngine.set_meta(\"bp_late\", true)\n" +
        "\t\tvar n := Node2D.new()\n\t\tn.name = \"BpLate\"\n\t\tn.position.x = 7.0\n" +
        "\t\tget_tree().current_scene.add_child.call_deferred(n)\n",
    ),
  );
}

async function replay(name: string, demo: unknown) {
  const dir = createWorkerCopy(game, join(root, "work", name, "platformer"));
  lateNode(dir);
  const d = DemoSchema.parse(demo);
  const file = join(dir, ".buildparty/demos/L-01.json");
  mkdirSync(join(dir, ".buildparty/demos"), { recursive: true });
  writeFileSync(file, JSON.stringify(d));
  return player.demo(dir, join(root, "out", name), d, file);
}

before(() => {
  if (skip) return;
  cpSync(KIT, game, { recursive: true, filter: (s) => !/\/(\.godot|tests)(\/|$)/.test(s.slice(KIT.length)) });
  const checks = new GodotChecks({ mode: "import", timeoutMs: 5 * 60_000, allowUnisolated: true });
  checks.prepare(game, { templates: false });
  player = new GodotPlaytester(checks, { seconds: 3 });
});

const JUMP = [{ t_ms: 300, action: "jump", pressed: true }, { t_ms: 450, action: "jump", pressed: false }];

test("a flag compares with 1/0: airborne eq 1 in the air, max over the flag, eq true still works", { skip }, async () => {
  const r = await replay("flags", {
    version: 1, task: "L-01", duration_ms: 1500, inputs: JUMP,
    expect: [
      { label: "airborne is 1 just after the jump", subject: "player", property: "airborne", t_ms: 600, op: "eq", value: 1 },
      { label: "the flag's max over the jump is 1", subject: "player", property: "airborne", from_ms: 300, to_ms: 1000, reduce: "max", op: "eq", value: 1 },
      { label: "airborne is true in the air (a flag against a flag)", subject: "player", property: "airborne", t_ms: 600, op: "eq", value: true },
    ],
  });
  assert.deepEqual(r.demo.results.map((x) => [x.ok, x.detail]).filter(([ok]) => !ok), [], JSON.stringify(r.demo.results));
  assert.equal(r.demo.ok, true, `${r.reason} ${JSON.stringify(r.errors)}`);
});

test("a flag that is wrong still fails (no free pass)", { skip }, async () => {
  const r = await replay("flag-wrong", {
    version: 1, task: "L-01", duration_ms: 800, inputs: [],
    expect: [{ label: "airborne without a jump", subject: "player", property: "airborne", t_ms: 600, op: "eq", value: 1 }],
  });
  assert.equal(r.ok, false);
  assert.match(r.demo.results[0]!.detail, /0 eq 1/);
});

test("a node that appears late: a point check at 0 ms and a range check both see it", { skip }, async () => {
  const r = await replay("late", {
    version: 1, task: "L-01", duration_ms: 1500, inputs: [],
    expect: [
      { label: "late node at 0 ms", subject: "node", path: "BpLate", property: "position:x", t_ms: 0, op: "eq", value: 7 },
      { label: "late node over the run", subject: "node", path: "BpLate", property: "position:x", from_ms: 0, to_ms: 1200, reduce: "max", op: "eq", value: 7 },
    ],
  });
  assert.equal(r.demo.failed, 0, JSON.stringify(r.demo.results));
  assert.equal(r.demo.ok, true, `${r.reason} ${JSON.stringify(r.errors)}`);
});

test("a node that never appears still fails, and says which node", { skip }, async () => {
  const r = await replay("never", {
    version: 1, task: "L-01", duration_ms: 1500, inputs: [],
    expect: [
      { label: "missing at 0 ms", subject: "node", path: "NoSuchNode", property: "position:x", t_ms: 0, op: "eq", value: 7 },
      { label: "missing over the run", subject: "node", path: "NoSuchNode", property: "position:x", from_ms: 0, to_ms: 1200, reduce: "max", op: "eq", value: 7 },
    ],
  });
  assert.equal(r.ok, false);
  assert.equal(r.demo.failed, 2);
  for (const x of r.demo.results) assert.match(x.detail, /NoSuchNode not found/);
});
