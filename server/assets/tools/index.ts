// The asset tools agents call (Summer's shape: search, get, import), as
// plain functions plus a tool spec. T-54b / T-53 register them with the
// worker runtime; nothing here touches it.
import { fileURLToPath } from "node:url";
import { LocalObjectStore, type ObjectStore } from "../../gamestore/src/objects.ts";
import { Catalog, type SearchFilters } from "../catalog/catalog.ts";
import type { AssetCard } from "../catalog/types.ts";
import { credits, type CreditsData } from "./credits.ts";
import { importAsset, type GameUse, type ImportResult } from "./import.ts";
import { search, type SearchModel, type SearchResult } from "./search.ts";

export { credits, writeCredits, creditsPath, type CreditsData } from "./credits.ts";
export { creditsFromManifest, creditsFromLines, creditsMarkdown, libraryLines, type CreditLine } from "./credit-lines.ts";
export { importAsset, licenceAllows, ImportRefused, STRICTEST, type GameUse, type ImportResult } from "./import.ts";
export { search, HaikuSearchModel, defaultSearchModel, SEARCH_MODEL, type SearchModel, type SearchResult, type SearchHit } from "./search.ts";
export { ASSET_TOOL_SPECS } from "./spec.ts";

/** The catalog's store: BP_ASSET_CATALOG_DIR, else <repo>/data/asset-catalog (what `npm run catalog -- build` fills). */
export function defaultCatalogStore(): ObjectStore {
  return new LocalObjectStore(process.env.BP_ASSET_CATALOG_DIR ?? fileURLToPath(new URL("../../../data/asset-catalog", import.meta.url)));
}

export interface AssetTools {
  search(query: string, filters?: SearchFilters): Promise<SearchResult>;
  get(id: string): AssetCard | undefined;
  import(id: string, gameDir: string, game?: GameUse, format?: string): Promise<ImportResult>;
  credits(gameDir: string): CreditsData;
}

export function assetTools(catalog: Catalog, o: { model?: SearchModel | null } = {}): AssetTools {
  return {
    search: (query, filters) => search(catalog, query, filters, o),
    get: (id) => catalog.get(id),
    import: (id, gameDir, game, format) => importAsset({ catalog, gameDir, id, game, format }),
    credits: (gameDir) => credits(gameDir),
  };
}

export async function openAssetTools(store: ObjectStore = defaultCatalogStore(), o: { model?: SearchModel | null } = {}): Promise<AssetTools> {
  return assetTools(await Catalog.open(store), o);
}
