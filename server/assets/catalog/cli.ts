// npm run catalog -- build [--only kenney,polyhaven] [--store <dir>] [--cache <dir>]
// npm run catalog -- search "<words>" [--kind 3d]
// npm run catalog -- stats
// Builds the catalog from catalog/sources.json into the local ObjectStore
// (BP_ASSET_CATALOG_DIR, default <repo>/data/asset-catalog, git-ignored), downloads cached under
// --cache (default <store>/../asset-cache) and pinned in the committed
// server/assets/catalog/catalog.lock.json (commit it after a real mirror).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LocalObjectStore } from "../../gamestore/src/objects.ts";
import { Catalog } from "./catalog.ts";
import { CachedFetcher } from "./fetcher.ts";
import { buildCatalog, type SourcesConfig } from "./mirror.ts";
import { search } from "../tools/search.ts";
import type { CatalogKind } from "./types.ts";

const args = process.argv.slice(2);
const flag = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const storeDir = flag("store") ?? process.env.BP_ASSET_CATALOG_DIR ?? join(REPO, "data/asset-catalog");
const store = new LocalObjectStore(storeDir);

async function main() {
  const cmd = args[0];
  if (cmd === "build") {
    const sources = JSON.parse(readFileSync(flag("sources") ?? join(dirname(fileURLToPath(import.meta.url)), "sources.json"), "utf8")) as SourcesConfig;
    // Pins live in the repo (catalog.lock.json, committed), so every machine checks the same bytes.
    const fetcher = new CachedFetcher({ cacheDir: flag("cache") ?? join(storeDir, "..", "asset-cache"), lockFile: flag("lock") ?? join(dirname(fileURLToPath(import.meta.url)), "catalog.lock.json"), log: (l) => console.error(l) });
    const idx = await buildCatalog({ store, fetcher, sources, only: flag("only")?.split(","), log: (l) => console.error(l) });
    console.log(JSON.stringify({ cards: idx.cards.length, refused: idx.refused.length, sources: [...new Set(idx.cards.map((c) => c.source))] }));
  } else if (cmd === "search") {
    const cat = await Catalog.open(store);
    console.log(JSON.stringify(await search(cat, args[1] ?? "", { kind: flag("kind") as CatalogKind | undefined }), null, 2));
  } else if (cmd === "stats") {
    const cat = await Catalog.open(store);
    const by: Record<string, number> = {};
    for (const c of cat.index.cards) by[`${c.source} ${c.kind} ${c.licenceClass}`] = (by[`${c.source} ${c.kind} ${c.licenceClass}`] ?? 0) + 1;
    console.log(JSON.stringify({ builtAt: cat.index.builtAt, total: cat.size, by, refused: cat.index.refused }, null, 2));
  } else {
    console.error('usage: catalog build [--only kenney,polyhaven] | search "<words>" [--kind 3d] | stats');
    process.exit(2);
  }
}
await main();
