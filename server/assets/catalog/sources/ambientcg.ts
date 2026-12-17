// ambientCG (ambientcg.com): CC0 PBR materials through its public API v3
// (GET /api/v3/assets with type, limit, offset, include; docs.ambientcg.com,
// checked 2026-12-17). Each material is a zip of maps; we take the 1K-PNG
// download and keep its maps as one texture asset.
import type { ObjectStore } from "../../../gamestore/src/objects.ts";
import type { CachedFetcher } from "../fetcher.ts";
import { indexPack, readZip, slug, type PackResult } from "../pack.ts";
import type { AssetCard } from "../types.ts";

export const AMBIENTCG_API = "https://ambientcg.com/api/v3";

interface AcgAsset {
  id: string;
  title?: string;
  type?: string;
  url?: string;
  tags?: string[];
  thumbnails?: Record<string, string>;
  downloads?: { attribute: string; extension?: string; url: string; size?: number }[];
}

export async function mirrorAmbientCG(fetcher: CachedFetcher, store: ObjectStore, o: { limit?: number; api?: string; attribute?: string } = {}): Promise<{ pack: string; result: PackResult }[]> {
  const api = o.api ?? AMBIENTCG_API;
  const want = o.attribute ?? "1K-PNG";
  const list = await fetcher.json<{ foundAssets?: AcgAsset[] }>(`${api}/assets?type=material&sort=popular&limit=${Math.min(500, o.limit ?? 100)}&include=title,url,tags,thumbnails,downloads`);
  const out: { pack: string; result: PackResult }[] = [];
  for (const a of list.foundAssets ?? []) {
    const pack = slug(a.id);
    try {
      const d = a.downloads?.find((x) => x.attribute === want);
      if (!d) throw new Error(`no ${want} download`);
      const files = readZip(await fetcher.file(d.url));
      const r = await indexPack(files, { source: "ambientcg", pack, title: a.title ?? a.id, pageUrl: a.url ?? `https://ambientcg.com/a/${a.id}`, author: "ambientCG", licence: "CC0", imageKind: "texture" }, store);
      out.push({ pack, result: { ...r, cards: fold(r.cards, a, pack) } });
    } catch (e) {
      out.push({ pack, result: { cards: [], refused: `skipped: ${(e as Error).message.slice(0, 200)}` } });
    }
  }
  return out;
}

function fold(cards: AssetCard[], a: AcgAsset, pack: string): AssetCard[] {
  if (cards.length === 0) return cards;
  const first = cards.find((c) => /color|albedo|diffuse/.test(c.id)) ?? cards[0];
  const files = cards.flatMap((c) => c.files.map((f) => (c === first ? f : { ...f, dependency: true })));
  return [{ ...first, id: `ambientcg/${pack}/${pack}`, name: a.title ?? a.id, files, tags: [...new Set([...(a.tags ?? []), ...first.tags])].slice(0, 16), styleTags: ["realistic", "pbr"], size: { ...first.size!, bytes: files.reduce((s, f) => s + f.bytes, 0) } }];
}
