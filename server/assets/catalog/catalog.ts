// The catalog as agents read it: cards from the ObjectStore index, keyword
// search with filters, get by id, and file bytes for import.
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import { readIndex } from "./mirror.ts";
import { words } from "./pack.ts";
import type { AssetCard, CatalogIndex, CatalogKind, LicenceClass, SourceId } from "./types.ts";

export interface SearchFilters {
  kind?: CatalogKind | CatalogKind[];
  source?: SourceId | SourceId[];
  /** Allowed licence classes; default A and B (C only on request, for private games). */
  licence?: Exclude<LicenceClass, "X">[];
  /** Every one of these style tags (e.g. "pixel-art", "low-poly"). */
  style?: string[];
  /** Any of these formats ("glb", "png", "ogg"). */
  format?: string[];
  /** Results to return (default 12, max 50). */
  limit?: number;
}

/** Plain synonyms players and buddies use; the model adds more when it is on. */
const SYNONYMS: Record<string, string[]> = {
  sound: ["audio", "sfx"],
  sfx: ["sound", "audio"],
  music: ["audio", "loop"],
  character: ["hero", "player", "monster", "people"],
  enemy: ["monster", "creature", "slime"],
  monster: ["enemy", "creature"],
  box: ["crate", "chest"],
  crate: ["box"],
  chest: ["box", "treasure"],
  tree: ["nature", "plant"],
  ground: ["terrain", "floor", "grass"],
  floor: ["ground", "tile"],
  wall: ["bricks", "stone"],
  brick: ["bricks", "wall"],
  coin: ["pickup", "gold"],
  rock: ["stone", "stones", "rocky"],
  button: ["ui"],
};

const KIND_WORDS: Record<string, CatalogKind> = { sound: "audio", sounds: "audio", sfx: "audio", audio: "audio", music: "audio", model: "3d", "3d": "3d", mesh: "3d", sprite: "2d", sprites: "2d", "2d": "2d", texture: "texture", material: "texture", font: "font" };

const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const arr = <T>(v: T | T[] | undefined): T[] | undefined => (v === undefined ? undefined : Array.isArray(v) ? v : [v]);

export interface Scored {
  card: AssetCard;
  score: number;
}

export class Catalog {
  private byId: Map<string, AssetCard>;
  constructor(
    readonly index: CatalogIndex,
    readonly store?: ObjectStore,
  ) {
    this.byId = new Map(index.cards.map((c) => [c.id, c]));
  }

  static async open(store: ObjectStore): Promise<Catalog> {
    const idx = await readIndex(store);
    if (!idx) throw new Error(`no asset catalog in ${store.describe} (build it: npm run catalog -- build)`);
    return new Catalog(idx, store);
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: string): AssetCard | undefined {
    return this.byId.get(id);
  }

  sources(): string[] {
    return [...new Set(this.index.cards.map((c) => c.source))].sort();
  }

  async bytes(key: string): Promise<Buffer> {
    if (!this.store) throw new Error("catalog has no object store");
    const b = await this.store.get(key);
    if (!b) throw new Error(`catalog file missing: ${key}`);
    return b;
  }

  filter(f: SearchFilters = {}): AssetCard[] {
    const kinds = arr(f.kind);
    const sources = arr(f.source);
    const lic = f.licence ?? ["A", "B"];
    return this.index.cards.filter(
      (c) =>
        lic.includes(c.licenceClass) &&
        (!kinds || kinds.includes(c.kind)) &&
        (!sources || sources.includes(c.source)) &&
        (!f.style || f.style.every((s) => c.styleTags.includes(s) || c.tags.includes(s))) &&
        (!f.format || f.format.some((x) => c.formats.includes(x))),
    );
  }

  /** Keyword score: name 3, tags 2, style 2, pack 1; extra terms count half. */
  keywordSearch(query: string, f: SearchFilters = {}, extra: string[] = []): Scored[] {
    const q = words(query).map(stem);
    const kindHint = words(query).map((w) => KIND_WORDS[w]).find(Boolean);
    const expanded = [...new Set([...q.flatMap((w) => SYNONYMS[w] ?? []), ...extra.flatMap((e) => words(e))].map(stem))].filter((w) => !q.includes(w));
    const out: Scored[] = [];
    for (const card of this.filter(f)) {
      const name = new Set(words(card.name).map(stem));
      const tags = new Set(card.tags.map(stem));
      const style = new Set(card.styleTags.flatMap((s) => words(s)).map(stem));
      const pack = new Set(words(card.pack).map(stem));
      const hit = (w: string) => (name.has(w) ? 3 : 0) + (tags.has(w) ? 2 : 0) + (style.has(w) ? 2 : 0) + (pack.has(w) ? 1 : 0);
      let score = q.reduce((s, w) => s + hit(w), 0) + expanded.reduce((s, w) => s + hit(w) / 2, 0);
      if (score > 0 && kindHint && card.kind === kindHint) score += 1;
      if (score === 0 && q.length === 0) score = 0.1; // empty query: browse by filters
      if (score > 0) out.push({ card, score });
    }
    return out.sort((a, b) => b.score - a.score || a.card.id.localeCompare(b.card.id));
  }
}
