import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zipSync } from "fflate";
import { LocalObjectStore } from "../../../gamestore/src/objects.ts";
import { Catalog } from "../catalog.ts";
import { CachedFetcher, USER_AGENT, sha256 } from "../fetcher.ts";
import { classifyLicence } from "../licence.ts";
import { buildCatalog, readIndex } from "../mirror.ts";
import { readZip } from "../pack.ts";
import { zipLink } from "../sources/packs.ts";
import { FIX, fixtureCatalog, fixtureFetch, fixtureSources, type Seen } from "./helpers.ts";

test("licence classes: A CC0 and OFL fonts, B CC-BY with an author, C private, X refused", () => {
  const c = (licence: string | undefined, extra: object = {}) => classifyLicence({ licence, ...extra });
  assert.equal(c("CC0 1.0 Universal").class, "A");
  assert.equal(c("License: (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/").class, "A");
  assert.equal(c("SIL Open Font License 1.1", { kind: "font" }).class, "A");
  assert.equal(c("OFL-1.1", { kind: "3d" }).class, "X", "OFL only for fonts");
  assert.deepEqual(c("CC-BY 4.0", { author: "Ada" }), { class: "B", spdx: "CC-BY-4.0", reason: "CC-BY 4.0, credit required" });
  assert.equal(c("Creative Commons Attribution 3.0", { author: "Ada" }).spdx, "CC-BY-3.0");
  assert.equal(c("CC-BY 4.0").class, "X", "CC-BY needs someone to credit");
  assert.equal(c("CC-BY").class, "X", "CC-BY without a version");
  assert.equal(c("Fab Standard License").class, "C");
  assert.equal(c("Mixamo").class, "C");
  assert.equal(c("LicenseRef-Upload").class, "C");
  for (const bad of ["CC BY-NC 4.0", "CC-BY-SA-4.0", "Attribution-NoDerivatives 4.0", "GPL-3.0", "GNU General Public License", "CC0 but NonCommercial", "some custom terms", "", undefined]) assert.equal(c(bad, { author: "x" }).class, "X", `${bad} refused`);
  // Review round 1: wordings that slipped through.
  for (const bad of ["CC-BY 4.0, NoDerivs", "CC-BY 4.0 (no derivs)", "Creative Commons Attribution 4.0 NoDerivs", "CC-BY 4.0, non commercial use only", "CC-BY 4.0, Not for commercial use", "CC-BY 4.0, personal use only", "CC-BY 4.0, editorial use", "All rights reserved. This is not public domain.", "Royalty free, purchased from itch, CC0 not", "CC0 models, CC-BY 4.0 textures", "CC0, Mixamo animations", "Proprietary"])
    assert.equal(c(bad, { author: "Ada" }).class, "X", `${bad} refused`);
  assert.equal(c("CC-BY 4.0", { author: "unknown" }).class, "X", "unknown is no author");
  // Review round 2: the spaced "CC BY" spelling, ND/NC wordings, the CC-BY legal footer.
  for (const bad of ["CC0 models, CC BY 4.0 textures", "CC0, sounds from freesound under CC BY 3.0", "CC0 except textures: Attribution 4.0 International", "CC-BY 3.0, No Derivative Works", "CC BY 4.0, derivative works not allowed", "CC BY 4.0, do not modify", "CC BY 4.0, commercial use prohibited"])
    assert.equal(c(bad, { author: "Ada" }).class, "X", `${bad} refused`);
  assert.equal(c("CC BY 4.0", { author: "Ada" }).spdx, "CC-BY-4.0", "spaced CC BY is class B");
  assert.equal(c("Attribution 4.0 International (CC BY 4.0)", { author: "Ada" }).class, "B");
  assert.equal(c("Creative Commons Attribution 4.0 International Public License ... Creative Commons may elect to apply one of its public licenses to material it publishes; the CC0 Public Domain Dedication ...", { author: "Ada" }).class, "B", "CC-BY legal footer is not a second licence");
  assert.equal(c("CC0 1.0. See the CC0 notice in this folder.").class, "A");
  assert.equal(c("CC0, NoAI").class, "A", "NoAI is fine when no model edits it");
  assert.equal(c("CC0, NoAI", { modelEdit: true }).class, "X", "NoAI refused for a model edit");
});

test("fixture packs from 4 CC0 sources are indexed with full cards; NC, SA and unknown licences are refused", async () => {
  const seen: Seen[] = [];
  const { index, store } = await fixtureCatalog({ seen });
  const sources = new Set(index.cards.filter((c) => c.spdx === "CC0-1.0").map((c) => c.source));
  for (const s of ["kenney", "quaternius", "polyhaven", "ambientcg"]) assert.ok(sources.has(s as never), `${s} indexed`);
  assert.ok(index.cards.length >= 12, `${index.cards.length} cards`);

  const refused = Object.fromEntries(index.refused.map((r) => [`${r.source}/${r.pack}`, r.reason]));
  assert.match(refused["community/nc-pack"], /non-commercial/);
  assert.match(refused["community/sa-pack"], /share-alike/);
  assert.match(refused["community/no-licence-pack"], /no licence/);
  assert.match(refused["quaternius/missing"], /no zip link|download failed/);
  assert.ok(!index.cards.some((c) => /nc-pack|sa-pack|no-licence/.test(c.id)), "no refused asset has a card");

  const barrel = index.cards.find((c) => c.id === "kenney/mini-dungeon/barrel")!;
  assert.deepEqual(
    { source: barrel.source, spdx: barrel.spdx, cls: barrel.licenceClass, author: barrel.author, kind: barrel.kind, formats: barrel.formats, tris: barrel.size?.triangles, page: barrel.pageUrl },
    { source: "kenney", spdx: "CC0-1.0", cls: "A", author: "Kenney", kind: "3d", formats: ["glb", "obj"], tris: 12, page: "https://kenney.nl/assets/mini-dungeon" },
  );
  assert.ok(barrel.tags.includes("barrel") && barrel.styleTags.includes("low-poly"));
  assert.match(barrel.credit, /barrel by Kenney/);
  assert.ok(barrel.preview && (await store.get(barrel.preview)), "preview stored");
  for (const f of barrel.files) assert.equal(sha256((await store.get(f.key))!), f.sha256, `${f.path} stored with its checksum`);

  const coin = index.cards.find((c) => c.id === "kenney/pixel-platformer-mini/coin-sheet")!;
  assert.deepEqual(coin.sheet, { frameWidth: 16, frameHeight: 16, frames: 4, fps: 8 });
  assert.equal(coin.kind, "2d");
  assert.equal(index.cards.find((c) => c.id === "kenney/pixel-platformer-mini/coin-pickup")?.kind, "audio");

  const slime = index.cards.find((c) => c.id === "quaternius/monsters-mini/slime")!;
  assert.deepEqual(slime.files.map((f) => [f.path, !!f.dependency]), [["glTF/Slime.gltf", false], ["glTF/Slime.bin", true]], "glTF buffer travels with the model");

  const crate = index.cards.find((c) => c.source === "polyhaven" && c.kind === "3d")!;
  assert.equal(crate.name, "Wooden Crate 02");
  assert.equal(crate.author, "Jorge Camacho");
  assert.match(crate.attribution!, /Poly Haven/);
  const rocks = index.cards.find((c) => c.source === "polyhaven" && c.kind === "texture")!;
  assert.equal(rocks.files.length, 2, "texture maps fold into one asset");
  const bricks = index.cards.find((c) => c.source === "ambientcg")!;
  assert.deepEqual([bricks.id, bricks.kind, bricks.files.length], ["ambientcg/bricks090/bricks090", "texture", 2]);

  const ccby = index.cards.find((c) => c.id === "community/cc-by-pack/lantern")!;
  assert.equal(ccby.licenceClass, "B");
  assert.equal(ccby.credit, '"lantern" by Ada Pixel, https://example.org/cc-by-pack, CC-BY-4.0');

  assert.ok(seen.length > 0 && seen.every((s) => s.ua === USER_AGENT), "every request sends the one generic User-Agent");
  assert.ok(!seen.some((s) => s.url.includes("elsewhere.example")), "zip links only from the source's own host");
  assert.deepEqual((await readIndex(store))!.cards.length, index.cards.length, "index stored in the ObjectStore");
});

test("downloads are cached and pinned: a rebuild downloads no pack again, and a changed file is refused", async () => {
  const { root, store, fetcher } = await fixtureCatalog();
  const lock = JSON.parse(readFileSync(fetcher.lockFile, "utf8")) as { files: Record<string, { sha256: string }> };
  const zipUrl = "https://kenney.nl/media/pages/assets/mini-dungeon/f00d/kenney_mini-dungeon.zip";
  assert.ok(lock.files[zipUrl]?.sha256, "zip pinned in catalog.lock.json");

  const seen: Seen[] = [];
  const again = new CachedFetcher({ cacheDir: join(root, "cache"), fetch: fixtureFetch(seen), delayMs: 0 });
  await buildCatalog({ store, fetcher: again, sources: fixtureSources(), only: ["kenney"] });
  assert.ok(!seen.some((s) => s.url.endsWith(".zip")), "cached zips are not downloaded again");

  // A pack that changes upstream (or in transit) does not slip in.
  const evil = Buffer.from(zipSync({ "kenney_mini-dungeon/License.txt": new TextEncoder().encode("CC0") }));
  const fresh = mkdtempSync(join(tmpdir(), "bp-cache2-"));
  const changed = new CachedFetcher({ cacheDir: fresh, lockFile: again.lockFile, fetch: fixtureFetch([], (u) => (u === zipUrl ? evil : undefined)), delayMs: 0 });
  await assert.rejects(changed.file(zipUrl), /checksum mismatch/);
  const idx = await buildCatalog({ store, fetcher: changed, sources: fixtureSources(), only: ["kenney"] });
  assert.match(idx.refused.find((r) => r.pack === "mini-dungeon")!.reason, /checksum mismatch/);
  assert.ok(idx.cards.some((c) => c.source === "polyhaven"), "other sources keep their cards on a partial rebuild");
  assert.ok(existsSync(join(root, "store", "catalog", "index.json")));
});

test("zip entries cannot escape the pack, and only https downloads run", async () => {
  const bad = Buffer.from(zipSync({ "../evil.txt": new TextEncoder().encode("x") }));
  assert.throws(() => readZip(bad), /escapes/);
  const f = new CachedFetcher({ cacheDir: mkdtempSync(join(tmpdir(), "bp-c-")), fetch: fixtureFetch(), delayMs: 0 });
  await assert.rejects(f.file("http://kenney.nl/x.zip"), /only https/);
  assert.equal(zipLink('<a href="/media/a.zip">x</a>', "https://kenney.nl/assets/a", ["kenney.nl"]), "https://kenney.nl/media/a.zip");
  assert.equal(zipLink('<a href="https://evil.example/a.zip">x</a>', "https://kenney.nl/assets/a", ["kenney.nl"]), undefined);
});

test("Catalog.open reads the stored index; get returns the card", async () => {
  const { store } = await fixtureCatalog();
  const cat = await Catalog.open(store);
  assert.equal(cat.get("kenney/mini-dungeon/barrel")?.name, "barrel");
  assert.deepEqual(cat.sources(), ["ambientcg", "community", "kenney", "polyhaven", "quaternius"]);
  await assert.rejects(Catalog.open(new LocalObjectStore(mkdtempSync(join(tmpdir(), "bp-empty-")))), /no asset catalog/);
});

test("a pack whose licence files disagree, or a local CC-BY pack with no author, is refused; same names in two folders stay two assets", async () => {
  const mk = (files: Record<string, string | Buffer>) => {
    const d = mkdtempSync(join(tmpdir(), "bp-pack-"));
    for (const [p, b] of Object.entries(files)) {
      mkdirSync(join(d, p, ".."), { recursive: true });
      writeFileSync(join(d, p), b);
    }
    return d;
  };
  const glb = readFileSync(join(FIX, "packs/kenney/mini-dungeon/Models/GLB format/barrel.glb"));
  const mixed = mk({ "License.txt": "CC0 1.0", "extra/LICENSE": "CC BY-SA 4.0", "a.glb": glb, "extra/b.glb": glb });
  const noAuthor = mk({ "LICENSE.txt": "CC-BY 4.0", "a.png": readFileSync(join(FIX, "packs/community/cc-by-pack/lantern.png")) });
  const twins = mk({ "License.txt": "CC0 1.0", "dungeon/barrel.glb": glb, "castle/barrel.glb": glb, "Models/GLB format/crate.glb": glb, "Models/OBJ format/crate.obj": "o crate\n" });
  const root = mkdtempSync(join(tmpdir(), "bp-cat-"));
  const store = new LocalObjectStore(join(root, "s"));
  const fetcher = new CachedFetcher({ cacheDir: join(root, "c"), fetch: fixtureFetch(), delayMs: 0 });
  const idx = await buildCatalog({ store, fetcher, sources: { local: [{ source: "community", dir: mixed, pack: "mixed" }, { source: "community", dir: noAuthor, pack: "no-author" }, { source: "community", dir: twins, pack: "twins", author: "Ada" }] } });
  const why = Object.fromEntries(idx.refused.map((r) => [r.pack, r.reason]));
  assert.match(why.mixed, /share-alike/);
  assert.match(why["no-author"], /no author/);
  assert.deepEqual(idx.cards.map((c) => c.id).sort(), ["community/twins/barrel", "community/twins/barrel-2", "community/twins/crate"]);
  assert.deepEqual(idx.cards.find((c) => c.id === "community/twins/crate")!.formats, ["glb", "obj"], "format folders still group one model");
});

test("downloads must stay on https through redirects, are capped while streaming, and a sources.json pin wins", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-f-"));
  const redirected = (async () => {
    const r = new Response("x", { status: 200 });
    Object.defineProperty(r, "url", { value: "http://kenney.nl/x.zip" });
    return r;
  }) as unknown as typeof fetch;
  await assert.rejects(new CachedFetcher({ cacheDir: dir, fetch: redirected, delayMs: 0 }).file("https://kenney.nl/x.zip"), /off https/);
  const big = (async () => new Response(new Uint8Array(2048), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(new CachedFetcher({ cacheDir: dir, fetch: big, delayMs: 0, maxBytes: 1024 }).file("https://kenney.nl/big.zip"), /limit/);
  const one = (async () => new Response("one", { status: 200 })) as unknown as typeof fetch;
  const f = new CachedFetcher({ cacheDir: dir, fetch: one, delayMs: 0 });
  await f.file("https://kenney.nl/a.zip");
  await assert.rejects(f.file("https://kenney.nl/a.zip", sha256("two")), /checksum mismatch/, "the given pin is checked, not the old one");
  assert.ok((await f.file("https://kenney.nl/a.zip", sha256("one"))).equals(Buffer.from("one")));
});
