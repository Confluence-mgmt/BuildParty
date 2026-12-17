import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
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
import { fixtureCatalog, fixtureFetch, fixtureSources, type Seen } from "./helpers.ts";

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
