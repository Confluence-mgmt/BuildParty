/**
 * T-26f: a model added by a live patch (T-20) takes the same allow path as a
 * world's base build: buildPack and importGame refuse a model whose licence
 * is unknown or that loads a file from the internet, before Godot runs (the
 * Godot binary here doesn't exist: had it been started, the error would be
 * the launcher's "no such command").
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPack, importGame } from "../src/pack.ts";

const PACKS = fileURLToPath(new URL("../../assets/catalog/fixtures/packs/", import.meta.url));
const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function game(files: Record<string, string | Buffer>): string {
  const d = mkdtempSync(join(tmpdir(), "bp-t26f-patch-"));
  dirs.push(d);
  files["project.godot"] ??= 'config_version=5\n\n[application]\n\nconfig/name="patch"\n';
  for (const [f, b] of Object.entries(files)) {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), b);
  }
  return d;
}

const slime = (uri: string) => {
  const j = JSON.parse(readFileSync(join(PACKS, "quaternius/monsters-mini/glTF/Slime.gltf"), "utf8")) as { buffers: { uri: string }[] };
  j.buffers[0]!.uri = uri;
  return JSON.stringify(j);
};

for (const [what, files, model, why] of [
  ["a model with no licence", { "props/rock.glb": readFileSync(join(PACKS, "community/no-licence-pack/rock.glb")) }, "props/rock.glb", /no licence we can find/],
  ["a .gltf that loads an http uri", { "props/slime.gltf": slime("http://example.com/Slime.bin") }, "props/slime.gltf", /loads a buffer from http:\/\/example\.com/],
] as [string, Record<string, string | Buffer>, string, RegExp][]) {
  test(`live patch and base build refuse ${what} before Godot runs`, async () => {
    const d = game({ ...files });
    const out = join(d, "..", `${d.split("/").pop()}.pck`);
    await assert.rejects(buildPack({ godot: "/nonexistent/godot", gameDir: d, files: [`res://${model}`], outFile: out }), (e: Error) => {
      assert.match(e.message, /can't go into the world/);
      assert.match(e.message, why);
      assert.doesNotMatch(e.message, /no such command/);
      return true;
    });
    assert.equal(existsSync(out), false);
    const log = join(d, "..", `${d.split("/").pop()}.import.log`);
    dirs.push(log);
    await assert.rejects(importGame("/nonexistent/godot", d, log), /can't go into the world/);
    assert.match(readFileSync(log, "utf8"), why);
  });
}
