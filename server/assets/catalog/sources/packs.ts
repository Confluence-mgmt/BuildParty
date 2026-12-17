// Pack sources: Kenney and Quaternius publish CC0 packs as zip downloads on
// their own sites, with no API. The mirror opens each pack's page, takes the
// zip link from it (or the pinned `download` URL), downloads it once through
// the cache, checks its sha256 pin, and indexes it.
import type { ObjectStore } from "../../../gamestore/src/objects.ts";
import type { CachedFetcher } from "../fetcher.ts";
import { indexPack, readZip, type PackMeta, type PackResult } from "../pack.ts";
import type { SourceId } from "../types.ts";

export interface PackSpec {
  pack: string;
  title: string;
  page: string;
  /** Direct zip URL; found on the page when missing. */
  download?: string;
  sha256?: string;
  styleTags?: string[];
}

export interface PackSourceConfig {
  source: SourceId;
  author: string;
  /** What the site states for every pack (checked on the site, see docs/decisions/0052). */
  licence: string;
  /** Hosts zip links may point at. */
  hosts: string[];
  packs: PackSpec[];
}

/** First .zip link on the page whose host is allowed. */
export function zipLink(html: string, page: string, hosts: string[]): string | undefined {
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+\.zip(?:\?[^"']*)?)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&"), page);
      if (u.protocol === "https:" && hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return u.href;
    } catch {
      /* not a URL */
    }
  }
  return undefined;
}

export async function mirrorPacks(cfg: PackSourceConfig, fetcher: CachedFetcher, store: ObjectStore, only?: (pack: string) => boolean): Promise<{ pack: string; result: PackResult }[]> {
  const out: { pack: string; result: PackResult }[] = [];
  for (const p of cfg.packs) {
    if (only && !only(p.pack)) continue;
    try {
      const url = p.download ?? zipLink(await fetcher.text(p.page), p.page, cfg.hosts);
      if (!url) {
        out.push({ pack: p.pack, result: { cards: [], refused: `no zip link found on ${p.page}` } });
        continue;
      }
      const files = readZip(await fetcher.file(url, p.sha256));
      const meta: PackMeta = { source: cfg.source, pack: p.pack, title: p.title, pageUrl: p.page, author: cfg.author, licence: cfg.licence, styleTags: p.styleTags };
      out.push({ pack: p.pack, result: await indexPack(files, meta, store) });
    } catch (e) {
      out.push({ pack: p.pack, result: { cards: [], refused: `download failed: ${(e as Error).message.slice(0, 200)}` } });
    }
  }
  return out;
}
