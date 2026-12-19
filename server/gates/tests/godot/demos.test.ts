// T-08c acceptance with real Godot: three mechanic tasks on the platformer kit
// (double jump, a coin pickup that raises the score, a critter that dies on a
// stomp). Each has an input demo that passes on the good build and fails on a
// broken build, through the whole gate pipeline (build, demo, random play,
// mocked reviewer). Then the determinism check: the same demo on the same build
// gives the same result 5 times in a row. Model calls: none (FakeReviewer).
// Runs when Godot is available (GODOT set) or may be installed (CI=true or
// BP_GODOT_TESTS=1), and a display or Xvfb exists. Otherwise skips.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { createHash as hash } from "node:crypto";
import { GodotChecks } from "../../../harness/src/checks.ts";
import { createWorkerCopy } from "../../../harness/src/workspace.ts";
import { scenarioOutcome } from "../../src/contract.ts";
import { DemoSchema, type Demo } from "../../src/demo.ts";
import { FakeReviewer } from "../../src/fake.ts";
import { GatePipeline } from "../../src/pipeline.ts";
import { GodotPlaytester } from "../../src/playtest.ts";
import { REPO } from "../fixtures.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const display = !!process.env.DISPLAY || spawnSync("which", ["Xvfb"]).status === 0;
const skip = (!process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)") || (!display && "no display or Xvfb");

const KIT = join(REPO, "games/_kits/platformer");
/** One floor, the spawn P, a coin c 6 tiles to the right, a critter G further on. */
const LEVEL = [
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#........................................#",
  "#..P.....c.........G.....................#",
  "##########################################",
].join("\n");

function edit(dir: string, file: string, from: string, to: string): void {
  const p = join(dir, file);
  const s = readFileSync(p, "utf8");
  if (!s.includes(from)) throw new Error(`fixture edit found nothing to change in ${file}`);
  writeFileSync(p, s.replace(from, to));
}

const doubleJump = (limit: number) => (d: string) => {
  edit(d, "kit/player.gd", "var _blink_time := 0.0", "var _blink_time := 0.0\nvar _air_jumps := 0");
  edit(d, "kit/player.gd", "\telse:\n\t\tcoyote = COYOTE_TIME\n", "\telse:\n\t\tcoyote = COYOTE_TIME\n\t\t_air_jumps = 0\n");
  edit(
    d, "kit/player.gd",
    '\t\t\tSfx.play("jump")\n\t\tvelocity.x',
    `\t\t\tSfx.play("jump")\n\t\telif _jump_buffer > 0.0 and _air_jumps < ${limit}:\n\t\t\tvelocity.y = JUMP_VELOCITY\n\t\t\t_air_jumps += 1\n\t\t\t_jump_buffer = 0.0\n\t\t\tSfx.play("jump")\n\t\tvelocity.x`,
  );
};

/** The level reloads once (the whole scene, player freed) when the player passes x0 + dx. */
const restartPast = (dx: number) => (d: string) => {
  edit(
    d, "kit/player.gd",
    "func _physics_process(delta: float) -> void:\n",
    "var _bp_x0 = null\n\nfunc _physics_process(delta: float) -> void:\n" +
      "\tif _bp_x0 == null:\n\t\t_bp_x0 = global_position.x\n" +
      `\tif global_position.x > _bp_x0 + ${dx} and not Engine.has_meta("bp_reloaded"):\n` +
      "\t\tEngine.set_meta(\"bp_reloaded\", true)\n\t\tget_tree().reload_current_scene.call_deferred()\n",
  );
};

const DEMOS: Record<string, Demo> = {
  // T-08b batch 7: grid kits reload their level on reset, which frees the
  // player the demo started with. The demo must find the new one.
  "P-04": DemoSchema.parse({
    version: 1, task: "P-04", title: "Running past the far mark restarts the level", duration_ms: 3200,
    inputs: [{ t_ms: 200, action: "move_right", pressed: true }, { t_ms: 900, action: "move_right", pressed: false }],
    shots: [{ t_ms: 3000, label: "back at the start" }],
    expect: [
      { label: "after the restart the player is back near the start", subject: "player", property: "global_position:x", t_ms: 3000, relative: true, op: "lt", value: 100 },
    ],
  }),
  "P-01": DemoSchema.parse({
    version: 1, task: "P-01", title: "Double jump", duration_ms: 2500,
    inputs: [
      { t_ms: 500, action: "jump", pressed: true }, { t_ms: 600, action: "jump", pressed: false },
      { t_ms: 750, action: "jump", pressed: true }, { t_ms: 850, action: "jump", pressed: false },
    ],
    shots: [{ t_ms: 400, label: "on the floor" }, { t_ms: 1100, label: "top of the second jump" }],
    expect: [
      {
        label: "the second jump lifts the player higher than one jump can (about 140 px)",
        subject: "player", property: "global_position:y", from_ms: 500, to_ms: 2000, reduce: "min", relative: true, op: "lt", value: -190,
      },
      { label: "the player lands again", subject: "player", property: "global_position:y", t_ms: 2400, relative: true, op: "ge", value: -2 },
    ],
  }),
  "P-02": DemoSchema.parse({
    version: 1, task: "P-02", title: "Coin raises the score", duration_ms: 2200,
    inputs: [{ t_ms: 300, action: "move_right", pressed: true }, { t_ms: 1600, action: "move_right", pressed: false }],
    shots: [{ t_ms: 1200, label: "just past the coin" }],
    expect: [
      { label: "no score before the coin", subject: "player", property: "coins", t_ms: 200, op: "eq", value: 0 },
      { label: "walking into the coin raises the score by 1", subject: "player", property: "coins", t_ms: 2000, op: "eq", value: 1 },
      { label: "the coin is used up", subject: "node", path: "Level/coin_9_8", property: "collected", t_ms: 2000, op: "eq", value: true },
    ],
  }),
  "P-03": DemoSchema.parse({
    version: 1, task: "P-03", title: "Stomp a critter", duration_ms: 2500,
    setup: { spawn: [600, 150] },
    inputs: [],
    shots: [{ t_ms: 450, label: "landing on the critter" }],
    expect: [
      { label: "the critter is alive at the start", subject: "node", path: "Level/critter_19_8", property: "dead", t_ms: 0, op: "eq", value: false },
      { label: "landing on it kills the critter", subject: "node", path: "Level/critter_19_8", property: "dead", t_ms: 2000, op: "eq", value: true },
      { label: "the stomp does not hurt the player", subject: "player", property: "hearts", t_ms: 2000, op: "eq", value: 3 },
    ],
  }),
};

interface Case {
  id: string;
  task: string;
  good: (dir: string) => void;
  broken: (dir: string) => void;
  /** The expectation the broken build must fail. */
  fails: RegExp;
}

const CASES: Case[] = [
  {
    id: "P-04", task: "running past the far mark restarts the level (the level reloads)",
    good: restartPast(80), broken: restartPast(100000), fails: /back near the start/,
  },
  {
    id: "P-01", task: "add a double jump: press jump again in the air to jump once more",
    good: doubleJump(1), broken: doubleJump(0), fails: /the second jump lifts the player higher/,
  },
  {
    id: "P-02", task: "a coin pickup right of the start that raises the score by 1",
    good: (d) => edit(d, "kit/coin.gd", "\tSfx.play(\"coin\")", "\tSfx.play(\"coin\")  # one point per coin"),
    broken: (d) => edit(d, "kit/coin.gd", "body.coins += 1", "body.coins += 0"),
    fails: /raises the score by 1/,
  },
  {
    id: "P-03", task: "critters die when the player stomps on them",
    good: (d) => edit(d, "kit/critter.gd", "\tdead = true\n\t_show_dead()\n\treturn STOMP_BOUNCE", "\tdead = true  # stomped\n\t_show_dead()\n\treturn STOMP_BOUNCE"),
    broken: (d) => edit(d, "kit/critter.gd", "\tdead = true\n\t_show_dead()\n\treturn STOMP_BOUNCE", "\treturn 0.0"),
    fails: /landing on it kills the critter/,
  },
];

const root = mkdtempSync(join(tmpdir(), "bp-demos-test-"));
const game = join(root, "games/platformer");
let checks: GodotChecks;
let pipeline: GatePipeline;
const reviewer = new FakeReviewer();

function copyFor(name: string, apply: (dir: string) => void, demoId: string): string {
  const dir = createWorkerCopy(game, join(root, "work", name, "platformer"));
  apply(dir);
  mkdirSync(join(dir, ".buildparty/demos"), { recursive: true });
  writeFileSync(join(dir, `.buildparty/demos/${demoId}.json`), JSON.stringify(DEMOS[demoId], null, 2));
  return dir;
}

before(() => {
  if (skip) return;
  cpSync(KIT, game, { recursive: true, filter: (s) => !/\/(\.godot|tests)(\/|$)/.test(s.slice(KIT.length)) });
  writeFileSync(join(game, "levels/level_01.txt"), LEVEL + "\n");
  checks = new GodotChecks({ mode: "import", timeoutMs: 5 * 60_000, allowUnisolated: true });
  checks.prepare(game, { templates: false });
  pipeline = new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks, { seconds: 4 }), reviewer });
});

for (const c of CASES) {
  for (const build of ["good", "broken"] as const) {
    test(`${c.id} "${c.task}": the demo ${build === "good" ? "passes on the good build" : "fails on a broken build"}`, { skip, timeout: 10 * 60_000 }, async () => {
      const copy = copyFor(`${c.id}-${build}`, c[build], c.id);
      const out = join(root, "out", `${c.id}-${build}`);
      const r = await pipeline.run({ task: c.task, taskId: c.id, acceptance: [c.task], gameDir: game, copyDir: copy, outDir: out });
      console.log(`${c.id} ${build}: accepted=${r.accepted} gate=${r.failedGate} reason=${r.reason}`);
      if (build === "good") {
        assert.equal(r.accepted, true, `${r.failedGate}: ${r.reason}\n${r.logTail ?? ""}`);
        assert.equal(r.demo?.ok, true);
        assert.equal(r.demo?.failed, 0);
        const call = reviewer.calls.at(-1)!;
        assert.match(call.demo ?? "", new RegExp(`${DEMOS[c.id].expect.length} of ${DEMOS[c.id].expect.length} passed`));
        assert.ok(call.screenshots[0].endsWith("demo-shot-1.png"), "the demo's frames reach the reviewer first");
        assert.ok(call.screenshots.some((s) => s.endsWith("demo-sequence.png")), "and its contact sheet");
        assert.match(call.playtest, /^Random play after the demo/, "random play still ran as the soak check");
      } else {
        assert.equal(r.accepted, false, `${c.id} broken build must be rejected`);
        assert.equal(r.failedGate, "playtest");
        assert.match(r.reason!, /^The input demo \.buildparty\/demos\/P-0\d\.json failed/);
        assert.match(r.reason!, c.fails);
        assert.equal(r.demo?.ok, false);
      }
    });
  }
}

// T-95: the contract probes (text, children, first, setup.set) on real Godot,
// on the unchanged kit: walk into the coin, read the HUD label, count the
// level's shown children (the coin hides, it is not freed), find nodes by
// script, group and class, and preset an autoload before the scene starts.
const PROBES = DemoSchema.parse({
  version: 1, task: "P-05", title: "Contract probes", duration_ms: 2200,
  setup: { set: [{ path: "/root/GameManager", property: "lives", value: 7 }] },
  inputs: [{ t_ms: 300, action: "move_right", pressed: true }, { t_ms: 1600, action: "move_right", pressed: false }],
  expect: [
    { label: "the HUD coin label reads 0 before the coin", subject: "text", pattern: "^x (\\d+)$", t_ms: 200, op: "eq", value: 0 },
    { label: "and 1 after it", subject: "text", pattern: "^x (\\d+)$", t_ms: 2000, op: "eq", value: 1 },
    { label: "the level shows one child fewer once the coin hides", subject: "children", path: "Level", t_ms: 2000, relative: true, op: "eq", value: -1 },
    { label: "the first node running critter.gd is alive", subject: "first", script: "res://kit/critter.gd", property: "dead", t_ms: 0, op: "eq", value: false },
    { label: "the first freezable node is that critter", subject: "first", group: "kit_freezable", property: "dead", t_ms: 0, op: "eq", value: false },
    { label: "the first Area2D directly under the level is the coin, used up", subject: "first", class: "Area2D", under: "Level", property: "collected", t_ms: 2000, op: "eq", value: true },
    { label: "a deep search finds the coin's sprite", subject: "first", class: "Sprite2D", under: "Level", deep: true, property: "visible", t_ms: 0, op: "eq", value: true },
    { label: "setup.set preset the autoload", subject: "node", path: "/root/GameManager", property: "lives", t_ms: 0, op: "eq", value: 7 },
  ],
});

test("T-95 probes: text, children, first (script, group, class, under, deep) and setup.set read the real game", { skip, timeout: 10 * 60_000 }, async () => {
  const copy = createWorkerCopy(game, join(root, "work", "probes", "platformer"));
  assert.equal((await checks.run(copy, join(root, "out", "probes-build"))).ok, true, "the copy imports");
  const r = await new GodotPlaytester(checks).demo(copy, join(root, "out", "probes"), PROBES, join(copy, "probes.json"));
  console.log(`probes: ${JSON.stringify(r.demo.results).slice(0, 1500)}`);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.demo.failed, 0);
});

test("T-95 key inputs: a key pressed by name moves the player through whatever action is bound to it", { skip, timeout: 10 * 60_000 }, async () => {
  const copy = createWorkerCopy(game, join(root, "work", "keys", "platformer"));
  assert.equal((await checks.run(copy, join(root, "out", "keys-build"))).ok, true, "the copy imports");
  const demo = DemoSchema.parse({
    version: 1, task: "P-06", title: "Right arrow by key name", duration_ms: 1500,
    inputs: [{ t_ms: 200, key: "Right", pressed: true }, { t_ms: 1000, key: "Right", pressed: false }],
    expect: [{ label: "holding the Right key walks right", subject: "player", property: "global_position:x", from_ms: 200, to_ms: 1400, reduce: "max", relative: true, op: "gt", value: 60 }],
  });
  const r = await new GodotPlaytester(checks).demo(copy, join(root, "out", "keys"), demo, join(copy, "keys.json"));
  assert.equal(r.ok, true, r.reason);
  const bad = await new GodotPlaytester(checks).demo(copy, join(root, "out", "keys-bad"), { ...demo, inputs: [{ t_ms: 200, key: "NoSuchKey", pressed: true }] }, join(copy, "keys-bad.json"));
  assert.equal(bad.ok, false, "an unknown key name is refused");
});

test("T-95 probes: a setup.set the game cannot take is an error line, so a contract scenario fails", { skip, timeout: 10 * 60_000 }, async () => {
  const copy = createWorkerCopy(game, join(root, "work", "probes-bad", "platformer"));
  assert.equal((await checks.run(copy, join(root, "out", "probes-bad-build"))).ok, true, "the copy imports");
  const bad = DemoSchema.parse({ ...PROBES, setup: { set: [{ path: "/root/GameManager", property: "no_such_thing", value: 1 }] }, expect: [PROBES.expect[0]] });
  const r = await new GodotPlaytester(checks).demo(copy, join(root, "out", "probes-bad"), bad, join(copy, "probes.json"));
  assert.equal(r.ok, false);
  assert.match(r.reason, /could not be set up: cannot set \/root\/GameManager\.no_such_thing/);
  const o = scenarioOutcome(r);
  assert.equal(o.ok, false, "a contract scenario with a bad preset fails");
  assert.match(o.broken ?? "", /cannot set/);
});

test("determinism: the same demo on the same build gives the same result 5 times in a row", { skip, timeout: 10 * 60_000 }, async () => {
  const copy = copyFor("determinism", doubleJump(1), "P-01");
  const built = await checks.run(copy, join(root, "out", "determinism-build"));
  assert.equal(built.ok, true, "the copy imports");
  const playtester = new GodotPlaytester(checks);
  const file = join(copy, ".buildparty/demos/P-01.json");
  const runs: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await playtester.demo(copy, join(root, "out", `determinism-${i}`), DEMOS["P-01"], file);
    assert.equal(r.ok, true, r.reason);
    const inputs = readFileSync(join(root, "out", `determinism-${i}`, "demo.log"), "utf8")
      .split("\n")
      .filter((l) => l.includes('"demo_input"') || l.includes('"demo_shot"'))
      .map((l) => l.replace(/"path":"[^"]*"/, ""));
    runs.push(JSON.stringify({ results: r.demo.results, frames: r.demo.frames, inputs }));
  }
  console.log(`determinism run 1: ${runs[0].slice(0, 400)}`);
  for (let i = 1; i < 5; i++) assert.equal(runs[i], runs[0], `run ${i + 1} differs from run 1`);
  assert.equal(new Set(runs.map((r) => hash("sha256").update(r).digest("hex"))).size, 1);
});
