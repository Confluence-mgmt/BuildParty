/**
 * T-26f with real Godot (GODOT=<binary>): a live patch (T-20) that adds a
 * CC0 library model passes the model checks, the sandboxed import check, and
 * Godot's exporter packs the imported scene into the .pck the world loads.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sidecarJson } from "../../../assets/catalog/sidecar.ts";
import { buildPack } from "../../src/pack.ts";

const GODOT = process.env.GODOT;
const BARREL = fileURLToPath(new URL("../../../assets/catalog/fixtures/packs/kenney/mini-dungeon/Models/GLB format/barrel.glb", import.meta.url));
const MODEL = "assets/library/kenney/mini-dungeon/barrel.glb";
const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("a live patch adding a CC0 library model packs its imported scene", { skip: !GODOT && "GODOT not set", timeout: 300_000 }, async () => {
  const d = mkdtempSync(join(tmpdir(), "bp-t26f-patch-godot-"));
  dirs.push(d);
  const put = (f: string, b: string | Buffer) => {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), b);
  };
  put("project.godot", 'config_version=5\n\n[application]\n\nconfig/name="patch"\n');
  put(MODEL, readFileSync(BARREL));
  const sha = createHash("sha256").update(readFileSync(BARREL)).digest("hex");
  put(`${MODEL}.licence.json`, sidecarJson({ version: 1, file: MODEL, sha256: sha, class: "A", spdx: "CC0-1.0", id: "kenney/mini-dungeon/barrel", source: "kenney", sourceUrl: "https://kenney.nl/assets/mini-dungeon", author: "Kenney", credit: "Mini Dungeon by Kenney (CC0)" }));
  const out = `${d}.pck`;
  dirs.push(out);
  const r = await buildPack({ godot: GODOT!, gameDir: d, files: [`res://${MODEL}`], outFile: out });
  assert.ok(r.bytes > 0);
  const pck = readFileSync(out).toString("latin1");
  assert.match(pck, /barrel\.glb\.import/);
  assert.match(pck, /\.godot\/imported\/barrel\.glb-[0-9a-f]+\.scn/);
});
