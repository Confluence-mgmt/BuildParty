// Real Godot: library assets imported by assets.import (a GLB, a glTF with a
// .bin, a PNG sprite sheet with its SpriteFrames, an OGG and a WAV) pass
// `godot --import` in a copy of games/smoke and load as the right types.
// T-26c's sandbox.runGodot has not merged, so this uses the same launcher as
// tests/godot/import.test.ts (GODOT set, or the pinned Godot installed on CI).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Catalog } from "../../../catalog/catalog.ts";
import { fixtureCatalog } from "../../../catalog/tests/helpers.ts";
import { REPO, smokeCopy } from "../../../tests/helpers.ts";
import { importAsset } from "../../import.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const skip = !process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)";

function godot(): string {
  if (process.env.GODOT) return process.env.GODOT;
  const r = spawnSync(join(REPO, "scripts/ci/install-godot.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  return r.stdout.trim().split("\n").pop()!;
}

test("imported GLB, glTF, PNG sheet, OGG and WAV pass godot --import and load", { skip, timeout: 10 * 60_000 }, async () => {
  const bin = godot();
  const { store } = await fixtureCatalog();
  const catalog = await Catalog.open(store);
  const game = smokeCopy();
  const ids = ["kenney/mini-dungeon/barrel", "quaternius/monsters-mini/slime", "kenney/pixel-platformer-mini/coin-sheet", "kenney/pixel-platformer-mini/coin-pickup", "kenney/pixel-platformer-mini/jump-short"];
  const got = [];
  for (const id of ids) got.push(await importAsset({ catalog, gameDir: game, id }));

  const imp = spawnSync(bin, ["--headless", "--path", game, "--import"], { encoding: "utf8", timeout: 5 * 60_000 });
  assert.equal(imp.status, 0, `godot --import failed:\n${imp.stdout}\n${imp.stderr}`);
  assert.doesNotMatch(`${imp.stdout}${imp.stderr}`, /ERROR:.*assets\/library/, "no import errors for library files");

  const [barrel, slime, sheet, ogg, wav] = got;
  writeFileSync(
    join(game, "load_library.gd"),
    `extends SceneTree
func check(ok: bool, what: String) -> void:
\tif ok:
\t\tprint("OK ", what)
\telse:
\t\tprinterr("BAD ", what)
func meshes(n: Node) -> int:
\tvar c := 1 if n is MeshInstance3D else 0
\tfor k in n.get_children():
\t\tc += meshes(k)
\treturn c
func _init() -> void:
\tfor p in ["${barrel.resPath}", "${slime.resPath}"]:
\t\tvar s = load(p)
\t\tcheck(s is PackedScene and meshes(s.instantiate()) >= 1, "scene " + p)
\tvar f = load("${sheet.spriteFrames}")
\tcheck(f is SpriteFrames and f.get_frame_count("default") == 4 and f.get_frame_texture("default", 3).get_width() == 16, "frames")
\tcheck(load("${sheet.resPath}") is Texture2D, "sheet texture")
\tcheck(load("${ogg.resPath}") is AudioStreamOggVorbis, "ogg")
\tcheck(load("${wav.resPath}") is AudioStreamWAV, "wav")
\tquit(0)
`,
  );
  const run = spawnSync(bin, ["--headless", "--path", game, "--script", "res://load_library.gd"], { encoding: "utf8", timeout: 5 * 60_000 });
  const out = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, out);
  assert.doesNotMatch(out, /BAD /, out);
  for (const w of ["scene res://assets/library/kenney", "scene res://assets/library/quaternius", "frames", "sheet texture", "ogg", "wav"]) assert.match(out, new RegExp(`OK ${w}`), out);
  // Godot keeps our settings (it adds its uid) rather than replacing the file.
  assert.match(readFileSync(join(game, `${sheet.file}.import`), "utf8"), /mipmaps\/generate=false/);
});
