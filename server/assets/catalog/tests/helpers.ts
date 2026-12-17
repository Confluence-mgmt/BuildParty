// Fixture network for the catalog tests: answers the real source URLs
// (Kenney and Quaternius pages and zips, Poly Haven and ambientCG APIs and
// files) from the committed fixture packs, so the real adapters run with no
// network at all. Records every request with its User-Agent.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { LocalObjectStore } from "../../../gamestore/src/objects.ts";
import { CachedFetcher } from "../fetcher.ts";
import { buildCatalog, type SourcesConfig } from "../mirror.ts";
import { readDir } from "../pack.ts";

export const FIX = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

export interface Seen {
  url: string;
  ua: string | null;
}

/** Zip a fixture pack folder inside one top folder, as the sites ship them. */
export function zipPack(dir: string, top: string): Buffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [p, b] of readDir(dir)) entries[`${top}/${p}`] = new Uint8Array(b);
  return Buffer.from(zipSync(entries, { mtime: new Date("2026-01-01T00:00:00Z") }));
}

export function fixtureFetch(seen: Seen[] = [], override: (url: string) => Buffer | undefined = () => undefined): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const h = new Headers(init?.headers);
    seen.push({ url, ua: h.get("user-agent") });
    const body = override(url) ?? answer(url);
    if (!body) return new Response("not found", { status: 404 });
    return new Response(new Uint8Array(body), { status: 200 });
  }) as typeof fetch;
}

function answer(url: string): Buffer | undefined {
  const u = new URL(url);
  const file = (p: string) => (existsSync(p) ? readFileSync(p) : undefined);
  if (u.hostname === "kenney.nl") {
    const m = u.pathname.match(/^\/assets\/([a-z0-9-]+)$/);
    if (m) return Buffer.from(`<html><a class="button" href="/media/pages/assets/${m[1]}/f00d/kenney_${m[1]}.zip">Download</a></html>`);
    const z = u.pathname.match(/kenney_([a-z0-9-]+)\.zip$/);
    if (z && existsSync(join(FIX, "packs/kenney", z[1]))) return zipPack(join(FIX, "packs/kenney", z[1]), `kenney_${z[1]}`);
  }
  if (u.hostname === "quaternius.com") {
    const m = u.pathname.match(/^\/packs\/([a-z0-9-]+)\.html$/);
    if (m) return Buffer.from(`<a href="https://quaternius.com/downloads/${m[1]}.zip">Download</a><a href="https://elsewhere.example/x.zip">mirror</a>`);
    const z = u.pathname.match(/^\/downloads\/([a-z0-9-]+)\.zip$/);
    if (z && existsSync(join(FIX, "packs/quaternius", z[1]))) return zipPack(join(FIX, "packs/quaternius", z[1]), z[1]);
  }
  if (u.hostname === "api.polyhaven.com") {
    if (u.pathname === "/assets") return file(join(FIX, "polyhaven/api/assets.json"));
    const m = u.pathname.match(/^\/files\/([a-z0-9_]+)$/);
    if (m) return file(join(FIX, "polyhaven/api/files", `${m[1]}.json`));
  }
  if (u.hostname === "dl.polyhaven.org") return file(join(FIX, "polyhaven/dl", u.pathname.replace("/file/ph-assets/", "")));
  if (u.hostname === "ambientcg.com") {
    if (u.pathname === "/api/v3/assets") return file(join(FIX, "ambientcg/api/assets.json"));
    if (u.pathname === "/get") return file(join(FIX, "ambientcg/dl", u.searchParams.get("file") ?? ""));
  }
  return undefined;
}

/** The fixture stand-in for catalog/sources.json. */
export function fixtureSources(extraLocal: SourcesConfig["local"] = []): SourcesConfig {
  return {
    kenney: {
      source: "kenney",
      author: "Kenney",
      licence: "CC0 1.0 Universal",
      hosts: ["kenney.nl"],
      packs: [
        { pack: "mini-dungeon", title: "Mini Dungeon", page: "https://kenney.nl/assets/mini-dungeon", styleTags: ["low-poly", "3d", "dungeon"] },
        { pack: "pixel-platformer-mini", title: "Pixel Platformer Mini", page: "https://kenney.nl/assets/pixel-platformer-mini", styleTags: ["pixel-art", "2d", "platformer"] },
      ],
    },
    quaternius: {
      source: "quaternius",
      author: "Quaternius",
      licence: "CC0 1.0 Universal",
      hosts: ["quaternius.com"],
      packs: [
        { pack: "monsters-mini", title: "Monsters Mini", page: "https://quaternius.com/packs/monsters-mini.html", styleTags: ["low-poly", "3d", "characters"] },
        { pack: "missing", title: "Missing", page: "https://quaternius.com/packs/missing.html" },
      ],
    },
    polyhaven: { limit: 10 },
    ambientcg: { limit: 10 },
    local: [
      { source: "community", dir: join(FIX, "packs/community/nc-pack") },
      { source: "community", dir: join(FIX, "packs/community/sa-pack") },
      { source: "community", dir: join(FIX, "packs/community/no-licence-pack") },
      { source: "community", dir: join(FIX, "packs/community/cc-by-pack"), page: "https://example.org/cc-by-pack", title: "CC-BY pack" },
      ...extraLocal,
    ],
  };
}

export async function fixtureCatalog(o: { extraLocal?: SourcesConfig["local"]; seen?: Seen[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bp-catalog-"));
  const store = new LocalObjectStore(join(root, "store"));
  const fetcher = new CachedFetcher({ cacheDir: join(root, "cache"), fetch: fixtureFetch(o.seen), delayMs: 0 });
  const index = await buildCatalog({ store, fetcher, sources: fixtureSources(o.extraLocal), now: () => new Date("2026-12-17T00:00:00Z") });
  return { root, store, fetcher, index };
}
