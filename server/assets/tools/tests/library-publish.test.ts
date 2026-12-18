/**
 * T-52c acceptance (catalog side): models imported through the T-52 catalog
 * pass the publish checks (CC0 Kenney and Quaternius; CC-BY with its credit
 * line), because the import writes a licence sidecar bound to the file's
 * sha256. A friend's upload that is moved, renamed and loses its manifest
 * line is still refused by hash; a tampered sidecar is ignored and the
 * asset falls back to the next source.
 */
import { strict as assert } from "node:assert";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { Catalog } from "../../catalog/catalog.ts";
import { parseSidecar } from "../../catalog/sidecar.ts";
import { fixtureCatalog } from "../../catalog/tests/helpers.ts";
import { readManifest, writeManifest } from "../../src/manifest.ts";
import { storeUpload } from "../../uploads/index.ts";
import { creditsFromManifest } from "../credit-lines.ts";
import { importAsset } from "../index.ts";
import { createPublishChecks, FakeSafetyClassifier, licenceReport, relay, type PublishCheckInput } from "../../../safety/src/index.ts";

const FIX = new URL("../../catalog/fixtures/packs/", import.meta.url).pathname;
const at = () => new Date("2026-12-18T00:00:00Z");

function newGame(): string {
  const d = mkdtempSync(join(tmpdir(), "bp-t52c-"));
  writeFileSync(join(d, "project.godot"), "config_version=5\n");
  mkdirSync(join(d, ".buildparty"), { recursive: true });
  writeFileSync(join(d, ".buildparty/GameSoul.md"), "# Crate Run\nPush crates onto pads.\n");
  return d;
}

/** Every file of a game folder as the publish checks see a version. */
function version(dir: string): PublishCheckInput {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(relative(dir, p).split(sep).join("/"));
    }
  };
  walk(dir);
  return { gameId: "crate-run", version: "bp-v1", title: "Crate Run", pitch: "Push crates onto pads.", tags: [], contentLevel: "everyone", files, read: (p) => (files.includes(p) ? readFileSync(join(dir, p)) : undefined), publisherId: "a_ana" };
}

/** A CC-BY 4.0 community pack with one GLB (fixture Blob_Monster bytes). */
function ccByModelPack(): string {
  const d = mkdtempSync(join(tmpdir(), "bp-ccby-"));
  writeFileSync(join(d, "LICENSE.txt"), "CC-BY 4.0 https://creativecommons.org/licenses/by/4.0/\nAuthor: Ada Pixel\n");
  copyFileSync(join(FIX, "quaternius/monsters-mini/glTF/Blob_Monster.glb"), join(d, "lantern.glb"));
  return d;
}

const publish = (dir: string) => {
  const fake = new FakeSafetyClassifier([]);
  return createPublishChecks({ classifier: fake, known: new Set() }).run(version(dir));
};

test("a CC0 Kenney GLB and a Quaternius glTF imported through the catalog pass publish, each with a hash-bound sidecar", async () => {
  const c = await Catalog.open((await fixtureCatalog()).store);
  const g = newGame();
  const barrel = await importAsset({ catalog: c, gameDir: g, id: "kenney/mini-dungeon/barrel", now: at });
  const slime = await importAsset({ catalog: c, gameDir: g, id: "quaternius/monsters-mini/slime", now: at });
  const sc = parseSidecar(readFileSync(join(g, `${barrel.file}.licence.json`), "utf8"));
  assert.equal(sc?.sha256, barrel.sha256);
  assert.deepEqual([sc?.class, sc?.spdx, sc?.id, sc?.source, sc?.sourceUrl], ["A", "CC0-1.0", "kenney/mini-dungeon/barrel", "kenney", "https://kenney.nl/assets/mini-dungeon"]);
  assert.ok(barrel.written.some((w) => w.endsWith(".licence.json")));
  const slimeSc = parseSidecar(readFileSync(join(g, `${slime.file}.licence.json`), "utf8"));
  assert.deepEqual(slimeSc?.dependencies?.map((d) => d.file), [slime.files[1]], "the glTF's .bin is bound too");

  const r = await publish(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.deepEqual(r.models?.map((m) => [m.file, m.class, m.from, m.verified]).sort(), [
    [barrel.file, "A", "sidecar", true],
    [slime.file, "A", "sidecar", true],
  ].sort());
  assert.equal(r.notes, undefined, "nothing unverified, nothing ignored");
});

test("a CC-BY model imported through the catalog passes with its credit line", async () => {
  const c = await Catalog.open((await fixtureCatalog({ extraLocal: [{ source: "community", dir: ccByModelPack(), pack: "lantern-pack", page: "https://example.org/lantern", title: "Lantern pack" }] })).store);
  const card = c.index.cards.find((x) => x.pack === "lantern-pack");
  assert.ok(card, "the CC-BY pack is in the catalog");
  assert.equal(card.licenceClass, "B");
  const g = newGame();
  const lantern = await importAsset({ catalog: c, gameDir: g, id: card.id, now: at });
  const r = await publish(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.equal(r.models?.[0]?.credit, card.credit);
  assert.match(card.credit, /Ada Pixel/);
  assert.match(relay(r), new RegExp(`Credit shown with the game: ${card.credit.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`));
  // And the game page / export credits list it as required.
  assert.deepEqual(creditsFromManifest(readFileSync(join(g, ".buildparty/assets.json"), "utf8")).required.map((x) => x.line), [card.credit]);
  assert.equal(lantern.licenceClass, "B");
});

test("a class C upload moved, renamed and stripped of its manifest line is still refused, by hash", async () => {
  const g = newGame();
  const bytes = readFileSync(join(FIX, "kenney/mini-dungeon/Models/GLB format/wall-stone.glb"));
  const up = storeUpload({ gameDir: g, name: "Knight (Mixamo).glb", bytes, by: "Ana", owned: true, now: at });
  // Move it out of assets/uploads/ under a new name, drop the .import and the manifest line.
  mkdirSync(join(g, "levels/props"), { recursive: true });
  renameSync(join(g, up.record.file), join(g, "levels/props/stone_wall_final.glb"));
  rmSync(join(g, `${up.record.file}.import`));
  const m = readManifest(g);
  m.library = [];
  writeManifest(g, m);
  rmSync(join(g, ".buildparty/credits.json"), { force: true });
  // And give it a forged CC0 sidecar with the right hash.
  writeFileSync(join(g, "levels/props/stone_wall_final.glb.licence.json"), JSON.stringify({ version: 1, file: "levels/props/stone_wall_final.glb", sha256: up.record.sha256, class: "A", spdx: "CC0-1.0", id: "kenney/x/y", source: "kenney", sourceUrl: "", author: "Kenney", credit: "x" }));

  const fake = new FakeSafetyClassifier([]);
  const r = await createPublishChecks({ classifier: fake, known: new Set() }).run(version(g));
  assert.equal(r.pass, false);
  assert.deepEqual(r.issues.map((i) => [i.field, i.category]), [["levels/props/stone_wall_final.glb", "licence"]]);
  assert.match(r.issues[0]!.message, /same file as an asset a friend uploaded \("knight-mixamo\.glb"\), so it is private only/);
  assert.match(r.issues[0]!.fix, /Swap it for a free library asset.*keep the game private/);
  assert.equal(fake.textCalls.length + fake.imageCalls.length, 0);
});

test("a tampered sidecar is ignored and reported; the asset falls back to its manifest line, then to unknown", async () => {
  const c = await Catalog.open((await fixtureCatalog()).store);
  const g = newGame();
  const barrel = await importAsset({ catalog: c, gameDir: g, id: "kenney/mini-dungeon/barrel", now: at });
  const scPath = join(g, `${barrel.file}.licence.json`);
  const sc = JSON.parse(readFileSync(scPath, "utf8"));
  writeFileSync(scPath, JSON.stringify({ ...sc, sha256: "f".repeat(64) }));

  const r = await publish(g);
  assert.equal(r.pass, true, JSON.stringify(r.issues));
  assert.deepEqual(r.models?.map((m) => [m.file, m.from]), [[barrel.file, "manifest"]]);
  assert.ok(r.notes?.some((n) => n.includes(`${barrel.file}.licence.json`) && /doesn't match/.test(n)), JSON.stringify(r.notes));

  // With the manifest line gone too, nothing vouches for the file: refused as unknown.
  const m = readManifest(g);
  m.library = [];
  writeManifest(g, m);
  const rep = licenceReport(version(g).files, version(g).read, { known: new Set() });
  assert.ok(rep.issues.some((i) => i.field === barrel.file && i.kind === "X" && /no licence we can find/.test(i.message)), JSON.stringify(rep.issues));
});
