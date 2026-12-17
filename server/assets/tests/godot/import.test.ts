// Real Godot: generated assets import with their .import config and load as
// textures in a copy of games/smoke. Runs when Godot is available (GODOT set)
// or may be installed (CI=true or BP_GODOT_TESTS=1), like the harness's tests.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { importedPath } from "../../src/godot.ts";
import { AssetRouter } from "../../src/router.ts";
import { BIBLE, REPO, smokeCopy } from "../helpers.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const skip = !process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)";

function godot(): string {
  if (process.env.GODOT) return process.env.GODOT;
  const r = spawnSync(join(REPO, "scripts/ci/install-godot.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  return r.stdout.trim().split("\n").pop()!;
}

test("placeholder sprite, tile, ui and icon import into Godot and load as Texture2D", { skip, timeout: 10 * 60_000 }, async () => {
  const bin = godot();
  const game = smokeCopy();
  const router = new AssetRouter({ gameDir: game, providers: [], log: () => {}, only: "" });
  const made = [];
  for (const kind of ["sprite", "tile", "ui", "icon"] as const) made.push(await router.generate({ kind, prompt: `test ${kind}`, styleBible: BIBLE }));
  const frame = await router.generate({ kind: "style-frame", prompt: "cave", styleBible: BIBLE });

  const imp = spawnSync(bin, ["--headless", "--path", game, "--import"], { encoding: "utf8", timeout: 5 * 60_000 });
  assert.equal(imp.status, 0, `godot --import failed:\n${imp.stdout}\n${imp.stderr}`);
  for (const a of made) {
    const ctex = join(game, importedPath(a.resPath!).replace("res://", ""));
    assert.ok(existsSync(ctex), `${a.file} imported to ${ctex}`);
  }
  assert.ok(!existsSync(join(game, importedPath(`res://${frame.file}`).replace("res://", ""))), "style frames are not imported");

  const script = join(game, "load_assets.gd");
  writeFileSync(
    script,
    `extends SceneTree
func _init() -> void:
\tvar paths := ${JSON.stringify(made.map((a) => a.resPath))}
\tfor p in paths:
\t\tvar t = load(p)
\t\tif t == null or not (t is Texture2D):
\t\t\tprinterr("BAD ", p)
\t\t\tquit(1)
\t\t\treturn
\t\tprint("OK ", p, " ", t.get_width(), "x", t.get_height())
\tquit(0)
`,
  );
  const run = spawnSync(bin, ["--headless", "--path", game, "--script", "res://load_assets.gd"], { encoding: "utf8", timeout: 5 * 60_000 });
  const out = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, out);
  for (const a of made) assert.match(out, new RegExp(`OK ${a.resPath!.replace(/[.]/g, "\\.")} ${a.width}x${a.height}`));
  // Godot keeps our import settings (and adds its uid).
  assert.match(readFileSync(`${made[0].path}.import`, "utf8"), /mipmaps\/generate=false/);
});
