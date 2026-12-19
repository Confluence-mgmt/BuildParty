// UI-8: the asset browser's data (grid, filters, search), "change these
// things" (checked changes and the Asset Scout's task text), the
// deterministic recolour (2D palette remap, 3D material colours) and the
// kitbash pack picks. No network, no model, no Godot.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { stylesFor } from "../../../flow/src/style.ts";
import { presetOption } from "../../../agents/producer/src/art-director.ts";
import { licenceIssues } from "../../../safety/src/licence.ts";
import { gameFiles } from "../../../sandbox/src/world-models.ts";
import { Catalog } from "../../catalog/catalog.ts";
import { fixtureCatalog } from "../../catalog/tests/helpers.ts";
import { parseSidecar, sidecarOf } from "../../catalog/sidecar.ts";
import { readManifest } from "../../src/manifest.ts";
import { pickPacks, scenePalette } from "../../src/kitbash-frames.ts";
import { browse, changeTask, checkChange, parseBrowseQuery, pinLine } from "../browse.ts";
import { importAsset } from "../import.ts";
import { gltfColours, pngColours, readGlb, recolourAsset, remapBytes, remapPng } from "../recolour.ts";

const open = async () => {
  const { store, index } = await fixtureCatalog();
  return new Catalog(index, store);
};

test("browse: a grid of free assets with kind, style and licence filters, search and facets; nothing private or refused", async () => {
  const cat = await open();
  const all = browse(cat, {});
  assert.ok(all.total >= 8, `fixture library browses (${all.total})`);
  assert.ok(all.items.every((i) => i.licenceClass === "A" || i.licenceClass === "B"));
  assert.ok(!all.items.some((i) => /nc-pack|sa-pack|no-licence/.test(i.id)), "refused packs never show");
  assert.ok(all.facets.kinds.some((k) => k.kind === "3d") && all.facets.kinds.some((k) => k.kind === "2d"));
  assert.ok(all.facets.styles.some((s) => s.tag === "low-poly") && all.facets.styles.some((s) => s.tag === "pixel-art"));
  assert.ok(!all.facets.styles.some((s) => s.tag === "3d" || s.tag === "2d"), "kinds are not styles");

  const models = browse(cat, { kind: "3d" });
  assert.ok(models.items.length > 0 && models.items.every((i) => i.kind === "3d"));
  assert.ok(models.items.every((i) => i.recolourable), "3D GLB/glTF models can be recoloured");
  const pixel = browse(cat, { style: ["pixel-art"] });
  assert.ok(pixel.items.length > 0 && pixel.items.every((i) => i.styleTags.includes("pixel-art")));
  const cc0 = browse(cat, { licence: ["A"] });
  assert.ok(cc0.items.every((i) => i.licenceClass === "A"));
  assert.ok(all.items.some((i) => i.licenceClass === "B"), "CC-BY shows by default");
  assert.ok(!cc0.items.some((i) => i.licenceClass === "B"));
  const crate = browse(cat, { q: "box" });
  assert.match(crate.items[0]!.id, /crate|chest/, "synonym search: box finds a crate or chest");
  const page = browse(cat, { limit: 2, offset: 2 });
  assert.equal(page.items.length, 2);
  assert.equal(page.total, all.total);
  assert.ok(all.items.every((i) => !("files" in i)), "no file keys leave the server");
});

test("browse query: unknown and hostile values are dropped, never thrown", () => {
  assert.deepEqual(parseBrowseQuery({ q: " slime ", kind: "3d", style: "low-poly,Pixel-Art,<x>", licence: "a", limit: "5", offset: "10" }), { q: "slime", kind: "3d", style: ["low-poly", "pixel-art"], licence: ["A"], limit: 5, offset: 10 });
  assert.deepEqual(parseBrowseQuery({ kind: "exe", limit: "9999", offset: "-1", q: ["a", "b"] }), { q: "a", limit: 24, offset: 0 });
});

test("change these things: recolour, swap and edit are checked; edit needs an image key; the task names ids and colours", async () => {
  const cat = await open();
  const model = browse(cat, { kind: "3d" }).items[0]!;
  const sprite = browse(cat, { kind: "2d" }).items.find((i) => i.recolourable)!;
  const r = checkChange(cat, model.id, { type: "recolour", swaps: [{ from: "ffffff", to: "#FF8800" }] }, {});
  assert.ok(r.ok);
  assert.deepEqual(r.ok && r.change, { type: "recolour", swaps: [{ from: "#ffffff", to: "#ff8800" }] });
  const text = changeTask(r.ok ? r.card : (undefined as never), r.ok ? r.change : (undefined as never), undefined, "make it\nfiery");
  assert.match(text, new RegExp(`library asset ${model.id.replace(/[/.]/g, "\\$&")}`));
  assert.match(text, /#ffffff to #ff8800/);
  assert.match(text, /new material colours/);
  assert.match(text, /recolour tool/);
  assert.match(text, /Friend's note: make it fiery\./);
  assert.ok(!text.includes("\n"));

  assert.equal(checkChange(cat, model.id, { type: "recolour", swaps: [] }, {}).ok, false);
  assert.equal(checkChange(cat, model.id, { type: "recolour", swaps: [{ from: "red", to: "#000000" }] }, {}).ok, false);
  assert.equal(checkChange(cat, model.id, { type: "recolour", swaps: [{ from: "#000000", to: "#000000" }] }, {}).ok, false);
  assert.equal(checkChange(cat, "community/nc-pack/robot", { type: "recolour", swaps: [{ from: "#000000", to: "#111111" }] }, {}).ok, false, "refused assets can't be changed");

  const swap = checkChange(cat, model.id, { type: "swap", to: sprite.id }, {});
  assert.ok(swap.ok);
  assert.match(changeTask(swap.ok ? swap.card : (undefined as never), swap.ok ? swap.change : (undefined as never), swap.ok ? swap.to : undefined), /^Swap .* for .* \(library asset /);
  assert.equal(checkChange(cat, model.id, { type: "swap", to: model.id }, {}).ok, false);
  assert.equal(checkChange(cat, model.id, { type: "swap", to: "nope/x/y" }, {}).ok, false);

  const off = checkChange(cat, model.id, { type: "edit", prompt: "make it a knight" }, {});
  assert.equal(off.ok, false);
  assert.match(!off.ok ? off.error : "", /image generation key/);
  const on = checkChange(cat, model.id, { type: "edit", prompt: "make it a knight" }, { FAL_KEY: "k" });
  assert.ok(on.ok);
  assert.equal(checkChange(cat, model.id, { type: "teleport" }, {}).ok, false);
  assert.match(pinLine(cat.get(model.id)!), /^Start from this 3D model: /);
});

async function png(colours: [number, number, number][]): Promise<Buffer> {
  // A 4 x N strip: each row one colour (the last row transparent).
  const w = 4;
  const rows = [...colours.map((c) => [...c, 255]), [0, 0, 0, 0]];
  const data = Buffer.alloc(w * rows.length * 4);
  rows.forEach((c, y) => {
    for (let x = 0; x < w; x++) data.set(c, (y * w + x) * 4);
  });
  return sharp(data, { raw: { width: w, height: rows.length, channels: 4 } }).png().toBuffer();
}

test("2D palette remap: pixels near a colour shift with it (shading kept), others and transparency stay, same bytes every time", async () => {
  const src = await png([
    [200, 40, 40],
    [180, 30, 30],
    [20, 200, 20],
  ]);
  const cols = await pngColours(src);
  assert.equal(cols[0]!.share, 0.333);
  const a = await remapPng(src, [{ from: "#c82828", to: "#2828c8" }]);
  const b = await remapPng(src, [{ from: "#c82828", to: "#2828c8" }]);
  assert.ok(a.png.equals(b.png), "deterministic");
  assert.equal(a.changed, 8, "both red rows (the darker one within the tolerance), not the green");
  const { data } = await sharp(a.png).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([...data.subarray(0, 4)], [40, 40, 200, 255]);
  assert.deepEqual([...data.subarray(16, 20)], [20, 30, 190, 255], "the darker red keeps its offset: a darker blue");
  assert.deepEqual([...data.subarray(32, 36)], [20, 200, 20, 255]);
  assert.equal(data[51], 0, "transparent stays transparent");
});

test("3D material colours: a GLB's base colours change, its buffers stay byte for byte", async () => {
  const cat = await open();
  const card = cat.filter({ kind: "3d", format: ["glb"] })[0]!;
  const main = card.files.find((f) => f.format === "glb" && !f.dependency)!;
  const glb = await cat.bytes(main.key);
  const before = gltfColours(readGlb(glb).json);
  const swapped = await remapBytes(main.path, glb, [{ from: before[0]?.hex ?? "#ffffff", to: "#3366ff" }]);
  assert.ok(swapped.changed >= 1 || before.length === 0);
  if (before.length) assert.equal(gltfColours(readGlb(swapped.bytes).json)[0]!.hex, "#3366ff");
  assert.ok(readGlb(swapped.bytes).rest.equals(readGlb(glb).rest), "binary chunk unchanged");
});

test("recolour in a game: a copy next to the original with its .import, a sidecar bound to its bytes and a manifest line the publish check accepts", async () => {
  const cat = await open();
  const game = mkdtempSync(join(tmpdir(), "bp-ui8-"));
  const sprite = cat.filter({ kind: "2d", format: ["png"], licence: ["A"] }).find((c) => !c.sheet)!;
  const imp = await importAsset({ catalog: cat, gameDir: game, id: sprite.id });
  const [top] = await pngColours(readFileSync(join(game, imp.file)));
  const r = await recolourAsset({ gameDir: game, id: sprite.id, swaps: [{ from: top!.hex, to: "#123456" }] });
  assert.match(r.file, /\.recolour-[0-9a-f]{8}\.png$/);
  assert.ok(existsSync(join(game, r.file)) && existsSync(join(game, `${r.file}.import`)));
  const sc = parseSidecar(readFileSync(join(game, sidecarOf(r.file)), "utf8"))!;
  assert.equal(sc.id, sprite.id);
  assert.equal(sc.class, "A");
  const line = readManifest(game).library!.find((l) => l.id === sprite.id)!;
  assert.ok(line.files.includes(r.file));
  assert.deepEqual(line.variants, [{ file: r.file, resPath: r.resPath, swaps: [{ from: top!.hex, to: "#123456" }] }]);
  const again = await recolourAsset({ gameDir: game, id: sprite.id, swaps: [{ from: top!.hex, to: "#123456" }] });
  assert.equal(again.file, r.file, "same swaps, same file");
  assert.equal(readManifest(game).library!.find((l) => l.id === sprite.id)!.variants!.length, 1);
  const issues = licenceIssues(gameFiles(game), (p) => (existsSync(join(game, p)) ? readFileSync(join(game, p)) : undefined)).filter((i) => i.field.includes("recolour"));
  assert.deepEqual(issues, [], "the publish check knows the copy's licence");
  await assert.rejects(recolourAsset({ gameDir: game, id: "kenney/none/x", swaps: [{ from: "#000000", to: "#ffffff" }] }), /import it first/);
  await assert.rejects(recolourAsset({ gameDir: game, id: sprite.id, swaps: [{ from: "#010203", to: "#ffffff" }] }), /none of #010203/);
});

test("kitbash picks: up to 3 packs per option, style-tagged packs first, each frame from the right dimension", async () => {
  const cat = await open();
  const three = stylesFor("3d").map((p, i) => presetOption(p, `s${i + 1}`));
  const picks = pickPacks(cat, three, "3d");
  assert.equal(picks.length, 3);
  for (const p of picks) {
    assert.ok(p.packs.length >= 1 && p.packs.length <= 3);
    assert.ok(p.cards.length >= 1 && p.cards.every((c) => c.kind === "3d"));
  }
  assert.equal(picks[0]!.fit, "style", "low-poly finds the low-poly packs");
  assert.ok(picks[0]!.packs.slice(0, 2).every((k) => /mini-dungeon|monsters-mini/.test(k)));
  assert.deepEqual(pickPacks(cat, three, "3d"), picks, "same catalog, same picks");
  const flat = pickPacks(cat, stylesFor("2d").map((p, i) => presetOption(p, `s${i + 1}`)), "2d");
  assert.ok(flat.every((p) => p.cards.every((c) => c.kind === "2d")));
  assert.equal(flat[0]!.fit, "style", "pixel finds the pixel pack");
  const empty = pickPacks(new Catalog({ version: 1, builtAt: "", cards: [], refused: [] }), three, "3d");
  assert.ok(empty.every((p) => p.fit === "none" && p.cards.length === 0));
  const pal = scenePalette(three[0]!);
  assert.ok(Object.values(pal).every((h) => /^#[0-9a-f]{6}$/i.test(h)));
});
