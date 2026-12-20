import { partyServerUrl } from "../net/config";

/** UI-8: one tile of the free library (server/assets/tools/browse.ts BrowseItem). */
export interface LibraryItem {
  id: string;
  name: string;
  pack: string;
  source: string;
  kind: "2d" | "3d" | "audio" | "font" | "texture";
  tags: string[];
  styleTags: string[];
  licenceClass: "A" | "B";
  spdx: string;
  author: string;
  credit: string;
  pageUrl: string;
  formats: string[];
  preview: boolean;
  picture: boolean;
  recolourable: boolean;
  triangles?: number;
}

export interface LibraryPage {
  items: LibraryItem[];
  total: number;
  facets: { kinds: { kind: LibraryItem["kind"]; n: number }[]; styles: { tag: string; n: number }[]; licences: { licence: "A" | "B"; n: number }[] };
  editAvailable: boolean;
}

export interface LibraryQuery {
  q?: string;
  kind?: LibraryItem["kind"];
  style?: string;
  /** "A": CC0 only. */
  licence?: "A";
  offset?: number;
}

export interface AssetColour {
  hex: string;
  share: number;
  material?: string;
}

export type AssetChange = { type: "recolour"; swaps: { from: string; to: string }[] } | { type: "swap"; to: string } | { type: "edit"; prompt: string };

export type ChangeResult = { where: "task"; task: string } | { where: "board"; cardId: string; task: string };

export interface LibraryApi {
  browse(q: LibraryQuery): Promise<LibraryPage>;
  item(id: string): Promise<{ item: LibraryItem; colours: AssetColour[]; editAvailable: boolean }>;
  pin(id: string): Promise<{ cardId: string; already?: boolean }>;
  change(id: string, change: AssetChange, note?: string): Promise<ChangeResult>;
  /** The picture URL of a tile (preview or the sprite itself), or undefined. */
  previewUrl(item: Pick<LibraryItem, "id" | "preview" | "picture">): string | undefined;
}

export class LibraryError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** UI-8: the asset browser's calls to the party server, with this tab's member or host token. */
export function httpLibraryApi(partyId: string, token: string, base = partyServerUrl()): LibraryApi {
  const p = `${base}/parties/${encodeURIComponent(partyId)}/library`;
  const call = async <T>(url: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(url, { ...init, headers: { ...(init?.body ? { "content-type": "application/json" } : {}), authorization: `Bearer ${token}` } });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (!res.ok) throw new LibraryError(body.error ?? `${res.status} ${res.statusText}`, res.status, body.code);
    return body;
  };
  return {
    browse(q) {
      const s = new URLSearchParams();
      if (q.q) s.set("q", q.q);
      if (q.kind) s.set("kind", q.kind);
      if (q.style) s.set("style", q.style);
      if (q.licence) s.set("licence", q.licence);
      if (q.offset) s.set("offset", String(q.offset));
      return call(`${p}?${s}`);
    },
    item: (id) => call(`${p}/item?id=${encodeURIComponent(id)}`),
    pin: (id) => call(`${p}/pin`, { method: "POST", body: JSON.stringify({ id }) }),
    change: (id, change, note) => call(`${p}/change`, { method: "POST", body: JSON.stringify({ id, change, ...(note ? { note } : {}) }) }),
    previewUrl: (item) => (item.preview || item.picture ? `${base}/library/preview?id=${encodeURIComponent(item.id)}` : undefined),
  };
}
