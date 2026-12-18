// T-54d regression with real Godot: the open-world kit builds its terrain
// first and only then spawns the hero into its "Players" container. The
// playtester used to set up at frame 2, find the empty container by name and
// probe it, so every open-world task failed "player can't move". Now it waits
// for a sure player (the "player" group, or a body by name) and never probes a
// container. Model calls: none.
// Runs when Godot is available (GODOT set) or may be installed (CI=true or
// BP_GODOT_TESTS=1), and a display or Xvfb exists. Otherwise skips.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { GodotChecks } from "../../../harness/src/checks.ts";
import { GodotPlaytester, parseEvents } from "../../src/playtest.ts";
import { REPO } from "../fixtures.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const display = !!process.env.DISPLAY || spawnSync("which", ["Xvfb"]).status === 0;
const skip = (!process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)") || (!display && "no display or Xvfb");

const KIT = join(REPO, "games/_kits/open-world");
const work = mkdtempSync(join(tmpdir(), "bp-late-player-"));
let checks: GodotChecks;

/** A copy of the open-world kit whose world waits `delay` game seconds before it builds, so the hero spawns late. */
function kitWithDelay(name: string, delay: number): string {
  const game = join(work, name);
  cpSync(KIT, game, { recursive: true, filter: (s) => !/\/(\.godot|tests)(\/|$)/.test(s.slice(KIT.length)) });
  const world = join(game, "kit/world.gd");
  const src = readFileSync(world, "utf8");
  const at = "\tawait generator.regenerate()\n";
  if (!src.includes(at)) throw new Error("open-world kit: world.gd no longer awaits generator.regenerate()");
  writeFileSync(world, src.replace(at, `\tawait get_tree().create_timer(${delay}).timeout\n${at}`));
  return game;
}

async function play(name: string, delay: number, game = kitWithDelay(name, delay)) {
  const build = await checks.run(game, join(work, `${name}-build`));
  assert.equal(build.ok, true, `kit copy builds: ${JSON.stringify(build).slice(0, 400)}`);
  const report = await new GodotPlaytester(checks, { seconds: 10 }).run(game, join(work, `${name}-out`));
  const events = parseEvents(readFileSync(report.logPath, "utf8"));
  return { report, setup: events.find((e) => e.event === "setup") };
}

before(() => {
  if (skip) return;
  checks = new GodotChecks({ mode: "import", timeoutMs: 5 * 60_000, allowUnisolated: true });
  checks.prepare(kitWithDelay("prep", 0), { templates: false });
});

test("open-world hero that spawns 1.5 s late is found and moves (not the Players container)", { skip, timeout: 10 * 60_000 }, async () => {
  const { report, setup } = await play("late", 1.5);
  assert.match(String(setup?.player), /\/Players\/1$/, `probed the hero: ${JSON.stringify(setup)}`);
  assert.equal(setup?.player_kind, "CharacterBody3D");
  assert.ok(Number(setup?.t) >= 1.5, `set up after the spawn, at ${setup?.t} s`);
  assert.equal(report.ok, true, `${report.reason}\n${report.logTail}`);
  assert.match(report.reason, /the player responds to input/);
  assert.ok(report.probes.filter((p) => p.action).some((p) => p.distance > 0.5), "a move probe measured real motion");
});

test("a hero that never spawns in time: the empty Players container is never probed, movement is skipped", { skip, timeout: 10 * 60_000 }, async () => {
  const { report, setup } = await play("never", 30);
  assert.ok(!String(setup?.player).endsWith("/Players"), `the container is not the player: ${JSON.stringify(setup)}`);
  assert.equal(setup?.player, "", "no player found");
  assert.ok(Number(setup?.t) >= 4, `waited for a player up to PLAYER_WAIT, set up at ${setup?.t} s`);
  assert.equal(report.ok, true, `no player is skipped, not failed: ${report.reason}`);
});

/** A body named Player whose own children are named like players too (PlayerSprite, PlayerInput with player_input.gd). */
function bodyWithPlayerChildren(): string {
  const game = join(work, "body");
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="body"\nrun/main_scene="res://main.tscn"\n');
  writeFileSync(join(game, "player.gd"), 'extends CharacterBody2D\n\n\nfunc _physics_process(_delta: float) -> void:\n\tvelocity = Vector2(Input.get_axis("ui_left", "ui_right"), Input.get_axis("ui_up", "ui_down")) * 200.0\n\tmove_and_slide()\n');
  writeFileSync(join(game, "player_input.gd"), "extends Node\n");
  writeFileSync(join(game, "main.tscn"), [
    '[gd_scene load_steps=3 format=3]',
    '',
    '[ext_resource type="Script" path="res://player.gd" id="1_player"]',
    '[ext_resource type="Script" path="res://player_input.gd" id="2_input"]',
    '',
    '[node name="Main" type="Node2D"]',
    '',
    '[node name="Player" type="CharacterBody2D" parent="."]',
    'position = Vector2(320, 240)',
    'script = ExtResource("1_player")',
    '',
    '[node name="PlayerSprite" type="Polygon2D" parent="Player"]',
    'color = Color(0.9, 0.5, 0.2, 1)',
    'polygon = PackedVector2Array(-16, -16, 16, -16, 16, 16, -16, 16)',
    '',
    '[node name="PlayerInput" type="Node" parent="Player"]',
    'script = ExtResource("2_input")',
    '',
  ].join("\n"));
  return game;
}

test("a Player body with PlayerSprite and PlayerInput children is the player, set up at frame 2 as before", { skip, timeout: 10 * 60_000 }, async () => {
  const { report, setup } = await play("body", 0, bodyWithPlayerChildren());
  assert.equal(setup?.player, "/root/Main/Player", `the body, not a child: ${JSON.stringify(setup)}`);
  assert.equal(setup?.player_kind, "CharacterBody2D");
  assert.ok(Number(setup?.t) < 0.2, `no wait: set up at ${setup?.t} s`);
  assert.equal(report.ok, true, `${report.reason}\n${report.logTail}`);
  assert.match(report.reason, /the player responds to input/);
});
