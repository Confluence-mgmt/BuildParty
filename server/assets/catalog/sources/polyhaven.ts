// Poly Haven (polyhaven.com): CC0 models and textures through its free public
// API (api.polyhaven.com, GET /assets and GET /files/{id}). The API's terms
// (polyhaven.com/our-api, checked 2026-12-17): free incl. commercial use, a
// unique User-Agent on every request, and live API users must make clear the
// assets came from Poly Haven. We mirror the 1k glTF of each model and the
// 1k PNG maps of each texture. HDRIs are skipped for now (2D-first kits).
import type { ObjectStore } from "../../../gamestore/src/objects.ts";
import type { CachedFetcher } from "../fetcher.ts";
import { indexPack, slug, type PackFiles, type PackResult } from "../pack.ts";
import type { AssetCard } from "../types.ts";

export const POLYHAVEN_API = "https://api.polyhaven.com";
export const POLYHAVEN_ATTRIBUTION = "Assets from Poly Haven (polyhaven.com), CC0";

interface PhAsset {
  name: string;
  type: number;
  authors?: Record<string, string>;
  categories?: string[];
  tags?: string[];
  polycount?: number;
  thumbnail_url?: string;
}
interface PhFile {
  url: string;
  size?: number;
  md5?: string;
  include?: Record<string, PhFile>;
}
type PhFiles = Record<string, Record<string, Record<string, PhFile>>>;

const TEXTURE_MAPS = ["Diffuse", "nor_gl", "Rough", "AO", "Displacement", "arm"];

export async function mirrorPolyHaven(fetcher: CachedFetcher, store: ObjectStore, o: { limit?: number; api?: string; resolution?: string } = {}): Promise<{ pack: string; result: PackResult }[]> {
  const api = o.api ?? POLYHAVEN_API;
  const res = o.resolution ?? "1k";
  const all = await fetcher.json<Record<string, PhAsset>>(`${api}/assets?type=all`);
  const out: { pack: string; result: PackResult }[] = [];
  const ids = Object.keys(all)
    .filter((id) => all[id].type === 1 || all[id].type === 2)
    .sort()
    .slice(0, o.limit ?? 200);
  for (const id of ids) {
    const a = all[id];
    try {
      const fl = await fetcher.json<PhFiles>(`${api}/files/${encodeURIComponent(id)}`);
      const files: PackFiles = new Map();
      if (a.type === 2) {
        const g = fl.gltf?.[res]?.gltf;
        if (!g) throw new Error(`no ${res} glTF`);
        files.set(`${id}.gltf`, await fetcher.file(g.url));
        for (const [rel, f] of Object.entries(g.include ?? {})) files.set(rel, await fetcher.file(f.url));
      } else {
        for (const m of TEXTURE_MAPS) {
          const f = fl[m]?.[res]?.png;
          if (f) files.set(`${id}_${slug(m)}.png`, await fetcher.file(f.url));
        }
        if (files.size === 0) throw new Error(`no ${res} PNG maps`);
      }
      const author = Object.keys(a.authors ?? {}).join(", ") || "Poly Haven";
      const r = await indexPack(files, { source: "polyhaven", pack: slug(id), title: a.name, pageUrl: `https://polyhaven.com/a/${id}`, author, licence: "CC0", imageKind: "texture", attribution: POLYHAVEN_ATTRIBUTION }, store);
      out.push({ pack: slug(id), result: { ...r, cards: a.type === 1 ? mergeMaps(r.cards, a, id) : r.cards.map((c) => enrich(c, a)) } });
    } catch (e) {
      out.push({ pack: slug(id), result: { cards: [], refused: `skipped: ${(e as Error).message.slice(0, 200)}` } });
    }
  }
  return out;
}

function enrich(c: AssetCard, a: PhAsset): AssetCard {
  return { ...c, name: a.name, tags: [...new Set([...(a.tags ?? []), ...(a.categories ?? []), ...c.tags])].slice(0, 16), styleTags: ["realistic", "pbr"], ...(a.polycount && c.size ? { size: { ...c.size, triangles: c.size.triangles ?? a.polycount } } : {}) };
}

/** A texture is one asset with several maps: fold the per-map cards into one. */
function mergeMaps(cards: AssetCard[], a: PhAsset, id: string): AssetCard[] {
  if (cards.length === 0) return cards;
  const first = cards.find((c) => /diffuse/.test(c.id)) ?? cards[0];
  const files = cards.flatMap((c) => c.files.map((f) => (c === first ? f : { ...f, dependency: true })));
  return [enrich({ ...first, id: `polyhaven/${slug(id)}/${slug(id)}`, files, size: { ...first.size!, bytes: files.reduce((s, f) => s + f.bytes, 0) } }, a)];
}
