// UI-8: what the Party Room's asset browser reads (a grid with filters for
// kind, style and licence, plus search through T-52's keyword search) and the
// task text "change these things" sends to the Asset Scout. Keyword search
// only: browsing costs $0 and is the same every time.
import type { Catalog } from "../catalog/catalog.ts";
import type { AssetCard, CatalogKind } from "../catalog/types.ts";
import { ASSET_KINDS } from "../catalog/types.ts";
import { MAX_SWAPS, parseHex, toHex, type ColourSwap } from "./recolour.ts";

/** One tile of the grid: what a friend needs to pick, never file keys. */
export interface BrowseItem {
  id: string;
  name: string;
  pack: string;
  source: string;
  kind: CatalogKind;
  tags: string[];
  styleTags: string[];
  /** A remixable (CC0), B needs credit. C never shows (private only). */
  licenceClass: "A" | "B";
  spdx: string;
  author: string;
  credit: string;
  pageUrl: string;
  formats: string[];
  /** The catalog has a preview image (served by the preview route). */
  preview: boolean;
  /** The asset itself is a picture the preview route can show (a PNG sprite or texture). */
  picture: boolean;
  /** A palette remap is possible (PNG sprite, GLB or glTF model). */
  recolourable: boolean;
  triangles?: number;
}

export interface BrowseQuery {
  q?: string;
  kind?: CatalogKind;
  /** Every one of these style tags. */
  style?: string[];
  /** "A" (CC0 only) or both (the default). */
  licence?: ("A" | "B")[];
  limit?: number;
  offset?: number;
}

export interface BrowseResult {
  items: BrowseItem[];
  total: number;
  /** What the filter chips offer, counted over the whole free library. */
  facets: { kinds: { kind: CatalogKind; n: number }[]; styles: { tag: string; n: number }[]; licences: { licence: "A" | "B"; n: number }[] };
}

export const BROWSE_LIMIT = 24;
const FREE: ("A" | "B")[] = ["A", "B"];
/** Style tags that say what an asset looks like (not its kind or genre). */
const NOT_STYLE = new Set(["2d", "3d", "sfx", "ui", "audio"]);

export function isPicture(card: Pick<AssetCard, "formats" | "kind">): boolean {
  return (card.kind === "2d" || card.kind === "texture") && card.formats.some((f) => f === "png");
}

export function isRecolourable(card: Pick<AssetCard, "formats" | "kind">): boolean {
  return (card.kind === "2d" && card.formats.includes("png")) || (card.kind === "3d" && card.formats.some((f) => f === "glb" || f === "gltf"));
}

export function browseItem(c: AssetCard): BrowseItem {
  return {
    id: c.id,
    name: c.name,
    pack: c.pack,
    source: c.source,
    kind: c.kind,
    tags: c.tags.slice(0, 8),
    styleTags: c.styleTags.filter((t) => !NOT_STYLE.has(t)),
    licenceClass: c.licenceClass === "B" ? "B" : "A",
    spdx: c.spdx,
    author: c.author,
    credit: c.credit,
    pageUrl: c.pageUrl,
    formats: c.formats,
    preview: !!c.preview,
    picture: isPicture(c),
    recolourable: isRecolourable(c),
    ...(c.size?.triangles ? { triangles: c.size.triangles } : {}),
  };
}

/** Parses the browse route's query string (unknown values are dropped, never errors). */
export function parseBrowseQuery(q: Record<string, unknown>): BrowseQuery {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const str = (v: unknown, n: number) => (typeof one(v) === "string" ? String(one(v)).trim().slice(0, n) : "");
  const kind = str(q.kind, 10) as CatalogKind;
  const style = str(q.style, 200)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9-]{1,40}$/.test(s))
    .slice(0, 4);
  const lic = str(q.licence, 10).toUpperCase();
  const num = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Number(str(v, 6));
    return Number.isInteger(n) && n >= lo && n <= hi ? n : d;
  };
  return {
    ...(str(q.q, 120) ? { q: str(q.q, 120) } : {}),
    ...((ASSET_KINDS as readonly string[]).includes(kind) ? { kind } : {}),
    ...(style.length ? { style } : {}),
    ...(lic === "A" ? { licence: ["A" as const] } : {}),
    limit: num(q.limit, 1, 48, BROWSE_LIMIT),
    offset: num(q.offset, 0, 5000, 0),
  };
}

export function browse(catalog: Catalog, query: BrowseQuery = {}): BrowseResult {
  const licence = query.licence ?? FREE;
  const hits = catalog.keywordSearch(query.q ?? "", { ...(query.kind ? { kind: query.kind } : {}), ...(query.style ? { style: query.style } : {}), licence });
  const limit = Math.min(query.limit ?? BROWSE_LIMIT, 48);
  const offset = query.offset ?? 0;
  const all = catalog.filter({ licence: FREE });
  const count = <K extends string>(keys: K[]) => {
    const m = new Map<K, number>();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  return {
    items: hits.slice(offset, offset + limit).map((h) => browseItem(h.card)),
    total: hits.length,
    facets: {
      kinds: count(all.map((c) => c.kind)).map(([kind, n]) => ({ kind, n })),
      styles: count(all.flatMap((c) => c.styleTags.filter((t) => !NOT_STYLE.has(t))))
        .slice(0, 12)
        .map(([tag, n]) => ({ tag, n })),
      licences: count(all.map((c) => (c.licenceClass === "B" ? "B" : "A") as "A" | "B")).map(([licence, n]) => ({ licence, n })),
    },
  };
}

// ------------------------------------------------------------ change these things

/**
 * What a friend asks the Asset Scout to do with a pinned asset:
 * - recolour: a palette remap (2D) or material colours (3D), deterministic;
 * - swap: use another library asset in its place;
 * - edit: a reference-based edit through the image router. Only when an image
 *   generation key exists (none does now: it is refused, never silently spent).
 */
export type AssetChange =
  | { type: "recolour"; swaps: ColourSwap[] }
  | { type: "swap"; to: string }
  | { type: "edit"; prompt: string };

export const CHANGE_NOTE_MAX = 300;

/** True when the image router has a key for a reference-based edit (OPENAI_API_KEY or FAL_KEY). */
export function editAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.OPENAI_API_KEY || env.FAL_KEY);
}

/** Validates a change against the catalog; returns the clean change or a friendly reason. */
export function checkChange(catalog: Pick<Catalog, "get">, id: string, raw: unknown, env: NodeJS.ProcessEnv = process.env): { ok: true; change: AssetChange; card: AssetCard; to?: AssetCard } | { ok: false; error: string } {
  const card = catalog.get(id);
  if (!card || (card.licenceClass !== "A" && card.licenceClass !== "B")) return { ok: false, error: "that asset is not in the free library" };
  const c = (raw ?? {}) as Record<string, unknown>;
  if (c.type === "recolour") {
    if (!isRecolourable(card)) return { ok: false, error: `${card.name} can't be recoloured (PNG sprites and GLB or glTF models only)` };
    const swaps = Array.isArray(c.swaps) ? c.swaps : [];
    if (swaps.length === 0 || swaps.length > MAX_SWAPS) return { ok: false, error: `pick 1 to ${MAX_SWAPS} colours to change` };
    try {
      const clean = swaps.map((s) => {
        const o = (s ?? {}) as Record<string, unknown>;
        return { from: toHex(parseHex(String(o.from ?? ""))), to: toHex(parseHex(String(o.to ?? ""))) };
      });
      if (clean.every((s) => s.from === s.to)) return { ok: false, error: "pick a new colour for at least one" };
      return { ok: true, change: { type: "recolour", swaps: clean.filter((s) => s.from !== s.to) }, card };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  if (c.type === "swap") {
    const to = catalog.get(String(c.to ?? ""));
    if (!to || (to.licenceClass !== "A" && to.licenceClass !== "B")) return { ok: false, error: "pick another asset from the free library to swap in" };
    if (to.id === card.id) return { ok: false, error: "pick a different asset to swap in" };
    return { ok: true, change: { type: "swap", to: to.id }, card, to };
  }
  if (c.type === "edit") {
    if (!editAvailable(env)) return { ok: false, error: "edits from a reference need an image generation key, and this party has none: recolour or swap it instead" };
    const prompt = String(c.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, CHANGE_NOTE_MAX);
    if (prompt.length < 3) return { ok: false, error: "say what to change" };
    return { ok: true, change: { type: "edit", prompt }, card };
  }
  return { ok: false, error: "pick a change: recolour, swap or edit" };
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * The task the Asset Scout gets (T-53's role picks it: "a new or different
 * sprite, model ... or look of an object"). Names the library ids and the
 * exact tool call, so a recolour is the same every time.
 */
export function changeTask(card: AssetCard, change: AssetChange, to?: AssetCard, note?: string): string {
  const what = `${card.name} (library asset ${card.id}, ${card.spdx})`;
  const extra = note && oneLine(note) ? ` Friend's note: ${oneLine(note).slice(0, CHANGE_NOTE_MAX)}.` : "";
  if (change.type === "recolour") {
    const pairs = change.swaps.map((s) => `${s.from} to ${s.to}`).join(", ");
    const how = card.kind === "3d" ? "new material colours" : "a palette remap";
    return oneLine(
      `Change the look of ${what}: recolour it (${how}) ${pairs}. Import it if the game doesn't have it, call the assets recolour tool with exactly these swaps, and use the recoloured copy wherever ${card.name} appears in the game.${extra}`,
    );
  }
  if (change.type === "swap") {
    return oneLine(`Swap ${what} for ${to?.name ?? change.to} (library asset ${change.to}): import it with the asset tools and put it where ${card.name} is used, at the same size and with the same collision.${extra}`);
  }
  return oneLine(`Edit the look of ${what} from a reference: ${change.prompt}. Generate it through the asset router with ${card.name} as the reference, then use it where ${card.name} appears.${extra}`);
}

/** The Board card's one line for a pinned asset. */
export function pinLine(card: AssetCard): string {
  const kind = card.kind === "3d" ? "3D model" : card.kind === "2d" ? "sprite" : card.kind;
  const lic = card.licenceClass === "A" ? "free to remix (CC0)" : `free with credit (${card.spdx})`;
  return oneLine(`Start from this ${kind}: ${card.name} from ${card.pack} by ${card.author}, ${lic}.`).slice(0, 280);
}
