/**
 * T-26f acceptance with real Godot (GODOT=<binary>):
 *
 * - a CC0 library .glb (T-52 catalog fixture with its sidecar) passes the
 *   party-game check, is imported in the sandbox (kind "import"), passes the
 *   check again with the .import Godot wrote, and a world (kind "server")
 *   loads it and instantiates its mesh;
 * - an importer that crashes or hangs on a model that passed the pre-check
 *   is stopped inside the sandbox, the model is refused, and a running world
 *   is not touched.
 *
 * The crash and the hang come from a stand-in importer (a shell script run
 * through the same launcher): no real GLB is known to crash Godot 4.6's
 * importer, and the point is what the launcher and the check do when one does.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sidecarJson } from "../../../assets/catalog/sidecar.ts";
import { checkPartyProject, godotEnv } from "../../src/godot-env.ts";
import { runGodot, sandboxMode, type GodotProcess } from "../../src/run.ts";
import { importCheckModels, resetImportCache, worldModelLimits } from "../../src/world-models.ts";

const GODOT = process.env.GODOT;
const skip = !GODOT ? "GODOT not set" : false;
const BARREL = fileURLToPath(new URL("../../../assets/catalog/fixtures/packs/kenney/mini-dungeon/Models/GLB format/barrel.glb", import.meta.url));
const MODEL = "assets/library/kenney/mini-dungeon/barrel.glb";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const temp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};
const put = (d: string, f: string, body: string | Buffer) => {
  mkdirSync(dirname(join(d, f)), { recursive: true });
  writeFileSync(join(d, f), body);
};

/** A party game whose main scene instantiates the library barrel and prints what it got. */
function barrelGame(): string {
  const d = temp("bp-t26f-world-");
  put(d, "project.godot", 'config_version=5\n\n[application]\n\nconfig/name="barrel world"\nrun/main_scene="res://main.tscn"\n');
  put(d, "main.tscn", '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node3D"]\nscript = ExtResource("1")\n');
  put(
    d,
    "main.gd",
    [
      "extends Node3D",
      "",
      "func _ready() -> void:",
      `\tvar scene: PackedScene = load("res://${MODEL}")`,
      "\tvar inst := scene.instantiate()",
      "\tadd_child(inst)",
      '\tvar meshes := inst.find_children("*", "MeshInstance3D", true, false)',
      "\tvar size := Vector3.ZERO",
      "\tfor m in meshes:",
      "\t\tsize = (m as MeshInstance3D).mesh.get_aabb().size",
      '\tprint("BP_MODEL_SEEN meshes=%d size=%s" % [meshes.size(), size])',
      "\tget_tree().quit()",
      "",
    ].join("\n"),
  );
  put(d, MODEL, readFileSync(BARREL));
  const sha = createHash("sha256").update(readFileSync(BARREL)).digest("hex");
  put(d, `${MODEL}.licence.json`, sidecarJson({ version: 1, file: MODEL, sha256: sha, class: "A", spdx: "CC0-1.0", id: "kenney/mini-dungeon/barrel", source: "kenney", sourceUrl: "https://kenney.nl/assets/mini-dungeon", author: "Kenney", credit: "Mini Dungeon by Kenney (CC0)" }));
  return d;
}

function run(kind: "import" | "server", cmd: string, args: string[]): Promise<{ out: string; p: GodotProcess }> {
  const genv = godotEnv({}, { templates: false });
  const p = runGodot(kind, cmd, args, { env: genv.env, limits: { timeoutMs: 120_000 } });
  let out = "";
  p.stdout.on("data", (b) => (out += b));
  p.stderr.on("data", (b) => (out += b));
  return new Promise((res) => p.once("close", () => (genv.dispose(), res({ out, p }))));
}

test("a CC0 library .glb is imported in the sandbox and a world loads it", { skip, timeout: 240_000 }, async () => {
  resetImportCache();
  const d = barrelGame();
  assert.deepEqual(checkPartyProject(d), { ok: true });
  const ic = await importCheckModels(GODOT, d);
  assert.deepEqual(ic.issues, []);
  assert.deepEqual(ic.checked, [MODEL]);
  assert.deepEqual((await importCheckModels(GODOT, d)).checked, [], "same bytes: not imported again");
  // The world's own import (what LiveReload's prepare runs), then the check again over what Godot wrote.
  const imp = await run("import", GODOT!, ["--headless", "--path", d, "--import"]);
  assert.equal(imp.p.exitCode, 0, imp.out.slice(-2000));
  assert.match(readFileSync(join(d, `${MODEL}.import`), "utf8"), /importer="scene"/);
  assert.deepEqual(checkPartyProject(d), { ok: true }, "Godot's own .import for the model passes");
  const world = await run("server", GODOT!, ["--headless", "--path", d]);
  assert.match(world.out, /BP_MODEL_SEEN meshes=1 size=\(1(\.0)?, 1(\.0)?, 1(\.0)?\)/, world.out.slice(-2000));
});

/** A stand-in importer: `crash` dies on a signal (exit 139 from its shell), `hang` never finishes. */
function fakeImporter(kind: "crash" | "hang"): string {
  const d = temp("bp-t26f-fake-");
  const f = join(d, `godot-${kind}`);
  writeFileSync(f, kind === "crash" ? "#!/bin/sh\nsh -c 'kill -SEGV $$'\nexit $?\n" : "#!/bin/sh\nwhile :; do :; done\n");
  chmodSync(f, 0o755);
  return f;
}

for (const kind of ["crash", "hang"] as const) {
  test(`an importer that ${kind === "crash" ? "crashes" : "hangs"} is stopped in the sandbox; the model is refused and the world keeps running`, { skip, timeout: 120_000 }, async () => {
    resetImportCache();
    // A running world (another party's, say): a real Godot server that ticks until killed.
    const wd = temp("bp-t26f-running-");
    put(wd, "project.godot", 'config_version=5\n\n[application]\n\nconfig/name="running"\nrun/main_scene="res://main.tscn"\n');
    put(wd, "main.tscn", '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n');
    put(wd, "main.gd", 'extends Node\n\nvar n := 0\n\nfunc _process(_d: float) -> void:\n\tn += 1\n\tif n % 30 == 0:\n\t\tprint("tick ", n)\n');
    const genv = godotEnv({}, { templates: false });
    const world = runGodot("server", GODOT!, ["--headless", "--path", wd], { env: genv.env });
    let ticks = "";
    world.stdout.on("data", (b) => (ticks += b));
    try {
      await waitFor(() => /tick/.test(ticks), 30_000);
      const d = barrelGame();
      const ic = await importCheckModels(fakeImporter(kind), d, { limits: { ...worldModelLimits(), importTimeoutMs: 3000 } });
      assert.equal(ic.ok, false);
      assert.equal(ic.issues.length, 1);
      assert.equal(ic.issues[0]!.file, MODEL);
      assert.match(ic.issues[0]!.message, kind === "crash" ? /importer (crashed|failed \(exit 139\))/ : /was stopped \(ran longer than 3 s\)/);
      assert.match(ic.issues[0]!.fix, /looks damaged/);
      const before = ticks.length;
      await waitFor(() => ticks.length > before, 10_000);
      assert.equal(world.exitCode, null, "the world is still running");
      assert.equal(world.signalCode, null);
      if (sandboxMode() !== "off") assert.notEqual(world.mode, "off");
    } finally {
      world.kill("SIGKILL");
      await new Promise((r) => (world.exitCode !== null || world.signalCode !== null ? r(undefined) : world.once("close", r)));
      genv.dispose();
    }
  });
}

async function waitFor(ok: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 100));
  }
}
