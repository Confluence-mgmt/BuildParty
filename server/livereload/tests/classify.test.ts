// T-20 unit tests (no Godot): what changed, live patch or restart, the patch
// preset, the control files.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { autoloadClosure, classify, Control, diffGames, isRuntimePath, patchPreset, PATCH_PRESET, resourceOf } from "../src/index.ts";
import { writeJsonAtomic } from "../src/control.ts";

const root = mkdtempSync(join(tmpdir(), "bp-lr-unit-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

const PROJECT = `config_version=5

[application]

run/main_scene="res://kit/world.tscn"

[autoload]

Net="*res://addons/bp_net/net.gd"
Reload="*res://addons/bp_reload/reload.gd"
GameManager="*res://scripts/game_manager.gd"
`;

/** A small game tree: { relative path: contents }. */
function game(files: Record<string, string>): string {
  const dir = join(root, `g${++n}`);
  const all: Record<string, string> = {
    "project.godot": PROJECT,
    "addons/bp_net/net.gd": 'extends Node\nconst NetUtil := preload("net_util.gd")\nconst U := preload("res://addons/bp_net/net_util.gd")\n',
    "addons/bp_net/net_util.gd": "extends RefCounted\n",
    "addons/bp_reload/reload.gd": "extends Node\n",
    "scripts/game_manager.gd": 'extends Node\nconst SAVE := preload("res://scripts/save_format.gd")\nfunc lose():\n\tget_tree().change_scene_to_file("res://scenes/GameOver.tscn")\n\tload("res://levels/level_01.txt")\n',
    "scripts/save_format.gd": "extends RefCounted\n",
    "scripts/player.gd": "extends CharacterBody2D\nconst SPEED := 200.0\n",
    "kit/player.gd": 'extends "res://scripts/player.gd"\n',
    "kit/world.tscn": '[gd_scene format=3]\n[ext_resource type="Script" path="res://kit/world.gd" id="1"]\n[node name="World" type="Node2D"]\n',
    "kit/world.gd": "extends Node2D\n",
    "scenes/GameOver.tscn": "[gd_scene format=3]\n",
    "levels/level_01.txt": "....\n",
    "assets/hero.png": "png-bytes",
    "assets/hero.png.import": '[remap]\nimporter="texture"\n',
    "tests/test_x.gd": "extends GutTest\n",
    "KIT.md": "# kit\n",
    ".buildparty/GameSoul.md": "soul\n",
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    if (text === undefined) continue;
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

function pair(change: Record<string, string>, base: Record<string, string> = {}) {
  const a = game(base);
  const b = game({ ...base, ...change });
  const d = diffGames(a, b);
  return { d, c: classify(d, a, b) };
}

test("diff: changed, added and removed runtime files; caches, tests and docs never count", () => {
  const a = game({});
  const b = game({ "scripts/player.gd": "extends CharacterBody2D\nconst SPEED := 400.0\n", "kit/new.gd": "extends Node\n", "tests/test_x.gd": "changed", "KIT.md": "changed" });
  rmSync(join(b, "levels/level_01.txt"));
  mkdirSync(join(b, ".godot/imported"), { recursive: true });
  writeFileSync(join(b, ".godot/imported/x.ctex"), "cache");
  assert.deepEqual(diffGames(a, b), { changed: ["scripts/player.gd"], added: ["kit/new.gd"], removed: ["levels/level_01.txt"] });
  assert.equal(isRuntimePath("addons/gut/gut.gd"), false);
  assert.equal(isRuntimePath("build/web/index.pck"), false);
  assert.equal(isRuntimePath("kit/world.gd"), true);
  // Only the root's build/tests/tools are skipped: a nested folder of that name is game content.
  assert.equal(isRuntimePath("levels/build/l1.txt"), true);
  assert.equal(isRuntimePath("kit/tests/data.tres"), true);
  const c = game({ "levels/build/l1.txt": "..\n" });
  const d = game({ "levels/build/l1.txt": "##\n" });
  assert.deepEqual(diffGames(c, d).changed, ["levels/build/l1.txt"]);
});

test("live: a plain script, a scene, a texture's import file (as the texture)", () => {
  const { c } = pair({ "scripts/player.gd": "extends CharacterBody2D\nconst SPEED := 400.0\n", "kit/world.tscn": "[gd_scene format=3]\n", "assets/hero.png.import": "[remap]\nimporter=\"texture\"\n# new\n" });
  assert.equal(c.path, "live");
  assert.deepEqual(c.reasons, []);
  assert.deepEqual(c.files, ["res://assets/hero.png", "res://kit/world.tscn", "res://scripts/player.gd"]);
  assert.deepEqual(c.undoFiles, c.files);
});

test("live: an added script is in the patch but not in the undo pack", () => {
  const { c } = pair({ "kit/new.gd": "extends Node\n" });
  assert.equal(c.path, "live");
  assert.deepEqual(c.files, ["res://kit/new.gd"]);
  assert.deepEqual(c.undoFiles, []);
});

test("restart: project.godot, export presets, an autoload, what it preloads (relative too), a class_name", () => {
  assert.match(pair({ "project.godot": PROJECT + '\n[input]\njump={}\n' }).c.reasons.join(), /project settings/);
  assert.match(pair({ "export_presets.cfg": "[preset.0]\n" }, { "export_presets.cfg": "" }).c.reasons.join(), /export settings/);
  assert.deepEqual(pair({ "scripts/game_manager.gd": "extends Node\n" }).c.reasons, ["autoload GameManager (scripts/game_manager.gd)"]);
  assert.deepEqual(pair({ "scripts/save_format.gd": "extends RefCounted\nconst V := 2\n" }).c.reasons, ["autoload GameManager (scripts/save_format.gd)"]);
  assert.deepEqual(pair({ "addons/bp_net/net_util.gd": "extends RefCounted\n# x\n" }).c.reasons, ["autoload Net (addons/bp_net/net_util.gd)"]);
  const cls = pair({ "kit/world.gd": "class_name KitWorld\nextends Node2D\n" }).c;
  assert.equal(cls.path, "restart");
  assert.deepEqual(cls.reasons, ["class_name in kit/world.gd"]);
});

test("not an autoload's: files it only loads at run time (load, change_scene_to_file) stay live", () => {
  const closure = autoloadClosure(game({}));
  assert.equal(closure.get("res://scripts/save_format.gd"), "GameManager");
  assert.equal(closure.has("res://scenes/GameOver.tscn"), false);
  assert.equal(closure.has("res://levels/level_01.txt"), false);
  assert.equal(pair({ "scenes/GameOver.tscn": "[gd_scene format=3]\n[node name=\"X\" type=\"Node\"]\n" }).c.path, "live");
  assert.equal(pair({ "levels/level_01.txt": "..##\n" }).c.path, "live");
});

test("none: only tests, docs, .buildparty, or only removed files", () => {
  assert.equal(pair({ "tests/test_x.gd": "extends GutTest\n# more\n", "KIT.md": "# kit 2\n", ".buildparty/GameSoul.md": "soul 2\n" }).c.path, "none");
  const a = game({});
  const b = game({});
  rmSync(join(b, "levels/level_01.txt"));
  const d = diffGames(a, b);
  assert.deepEqual(d.removed, ["levels/level_01.txt"]);
  assert.equal(classify(d, a, b).path, "none");
});

test("T-26: a uid file Godot wrote into the imported live copy only is not a change (no restart for an autoload)", () => {
  const live = game({ "addons/bp_reload/reload.gd.uid": "uid://bq1\n" });
  const merged = game({ "scripts/player.gd": "extends CharacterBody2D\nconst SPEED := 400.0\n" });
  const d = diffGames(live, merged);
  assert.deepEqual(d, { changed: ["scripts/player.gd"], added: [], removed: [] });
  assert.equal(classify(d, live, merged).path, "live");
  // A uid file whose script is gone, or changed, still counts.
  const gone = game({ "scripts/old.gd": "extends Node\n", "scripts/old.gd.uid": "uid://x\n" });
  assert.deepEqual(diffGames(gone, game({})).removed, ["scripts/old.gd", "scripts/old.gd.uid"]);
});

test("resourceOf maps companions (.import, .uid) to their resource", () => {
  const g = game({ "kit/world.gd.uid": "uid://abc\n" });
  assert.equal(resourceOf("assets/hero.png.import", g), "assets/hero.png");
  assert.equal(resourceOf("kit/world.gd.uid", g), "kit/world.gd");
  assert.equal(resourceOf("assets/orphan.png.import", g), "assets/orphan.png.import");
});

test("patch preset: resources filter, the file list, binary-token scripts, options section", () => {
  const p = patchPreset(3, ["res://scripts/player.gd", 'res://a "b".tscn']);
  assert.match(p, /^\[preset\.3\]$/m);
  assert.match(p, new RegExp(`^name="${PATCH_PRESET}"$`, "m"));
  assert.match(p, /^export_filter="resources"$/m);
  assert.match(p, /^export_files=PackedStringArray\("res:\/\/scripts\/player\.gd", "res:\/\/a \\"b\\"\.tscn"\)$/m);
  assert.match(p, /^script_export_mode=1$/m);
  assert.match(p, /^\[preset\.3\.options\]$/m);
});

test("control: one request at a time, numbered, answered through result files", async () => {
  const dir = join(root, "ctl");
  const c = new Control(dir);
  const fake = setInterval(() => {
    try {
      const req = JSON.parse(readFileSync(join(dir, "request.json"), "utf8"));
      writeJsonAtomic(join(dir, `result-${req.seq}.json`), { seq: req.seq, ok: req.action === "patch", error: req.action === "patch" ? undefined : "nope" });
    } catch {
      /* not yet */
    }
  }, 20);
  try {
    assert.deepEqual(await c.request({ action: "patch" }, 2000), { seq: 1, ok: true });
    const r = await c.request({ action: "other" }, 2000);
    assert.equal(r.seq, 2);
    assert.equal(r.error, "nope");
    // A new Control on the same folder (a new owner) goes on counting.
    assert.equal((await new Control(dir).request({ action: "patch" }, 2000)).seq, 3);
  } finally {
    clearInterval(fake);
  }
  await assert.rejects(new Control(join(root, "silent")).request({ action: "patch" }, 200), /did not answer "patch" within 0 s/);
});

test("T-20b: an autoload that uses a class by its class_name takes the restart path when that class changes", () => {
  const base = {
    "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 3\n",
    "scripts/bonus.gd": "class_name Bonus\nextends RefCounted\nstatic func value() -> int:\n\treturn Stats.MAX\n",
    "scripts/game_manager.gd": "extends Node\nvar s: Stats\nfunc best() -> int:\n\treturn Bonus.value()\n",
    "scripts/player.gd": "extends CharacterBody2D\n# Stats is mentioned only here\nvar label := \"Stats\"\n",
    "kit/world.gd": "extends Node2D\nvar hud: Hud\n",
    "kit/hud.gd": "class_name Hud\nextends Control\n",
  };
  const closure = autoloadClosure(game(base));
  assert.equal(closure.get("res://scripts/stats.gd"), "GameManager", "named by type");
  assert.equal(closure.get("res://scripts/bonus.gd"), "GameManager", "named in code");
  assert.equal(closure.has("res://kit/hud.gd"), false, "only a non-autoload uses Hud");
  const direct = pair({ "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 5\n" }, base).c;
  assert.equal(direct.path, "restart");
  assert.deepEqual(direct.reasons, ["autoload GameManager (scripts/stats.gd)"]);
  // Through another class (GameManager -> Bonus -> Stats) too.
  assert.equal(pair({ "scripts/bonus.gd": base["scripts/bonus.gd"].replace("Stats.MAX", "Stats.MAX + 1") }, base).c.path, "restart");
  // A class only scenes or plain scripts use stays live; so does a word in a comment or string.
  assert.equal(pair({ "kit/hud.gd": "class_name Hud\nextends Control\nconst X := 1\n" }, base).c.path, "live");
  const own = { ...base, "scripts/game_manager.gd": "extends Node\n# Stats\nvar n := \"Stats\"\n" };
  assert.equal(pair({ "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 5\n" }, own).c.path, "live");
});

test("T-20b: a class named only inside a triple-quoted string is not a use", () => {
  const base = {
    "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 3\n",
    "scripts/game_manager.gd": 'extends Node\nconst HELP := """\nStats are shown\nin the menu\n"""\n',
  };
  assert.equal(autoloadClosure(game(base)).has("res://scripts/stats.gd"), false);
});

test("T-20b: a triple quote inside a comment does not hide a later class use", () => {
  const base = {
    "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 3\n",
    "scripts/game_manager.gd": 'extends Node\n# docs use """ blocks\nvar s := Stats.new()\nconst H := """x"""\n',
  };
  assert.equal(autoloadClosure(game(base)).has("res://scripts/stats.gd"), true);
});

test("T-20b: an escaped quote inside a triple-quoted string does not close it", () => {
  const base = {
    "scripts/stats.gd": "class_name Stats\nextends RefCounted\nconst MAX := 3\n",
    "scripts/game_manager.gd": 'extends Node\nconst A := """a\\"""b"""\nvar s := Stats.new()\nconst B := """c"""\n',
  };
  assert.equal(autoloadClosure(game(base)).has("res://scripts/stats.gd"), true);
});
