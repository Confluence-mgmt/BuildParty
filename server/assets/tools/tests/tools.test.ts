import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Catalog } from "../../catalog/catalog.ts";
import { fixtureCatalog } from "../../catalog/tests/helpers.ts";
import { readManifest } from "../../src/manifest.ts";
import { materialImport } from "../godot-import.ts";
import { ASSET_TOOL_SPECS, HaikuSearchModel, ImportRefused, assetTools, credits, importAsset, search, type SearchModel } from "../index.ts";

async function cat(extraLocal: Parameters<typeof fixtureCatalog>[0] = {}) {
  const { store } = await fixtureCatalog(extraLocal);
  return Catalog.open(store);
}
const game = () => {
  const d = mkdtempSync(join(tmpdir(), "bp-game-"));
  writeFileSync(join(d, "project.godot"), "config_version=5\n");
  return d;
};
function privatePack(): string {
  const d = mkdtempSync(join(tmpdir(), "bp-mixamo-"));
  writeFileSync(join(d, "LICENSE.txt"), "Mixamo character, uploaded by the user. No redistribution.\n");
  writeFileSync(join(d, "dancer.glb"), readFileSync(new URL("../../catalog/fixtures/packs/kenney/mini-dungeon/Models/GLB format/barrel.glb", import.meta.url)));
  return d;
}

test("keyword search finds the right asset across sources, with filters", async () => {
  const c = await cat();
  const crate = await search(c, "wooden crate", {}, { model: null });
  assert.equal(crate.ranking, "keyword");
  assert.equal(crate.hits[0].id, "polyhaven/wooden-crate-02/wooden-crate-02");
  const coin = await search(c, "coin pickup sound", {}, { model: null });
  assert.equal(coin.hits[0].id, "kenney/pixel-platformer-mini/coin-pickup");
  const sheet = await search(c, "coin", { kind: "2d" }, { model: null });
  assert.deepEqual(sheet.hits.map((h) => h.id), ["kenney/pixel-platformer-mini/coin-sheet"]);
  const enemy = await search(c, "enemy", { kind: "3d" }, { model: null });
  assert.ok(enemy.hits.some((h) => h.source === "quaternius"), "synonyms: enemy finds the monsters pack");
  const pixel = await search(c, "grass", { style: ["pixel-art"] }, { model: null });
  assert.equal(pixel.hits[0].id, "kenney/pixel-platformer-mini/tile-grass");
  const bricks = await search(c, "brick wall", { kind: "texture" }, { model: null });
  assert.equal(bricks.hits[0].source, "ambientcg");
  assert.equal((await search(c, "barrel", { format: ["obj"] }, { model: null })).hits[0].id, "kenney/mini-dungeon/barrel");
  assert.equal((await search(c, "zzzz nothing", {}, { model: null })).hits.length, 0);
});

test("Haiku expansion and re-rank (mocked) change the order; failures fall back to keyword", async () => {
  const c = await cat();
  const calls: string[] = [];
  const model: SearchModel = {
    async expand(q) {
      calls.push(`expand ${q}`);
      return ["slime", "monster"];
    },
    async rerank(q, cands) {
      calls.push(`rerank ${cands.length}`);
      return [...cands.map((x) => x.id)].reverse();
    },
  };
  const plain = await search(c, "creature", { kind: "3d" }, { model: null });
  assert.equal(plain.hits.length, 0, "no keyword for creature on its own... ");
  const r = await search(c, "creature", { kind: "3d" }, { model });
  assert.equal(r.ranking, "keyword+haiku");
  assert.deepEqual(r.expandedWith, ["slime", "monster"]);
  assert.ok(r.hits.length >= 2 && r.hits.every((h) => h.source === "quaternius"));
  const kw = await search(c, "creature slime monster", { kind: "3d" }, { model: null });
  assert.deepEqual(r.hits.map((h) => h.id), [...kw.hits.map((h) => h.id)].reverse().filter((id) => r.hits.some((h) => h.id === id)), "re-rank order wins");
  assert.deepEqual(calls, ["expand creature", "rerank 2"]);

  const broken: SearchModel = { expand: async () => Promise.reject(new Error("down")), rerank: async () => Promise.reject(new Error("down")) };
  const fb = await search(c, "barrel", {}, { model: broken });
  assert.equal(fb.ranking, "keyword");
  assert.equal(fb.hits[0].id, "kenney/mini-dungeon/barrel");
  assert.match(fb.note!, /expand failed.*re-rank failed|expand failed/);
});

test("HaikuSearchModel calls the Messages API with Haiku 5.5 and reads a JSON array", async () => {
  const bodies: { model: string; system: string }[] = [];
  const fake = (async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ content: [{ type: "text", text: 'Sure: ["a","b"]' }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const m = new HaikuSearchModel({ apiKey: "test", fetch: fake });
  assert.deepEqual(await m.expand("tree"), ["a", "b"]);
  assert.deepEqual(await m.rerank("tree", [{ id: "a", name: "a", kind: "3d", tags: [], styleTags: [] }]), ["a", "b"]);
  assert.ok(bodies.every((b) => b.model === "claude-haiku-5-5"));
  const prev = process.env.BUILDPARTY_MODELS;
  delete process.env.BUILDPARTY_MODELS;
  const c = await cat();
  assert.equal((await search(c, "barrel")).ranking, "keyword", "no model unless BUILDPARTY_MODELS=live with a key");
  if (prev !== undefined) process.env.BUILDPARTY_MODELS = prev;
});

test("import copies the asset, writes .import files, and records licence class and credit in the manifest", async () => {
  const c = await cat();
  const g = game();
  const r = await importAsset({ catalog: c, gameDir: g, id: "kenney/mini-dungeon/barrel", now: () => new Date("2026-12-17T00:00:00Z") });
  assert.equal(r.file, "assets/library/kenney/mini-dungeon/Models/GLB_format/barrel.glb");
  assert.equal(r.resPath, "res://assets/library/kenney/mini-dungeon/Models/GLB_format/barrel.glb");
  assert.ok(existsSync(join(g, r.file)));
  assert.match(readFileSync(join(g, `${r.file}.import`), "utf8"), /importer="scene"[\s\S]*type="PackedScene"/);
  const line = readManifest(g).library!.find((l) => l.id === "kenney/mini-dungeon/barrel")!;
  assert.deepEqual([line.licenceClass, line.spdx, line.author, line.format], ["A", "CC0-1.0", "Kenney", "glb"]);
  assert.match(line.credit, /barrel by Kenney/);

  const sheet = await importAsset({ catalog: c, gameDir: g, id: "kenney/pixel-platformer-mini/coin-sheet" });
  const tres = readFileSync(join(g, sheet.spriteFrames!.replace("res://", "")), "utf8");
  assert.match(tres, /type="SpriteFrames"/);
  assert.equal((tres.match(/AtlasTexture_\d+"\]/g) ?? []).length, 4, "4 frames cut");
  assert.match(tres, /Rect2\(48, 0, 16, 16\)/);
  assert.match(readFileSync(join(g, `${sheet.file}.import`), "utf8"), /mipmaps\/generate=false/);

  const ogg = await importAsset({ catalog: c, gameDir: g, id: "kenney/pixel-platformer-mini/coin-pickup" });
  assert.match(readFileSync(join(g, `${ogg.file}.import`), "utf8"), /importer="oggvorbisstr"/);
  const wav = await importAsset({ catalog: c, gameDir: g, id: "kenney/pixel-platformer-mini/jump-short" });
  assert.match(readFileSync(join(g, `${wav.file}.import`), "utf8"), /importer="wav"/);
  const slime = await importAsset({ catalog: c, gameDir: g, id: "quaternius/monsters-mini/slime" });
  assert.deepEqual(slime.files, ["assets/library/quaternius/monsters-mini/glTF/Slime.gltf", "assets/library/quaternius/monsters-mini/glTF/Slime.bin"]);
  assert.ok(!existsSync(join(g, "assets/library/quaternius/monsters-mini/glTF/Slime.bin.import")), "buffers need no .import");

  const again = await importAsset({ catalog: c, gameDir: g, id: "kenney/mini-dungeon/barrel" });
  assert.equal(again.reused, true);
  assert.equal(readManifest(g).library!.length, 5, "one line per asset");
  const obj = await importAsset({ catalog: c, gameDir: g, id: "kenney/mini-dungeon/barrel", format: "obj" });
  assert.match(readFileSync(join(g, `${obj.file}.import`), "utf8"), /importer="wavefront_obj"/);
  assert.equal(readManifest(g).library!.length, 5, "a new format replaces the line");
});

test("credits come from the manifest: CC-BY lines are required, Poly Haven attribution listed once", async () => {
  const c = await cat();
  const g = game();
  await importAsset({ catalog: c, gameDir: g, id: "community/cc-by-pack/lantern" });
  await importAsset({ catalog: c, gameDir: g, id: "polyhaven/wooden-crate-02/wooden-crate-02" });
  await importAsset({ catalog: c, gameDir: g, id: "polyhaven/rocky-terrain/rocky-terrain" });
  const cr = credits(g);
  assert.deepEqual(cr.required, [{ id: "community/cc-by-pack/lantern", line: '"lantern" by Ada Pixel, https://example.org/cc-by-pack, CC-BY-4.0' }]);
  assert.equal(cr.thanks.length, 2);
  assert.deepEqual(cr.sources, ["Assets from Poly Haven (polyhaven.com), CC0"]);
  // Material maps: mipmaps on, the normal map marked as one.
  const maps = readManifest(g).library!.find((l) => l.id === "polyhaven/rocky-terrain/rocky-terrain")!.files;
  const imp = (f: string) => readFileSync(join(g, `${f}.import`), "utf8");
  const nor = maps.find((f) => /nor/.test(f))!;
  const diff = maps.find((f) => /diffuse/.test(f))!;
  assert.match(imp(nor), /compress\/normal_map=1/);
  assert.match(imp(diff), /mipmaps\/generate=true/);
  assert.match(imp(diff), /compress\/normal_map=0/);
  assert.deepEqual(JSON.parse(readFileSync(join(g, ".buildparty/credits.json"), "utf8")), cr, "credits.json written on import");
});

test("class C (private only) is refused for a gallery, public, link or remixable game and allowed in a private one", async () => {
  const c = await cat({ extraLocal: [{ source: "upload", dir: privatePack(), pack: "my-mixamo", author: "the host" }] });
  const card = c.get("upload/my-mixamo/dancer")!;
  assert.equal(card.licenceClass, "C");
  const res = await search(c, "dancer", {}, { model: null });
  assert.equal(res.hits.length, 0, "search leaves class C out by default");
  assert.equal((await search(c, "dancer", { licence: ["A", "B", "C"] }, { model: null })).hits.length, 1);
  const g = game();
  for (const use of [undefined, { visibility: "private" as const, gallery: true }, { visibility: "public" as const }, { visibility: "link" as const }, { visibility: "private" as const, remixable: true }])
    await assert.rejects(importAsset({ catalog: c, gameDir: g, id: card.id, game: use }), ImportRefused);
  assert.equal(readManifest(g).library, undefined, "nothing recorded");
  const ok = await importAsset({ catalog: c, gameDir: g, id: card.id, game: { visibility: "private" } });
  assert.equal(ok.licenceClass, "C");
});

test("tool spec and tool object: search, get, import, recolour (UI-8), credits", async () => {
  const names = ASSET_TOOL_SPECS.map((s) => s.name);
  assert.deepEqual(names, ["assets_search", "assets_get", "assets_import", "assets_recolour"]);
  for (const s of ASSET_TOOL_SPECS) assert.ok(s.input_schema.required.length > 0 && s.description.length > 40);
  const tools = assetTools(await cat(), { model: null });
  const g = game();
  const hit = (await tools.search("barrel")).hits[0];
  assert.equal(tools.get(hit.id)?.formats[0], "glb");
  await tools.import(hit.id, g);
  assert.equal(tools.credits(g).thanks[0].id, hit.id);
  mkdirSync(join(g, "x"), { recursive: true });
});

test("material maps: only a whole normal token is a normal map; DirectX normals flip Y", () => {
  const n = (f: string) => materialImport(`res://assets/library/x/${f}`);
  assert.match(n("rock_nor_gl_1k.png"), /compress\/normal_map=1/);
  assert.match(n("Bricks090_1K-PNG_NormalGL.png"), /normal_map_invert_y=false/);
  assert.match(n("Bricks090_1K-PNG_NormalDX.png"), /normal_map_invert_y=true/);
  for (const f of ["Minor_Color.png", "nordic_forest_diff_1k.png"]) assert.match(n(f), /compress\/normal_map=0/, f);
});
