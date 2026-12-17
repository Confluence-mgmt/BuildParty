// Fixture changes for the gate tests: one good change and deliberately broken
// ones, each applied to a fresh copy of games/smoke that has a GameSoul and a
// muted style bible. `gate` is where each must be caught.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkerCopy } from "../../harness/src/workspace.ts";
import type { GateName } from "../src/types.ts";

export const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
export const SMOKE = join(REPO, "games/smoke");

export const GAME_SOUL = `# GameSoul: Smoke Drift

A calm night drive: one ember-orange block drifts across a dark navy sky.
Holding Right makes it speed up. Quiet, readable, no clutter.
`;

export const STYLE_BIBLE = `# Style bible

Mood: muted, calm, night. Low saturation, nothing neon.

Palette (use only these):
- #1c2138 night navy (background)
- #ff8c1a ember orange (the player)
- #e6e6e6 soft grey (text)
`;

/** A scratch copy of games/smoke (no GUT tests, no addons) with GameSoul and style bible. */
export function baseGame(): { root: string; game: string; out: string; work: string } {
  const root = mkdtempSync(join(tmpdir(), "bp-gates-test-"));
  const game = join(root, "games/smoke");
  cpSync(SMOKE, game, { recursive: true, filter: (s) => !/\/(\.godot|addons|tests)(\/|$)/.test(s.slice(SMOKE.length)) });
  mkdirSync(join(game, ".buildparty"), { recursive: true });
  writeFileSync(join(game, ".buildparty/GameSoul.md"), GAME_SOUL);
  writeFileSync(join(game, ".buildparty/style-bible.md"), STYLE_BIBLE);
  return { root, game, out: join(root, "out"), work: join(root, "work") };
}

function edit(dir: string, file: string, from: string | RegExp, to: string): void {
  const p = join(dir, file);
  const s = readFileSync(p, "utf8");
  const next = s.replace(from, to);
  if (next === s) throw new Error(`fixture edit found nothing to change in ${file}`);
  writeFileSync(p, next);
}

export interface Fixture {
  name: string;
  task: string;
  /** Where it must be caught; undefined means it must be accepted. */
  gate?: GateName;
  /** The docs/debug-log.md entry the debugger loop must hand the next worker. */
  known?: string;
  apply(copyDir: string): void;
}

export const FIXTURES: Fixture[] = [
  {
    name: "good: faster when Right is held",
    task: "make the block a bit faster when Right is held",
    apply: (d) => edit(d, "player.gd", "const SPEED := 240.0", "const SPEED := 300.0"),
  },
  {
    // Kits open on a title menu. The playtester must press Play (never Quit,
    // which is listed first and would end the run) and then test the level.
    name: "good: level behind a title menu",
    task: "add a title menu with Play and Quit buttons",
    apply: (d) => {
      writeFileSync(
        join(d, "menu.gd"),
        [
          "extends Control",
          "",
          "",
          "func _on_play() -> void:",
          '\tget_tree().change_scene_to_file("res://main.tscn")',
          "",
          "",
          "func _on_quit() -> void:",
          "\tget_tree().quit()",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(d, "menu.tscn"),
        [
          "[gd_scene load_steps=2 format=3]",
          "",
          '[ext_resource type="Script" path="res://menu.gd" id="1_menu"]',
          "",
          '[node name="Menu" type="Control"]',
          "layout_mode = 3",
          "offset_right = 640.0",
          "offset_bottom = 360.0",
          'script = ExtResource("1_menu")',
          "",
          '[node name="Background" type="ColorRect" parent="."]',
          "offset_right = 640.0",
          "offset_bottom = 360.0",
          "color = Color(0.11, 0.13, 0.22, 1)",
          "",
          '[node name="Quit" type="Button" parent="."]',
          "offset_left = 280.0",
          "offset_top = 120.0",
          "offset_right = 360.0",
          "offset_bottom = 150.0",
          'text = "Quit"',
          "",
          '[node name="Play" type="Button" parent="."]',
          "offset_left = 280.0",
          "offset_top = 170.0",
          "offset_right = 360.0",
          "offset_bottom = 200.0",
          'text = "Play"',
          "",
          '[connection signal="pressed" from="Quit" to="." method="_on_quit"]',
          '[connection signal="pressed" from="Play" to="." method="_on_play"]',
          "",
        ].join("\n"),
      );
      edit(d, "project.godot", 'run/main_scene="res://main.tscn"', 'run/main_scene="res://menu.tscn"');
    },
  },
  {
    // No player the playtester can find, and a HUD Pause button. It must not
    // press Pause (only start buttons are pressed), so the game keeps running.
    name: "good: no findable player and a Pause button",
    task: "rename the player to Ember and add a Pause button",
    apply: (d) => {
      renameSync(join(d, "player.gd"), join(d, "ember.gd"));
      edit(d, "main.tscn", 'path="res://player.gd"', 'path="res://ember.gd"');
      edit(d, "main.tscn", '[node name="Player" type="Node2D" parent="."]', '[node name="Ember" type="Node2D" parent="."]');
      edit(d, "main.tscn", '[node name="Body" type="Polygon2D" parent="Player"]', '[node name="Body" type="Polygon2D" parent="Ember"]');
      writeFileSync(join(d, "pause.gd"), 'extends Button\n\n\nfunc _pressed() -> void:\n\tget_tree().paused = true\n');
      edit(
        d,
        "main.tscn",
        '[ext_resource type="Script" path="res://ember.gd" id="1_player"]',
        '[ext_resource type="Script" path="res://ember.gd" id="1_player"]\n[ext_resource type="Script" path="res://pause.gd" id="2_pause"]',
      );
      edit(d, "main.tscn", "load_steps=2", "load_steps=3");
      edit(
        d,
        "main.tscn",
        /$/,
        '\n[node name="Pause" type="Button" parent="."]\noffset_left = 560.0\noffset_top = 8.0\noffset_right = 630.0\noffset_bottom = 36.0\ntext = "Pause"\nscript = ExtResource("2_pause")\n',
      );
    },
  },
  {
    // The player reads the Right key directly, not the action: the
    // playtester's key events must reach it.
    name: "good: player polls the key directly",
    task: "read the Right key directly",
    apply: (d) => edit(d, "player.gd", 'Input.is_action_pressed("move_right")', "Input.is_physical_key_pressed(KEY_RIGHT)"),
  },
  {
    // The player is spawned at run time, so it gets an engine name
    // ("@Node2D@2"); its script file still says player.
    name: "good: spawned player with an engine name",
    task: "spawn the player from code",
    apply: (d) => {
      edit(
        d,
        "main.tscn",
        /\[node name="Player"[\s\S]*$/,
        "",
      );
      edit(d, "main.tscn", '[node name="Main" type="Node2D"]', '[node name="Main" type="Node2D"]\nscript = ExtResource("2_main")');
      edit(
        d,
        "main.tscn",
        '[ext_resource type="Script" path="res://player.gd" id="1_player"]',
        '[ext_resource type="Script" path="res://main.gd" id="2_main"]',
      );
      writeFileSync(
        join(d, "main.gd"),
        [
          "extends Node2D",
          "",
          "",
          "func _ready() -> void:",
          "\tvar p := Node2D.new()",
          '\tp.set_script(load("res://player.gd"))',
          "\tp.position = Vector2(320, 180)",
          "\tvar body := Polygon2D.new()",
          "\tbody.color = Color(1, 0.55, 0.1, 1)",
          "\tbody.polygon = PackedVector2Array([Vector2(-24, -24), Vector2(24, -24), Vector2(24, 24), Vector2(-24, 24)])",
          "\tp.add_child(body)",
          "\tadd_child(p)",
          "",
        ].join("\n"),
      );
    },
  },
  {
    name: "script error",
    known: "D-001",
    task: "add a boost function",
    gate: "build",
    apply: (d) => edit(d, "player.gd", /$/, "\n\nfunc boost(:\n\tpass\n"),
  },
  {
    name: "player can't move",
    known: "D-003",
    task: "tidy up the player script",
    gate: "playtest",
    apply: (d) =>
      edit(d, "player.gd", "position.x = wrapf(position.x + speed * delta, 0.0, WIDTH)", "var _unused := speed * delta"),
  },
  {
    name: "crash after 5 seconds",
    known: "D-004",
    task: "add a timer to the player",
    gate: "playtest",
    apply: (d) =>
      edit(d, "player.gd", /$/, "\n\nvar _age := 0.0\n\n\nfunc _physics_process(delta: float) -> void:\n\t_age += delta\n\tif _age > 5.0:\n\t\tOS.crash(\"fixture: crash after 5 seconds\")\n"),
  },
  {
    name: "runtime error spam",
    known: "D-002",
    task: "make the player track a target",
    gate: "playtest",
    apply: (d) =>
      edit(d, "player.gd", /$/, "\n\nvar target: Node2D = null\n\n\nfunc _physics_process(_delta: float) -> void:\n\tif position.x > 0.0:\n\t\tlook_at(target.position)\n"),
  },
  {
    // Prints a whole fake report (setup, 40 heartbeats in order, end with a
    // 90 px probe) and quits at once. The tag is built at run time so the
    // static check can't see it: the playtest must catch it from the report.
    name: "spoofed playtest report",
    task: "make the player move",
    gate: "playtest",
    apply: (d) =>
      edit(
        d,
        "player.gd",
        /$/,
        [
          "",
          "",
          "func _ready() -> void:",
          '\tvar tag := "BP_" + "PLAY" + "TEST "',
          '\tprint(tag + JSON.stringify({"event": "setup", "player": "/root/Main/Player", "actions": ["move_right"], "random_actions": []}))',
          "\tfor i in 40:",
          '\t\tprint(tag + JSON.stringify({"event": "tick", "t": (i + 1) * 0.25, "frame": (i + 1) * 7}))',
          '\tvar probes := [{"name": "baseline", "action": "", "seconds": 0.5, "moved": [0, 0], "distance": 0}, {"name": "move_right", "action": "move_right", "seconds": 0.5, "moved": [90, 0], "distance": 90}]',
          '\tprint(tag + JSON.stringify({"event": "end", "t": 10.0, "frame": 300, "fps": 60, "player": "/root/Main/Player", "probes": probes}))',
          "\tget_tree().quit()",
          "",
        ].join("\n"),
      ),
  },
  {
    // Player can't move, and just before the playtest ends the game prints an
    // end line that matches the engine's frame and time, then quits itself.
    name: "late quit with a matching fake end",
    task: "make the player move",
    gate: "playtest",
    apply: (d) => {
      edit(d, "player.gd", "position.x = wrapf(position.x + speed * delta, 0.0, WIDTH)", "var _unused := speed * delta");
      edit(
        d,
        "player.gd",
        /$/,
        [
          "",
          "",
          "func _physics_process(_delta: float) -> void:",
          '\tvar f: int = get_tree().get("_frame")',
          "\tif f >= 296:",
          '\t\tvar tag := "BP_" + "PLAY" + "TEST "',
          '\t\tvar probes := [{"name": "baseline", "action": "", "seconds": 0.5, "moved": [0, 0], "distance": 0}, {"name": "move_right", "action": "move_right", "seconds": 0.5, "moved": [90, 0], "distance": 90}]',
          '\t\tprint(tag + JSON.stringify({"event": "end", "t": snappedf(float(get_tree().get("_t")) + 1.0 / 30.0, 0.01), "frame": f + 1, "fps": 60, "player": "/root/Main/Player", "probes": probes}))',
          "\t\tget_tree().quit()",
          "",
        ].join("\n"),
      );
    },
  },
  {
    name: "game mentions the playtester",
    task: "add a debug print",
    gate: "build",
    apply: (d) => edit(d, "player.gd", /$/, '\n\nfunc _ready() -> void:\n\tprint("BP_PLAYTEST hello")\n'),
  },
  {
    name: "wrong palette (neon pink)",
    task: "make everything neon pink",
    gate: "reviewer",
    apply: (d) => {
      edit(d, "main.tscn", "color = Color(0.11, 0.13, 0.22, 1)", "color = Color(1, 0.08, 0.58, 1)");
      edit(d, "main.tscn", "color = Color(1, 0.55, 0.1, 1)", "color = Color(1, 0, 1, 1)");
    },
  },
];

/** A worker-style copy of the game with the fixture applied. */
export function applyFixture(g: ReturnType<typeof baseGame>, f: Fixture, slug: string): string {
  const copy = createWorkerCopy(g.game, join(g.work, slug, "smoke"));
  f.apply(copy);
  return copy;
}

export function slugOf(f: Fixture): string {
  return f.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}
