// The catalog index builder: mirrors CC0 packs from Kenney, Quaternius,
// Poly Haven and ambientCG (plus local community packs) into the
// ObjectStore, one card per asset, and writes catalog/index.json there.
// Refused packs (licence class X, missing links, failed downloads) are
// listed with the reason instead of failing the build.
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import type { CachedFetcher } from "./fetcher.ts";
import { indexPack, readDir, slug, type PackResult } from "./pack.ts";
import { mirrorAmbientCG } from "./sources/ambientcg.ts";
import { mirrorPacks, type PackSourceConfig } from "./sources/packs.ts";
import { mirrorPolyHaven } from "./sources/polyhaven.ts";
import type { AssetCard, CatalogIndex, SourceId } from "./types.ts";

export const INDEX_KEY = "catalog/index.json";

export interface SourcesConfig {
  kenney?: PackSourceConfig;
  quaternius?: PackSourceConfig;
  polyhaven?: { limit?: number; resolution?: string; api?: string };
  ambientcg?: { limit?: number; attribute?: string; api?: string };
  /** Local pack folders (tests, community packs checked by a person). */
  local?: { source: SourceId; pack?: string; dir: string; title?: string; page?: string; author?: string; licence?: string; styleTags?: string[] }[];
}

export interface BuildOptions {
  store: ObjectStore;
  fetcher: CachedFetcher;
  sources: SourcesConfig;
  /** Only these sources (default all configured). */
  only?: string[];
  now?: () => Date;
  log?: (line: string) => void;
}

export async function buildCatalog(o: BuildOptions): Promise<CatalogIndex> {
  const want = (s: string) => !o.only || o.only.includes(s);
  const log = o.log ?? (() => {});
  const results: { source: string; pack: string; result: PackResult }[] = [];
  const add = (source: string, rs: { pack: string; result: PackResult }[]) => {
    for (const r of rs) {
      results.push({ source, ...r });
      log(`${source}/${r.pack}: ${r.result.refused ? `refused, ${r.result.refused}` : `${r.result.cards.length} assets`}`);
    }
  };
  const s = o.sources;
  if (s.kenney && want("kenney")) add("kenney", await mirrorPacks(s.kenney, o.fetcher, o.store));
  if (s.quaternius && want("quaternius")) add("quaternius", await mirrorPacks(s.quaternius, o.fetcher, o.store));
  if (s.polyhaven && want("polyhaven")) add("polyhaven", await mirrorPolyHaven(o.fetcher, o.store, s.polyhaven));
  if (s.ambientcg && want("ambientcg")) add("ambientcg", await mirrorAmbientCG(o.fetcher, o.store, s.ambientcg));
  for (const l of s.local ?? []) {
    if (!want(l.source)) continue;
    const pack = l.pack ?? slug(l.dir.split("/").filter(Boolean).pop()!);
    const r = await indexPack(readDir(l.dir), { source: l.source, pack, title: l.title ?? pack, pageUrl: l.page ?? `local:${pack}`, author: l.author ?? "unknown", licence: l.licence, styleTags: l.styleTags }, o.store);
    add(l.source, [{ pack, result: r }]);
  }

  const cards = new Map<string, AssetCard>();
  for (const r of results) for (const c of r.result.cards) cards.set(c.id, c);
  const index: CatalogIndex = {
    version: 1,
    builtAt: (o.now?.() ?? new Date()).toISOString(),
    cards: [...cards.values()].sort((a, b) => a.id.localeCompare(b.id)),
    refused: results.filter((r) => r.result.refused).map((r) => ({ source: r.source, pack: r.pack, reason: r.result.refused! })),
  };
  // Merge with what is already mirrored: a source not rebuilt this time keeps its cards.
  const old = await readIndex(o.store);
  if (old && o.only) {
    const rebuilt = new Set(results.map((r) => r.source));
    index.cards = [...old.cards.filter((c) => !rebuilt.has(c.source)), ...index.cards].sort((a, b) => a.id.localeCompare(b.id));
    index.refused = [...old.refused.filter((r) => !rebuilt.has(r.source)), ...index.refused];
  }
  await o.store.put(INDEX_KEY, Buffer.from(JSON.stringify(index, null, 1) + "\n"));
  return index;
}

export async function readIndex(store: ObjectStore): Promise<CatalogIndex | undefined> {
  const b = await store.get(INDEX_KEY);
  if (!b) return undefined;
  const j = JSON.parse(b.toString("utf8")) as CatalogIndex;
  if (j.version !== 1 || !Array.isArray(j.cards)) throw new Error(`${INDEX_KEY}: not a version 1 catalog`);
  return j;
}
