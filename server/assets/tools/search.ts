// assets.search: keyword search over the catalog, plus Haiku query
// expansion and re-rank when a model is on (Claude only, no embedding
// vendor). With no key, or BUILDPARTY_MODELS not "live", search is keyword
// only and costs nothing.
import type { Catalog, SearchFilters } from "../catalog/catalog.ts";
import type { AssetCard } from "../catalog/types.ts";

export const SEARCH_MODEL = "claude-haiku-5-5";

export interface SearchModel {
  /** A few extra search words for the query ("enemy" -> slime, monster). */
  expand(query: string): Promise<string[]>;
  /** Candidate ids, best first, for the query. */
  rerank(query: string, candidates: Pick<AssetCard, "id" | "name" | "kind" | "tags" | "styleTags">[]): Promise<string[]>;
}

export interface SearchHit {
  id: string;
  name: string;
  kind: AssetCard["kind"];
  source: AssetCard["source"];
  pack: string;
  licenceClass: AssetCard["licenceClass"];
  spdx: string;
  credit: string;
  formats: string[];
  tags: string[];
  styleTags: string[];
  preview?: string;
  size?: AssetCard["size"];
  score: number;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  /** "keyword" or "keyword+haiku". */
  ranking: string;
  expandedWith: string[];
  note?: string;
}

const hit = (c: AssetCard, score: number): SearchHit => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  source: c.source,
  pack: c.pack,
  licenceClass: c.licenceClass,
  spdx: c.spdx,
  credit: c.credit,
  formats: c.formats,
  tags: c.tags,
  styleTags: c.styleTags,
  ...(c.preview ? { preview: c.preview } : {}),
  ...(c.size ? { size: c.size } : {}),
  score: Math.round(score * 100) / 100,
});

export async function search(catalog: Catalog, query: string, filters: SearchFilters = {}, o: { model?: SearchModel | null } = {}): Promise<SearchResult> {
  const limit = Math.max(1, Math.min(50, filters.limit ?? 12));
  const model = o.model === undefined ? defaultSearchModel() : o.model;
  const notes: string[] = [];
  let extra: string[] = [];
  if (model) {
    try {
      extra = (await model.expand(query)).filter((w) => typeof w === "string").slice(0, 8);
    } catch (e) {
      notes.push(`expand failed, keyword only: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  let scored = catalog.keywordSearch(query, filters, extra);
  let ranking = "keyword";
  if (model && scored.length > 1) {
    const top = scored.slice(0, 20);
    try {
      const order = await model.rerank(
        query,
        top.map((s) => ({ id: s.card.id, name: s.card.name, kind: s.card.kind, tags: s.card.tags, styleTags: s.card.styleTags })),
      );
      const pos = new Map(order.filter((id) => top.some((s) => s.card.id === id)).map((id, i) => [id, i]));
      const ranked = [...top].sort((a, b) => (pos.get(a.card.id) ?? 99) - (pos.get(b.card.id) ?? 99));
      scored = [...ranked, ...scored.slice(20)];
      ranking = "keyword+haiku";
    } catch (e) {
      notes.push(`re-rank failed, keyword order: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { query, hits: scored.slice(0, limit).map((s) => hit(s.card, s.score)), ranking, expandedWith: extra, ...(notes.length ? { note: notes.join(" | ") } : {}) };
}

/** On only when real models are on (BUILDPARTY_MODELS=live) and a key exists. */
export function defaultSearchModel(): SearchModel | null {
  if (process.env.BUILDPARTY_MODELS !== "live" || !process.env.ANTHROPIC_API_KEY) return null;
  return new HaikuSearchModel({ apiKey: process.env.ANTHROPIC_API_KEY });
}

/** Haiku 5.5 over the Messages API: two tiny JSON calls, a few hundred tokens each. */
export class HaikuSearchModel implements SearchModel {
  constructor(private o: { apiKey: string; model?: string; fetch?: typeof fetch; timeoutMs?: number }) {}

  private async ask(system: string, user: string): Promise<unknown> {
    const res = await (this.o.fetch ?? fetch)("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": this.o.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: this.o.model ?? SEARCH_MODEL, max_tokens: 400, system, messages: [{ role: "user", content: user }] }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`haiku ${res.status}: ${text.slice(0, 200)}`);
    const j = JSON.parse(text) as { content?: { type: string; text?: string }[] };
    const out = j.content?.find((c) => c.type === "text")?.text ?? "";
    const m = out.match(/[[{][\s\S]*[\]}]/);
    if (!m) throw new Error("haiku: no JSON in the answer");
    return JSON.parse(m[0]);
  }

  async expand(query: string): Promise<string[]> {
    const j = await this.ask(
      "You help search a library of free game assets (sprites, 3D models, textures, sounds, fonts). Reply with only a JSON array of up to 6 short search words (synonyms, object names, styles) that would find what the person means. No prose.",
      query,
    );
    return Array.isArray(j) ? j.map(String) : [];
  }

  async rerank(query: string, candidates: Pick<AssetCard, "id" | "name" | "kind" | "tags" | "styleTags">[]): Promise<string[]> {
    const j = await this.ask(
      'You rank free game assets for a request. Reply with only a JSON array of the candidate ids, best match first. Leave out ids that do not fit at all. No prose.',
      JSON.stringify({ request: query, candidates }),
    );
    return Array.isArray(j) ? j.map(String) : [];
  }
}
