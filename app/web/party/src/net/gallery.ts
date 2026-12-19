import { partyServerUrl } from "./config";

/** T-29 gallery types (server/gallery). */
export type Visibility = "private" | "link" | "public";
export type ContentLevel = "everyone" | "teen" | "mature";
export type Sort = "new" | "plays" | "remixes";

export interface GameCard {
  slug: string;
  title: string;
  pitch: string;
  genre?: string;
  tags: string[];
  contentLevel: ContentLevel;
  coverUrl?: string;
  plays: number;
  remixes: number;
  fun?: number;
  /** UI-6: percent of fun ratings that are 4 or 5; only from the server's minimum number of ratings. */
  loved?: number;
  /** UI-6: how many fun ratings the game has (older servers send none). */
  ratings?: number;
  /** UI-6: kit family (platformer, arena, open-world, puzzle, racing, adventure). */
  kit?: string;
  /** UI-6: started from a shared-world kit. */
  multiplayer?: boolean;
  /** T-38: the engine (older servers send none: godot). */
  engine?: "godot" | "roblox";
  /** UI-6: signed in only: how many friends (accounts you shared a party with) played it. */
  friendsPlayed?: number;
  makers: string[];
  publishedAt: number;
}

export interface CreditLink {
  gameId: string;
  version: string;
  title: string;
  authors: string[];
  status: "ok" | "removed";
  url?: string;
}

/** T-52b: asset credits of the published version, from its asset manifest (class B lines must be shown). */
export interface AssetCredits {
  required: { id: string; line: string }[];
  thanks: { id: string; line: string }[];
  sources: string[];
}

/** T-45: a desktop build of a published version (Windows, Linux, macOS unsigned). */
export interface DesktopLink {
  platform: string;
  label: string;
  url: string;
  unsigned: boolean;
  note?: string;
}

export interface GamePage extends GameCard {
  version: string;
  versions: { version: string; at: number; playUrl: string; current: boolean }[];
  playUrl: string;
  credits: CreditLink[];
  /** Older servers send none. */
  assetCredits?: AssetCredits;
  /** Not for private games (their party downloads them with party tokens). */
  downloadUrl?: string;
  /** T-45: only Godot games, only on servers that make desktop builds, never private games. */
  desktopDownloads?: DesktopLink[];
  remixUrl?: string;
  canReport: boolean;
  canEdit: boolean;
  visibility?: Visibility;
  shareUrl?: string;
  hidden?: boolean;
  unpublished?: boolean;
}

export interface Recipe {
  version: string;
  gameSoul?: string;
  styleBible?: string;
  lanes: { name: string; focus?: string; owner: string; tasks: { title: string; acceptance: string[] }[] }[];
  planRevision?: number;
  planHistory: { name: string; text: string }[];
  versions: { version: string; date: string; message: string }[];
  playtests: { version: number; fun?: number; answers: number }[];
  styleFrames: { name: string; url: string }[];
  assets: { file: string; kind?: string; provider?: string; model?: string; license?: string; prompt?: string }[];
  prompts: { name: string; text: string }[];
}

export interface MyPublishable {
  gameId: string;
  suggested: { title: string; pitch: string; genre?: string };
  versions: { version: string; date: string; message: string; hasBuild: boolean }[];
  published?: { version: string; title: string; pitch: string; tags: string[]; visibility: Visibility; contentLevel: ContentLevel; live: boolean; hidden: boolean; url: string; coverUrl?: string };
}

export interface PublishInput {
  version: string;
  title: string;
  pitch: string;
  tags: string[];
  visibility: Visibility;
  contentLevel: ContentLevel;
  cover: "screenshot" | "generate" | "keep";
}

export interface PublishIssue {
  field: string;
  message: string;
  fix?: string;
}

/** A publish the checks refused: the issues say what to change. */
export class PublishBlocked extends Error {
  constructor(readonly issues: PublishIssue[]) {
    super("The publish checks found something to change.");
  }
}

export interface ListQuery {
  sort?: Sort;
  genre?: string;
  /** UI-6: a kit family, see GameCard.kit. */
  kit?: string;
  level?: ContentLevel;
  q?: string;
  offset?: number;
}

export interface GalleryApi {
  /** `viewerLevel`: the highest level the server will show this viewer (T-31b); the list is capped at it. */
  list(q: ListQuery): Promise<{ games: GameCard[]; total: number; genres: string[]; viewerLevel?: ContentLevel }>;
  /** `k` is a friends-link key; `seat` a party seat this browser holds (guests of the making party). */
  game(slug: string, o?: { k?: string; seat?: { partyId: string; token: string } }): Promise<GamePage>;
  recipe(slug: string, o?: { k?: string; seat?: { partyId: string; token: string } }): Promise<Recipe>;
  play(slug: string, o?: { k?: string; seat?: { partyId: string; token: string } }): Promise<void>;
  report(slug: string, reason: string, text: string): Promise<void>;
  mine(): Promise<{ games: MyPublishable[]; checks: string }>;
  publish(slug: string, input: PublishInput): Promise<{ url: string; game: GamePage }>;
  unpublish(slug: string): Promise<void>;
  setVisibility(slug: string, visibility: Visibility): Promise<void>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: { error?: string; issues?: PublishIssue[]; gate?: string; contentLevel?: ContentLevel } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* not JSON */
    }
    if (res.status === 422 && body.issues) throw new PublishBlocked(body.issues);
    const e = new Error(body.error ?? `${res.status} ${res.statusText}`) as Error & { status?: number; gate?: string; contentLevel?: ContentLevel };
    e.status = res.status;
    // T-31b: 403 {gate: "level"} = the game is above the viewer's content level.
    if (body.gate) e.gate = body.gate;
    if (body.contentLevel) e.contentLevel = body.contentLevel;
    throw e;
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export function httpGalleryApi(base = partyServerUrl()): GalleryApi {
  let csrf = "";
  const ensureCsrf = async () => {
    if (csrf) return;
    const me = await json<{ csrfToken: string | null }>(await fetch(`${base}/auth/me`, { credentials: "include" }));
    csrf = me.csrfToken ?? "";
  };
  const qs = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const view = (slug: string, sub: string, o: { k?: string; seat?: { partyId: string; token: string } } = {}) =>
    fetch(`${base}/api/gallery/${encodeURIComponent(slug)}${sub}${qs({ k: o.k, party: o.seat?.partyId })}`, {
      credentials: "include",
      headers: o.seat ? { authorization: `Bearer ${o.seat.token}` } : {},
    });
  const send = async <T,>(path: string, body: unknown = {}) => {
    await ensureCsrf();
    return json<T>(
      await fetch(`${base}${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) },
        body: JSON.stringify(body),
      }),
    );
  };
  return {
    async list(q) {
      return json(await fetch(`${base}/api/gallery${qs({ ...q })}`, { credentials: "include" }));
    },
    async game(slug, o) {
      return (await json<{ game: GamePage }>(await view(slug, "", o))).game;
    },
    async recipe(slug, o) {
      return (await json<{ recipe: Recipe }>(await view(slug, "/recipe", o))).recipe;
    },
    async play(slug, o = {}) {
      await json(
        await fetch(`${base}/api/gallery/${encodeURIComponent(slug)}/play${qs({ k: o.k, party: o.seat?.partyId })}`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", ...(o.seat ? { authorization: `Bearer ${o.seat.token}` } : {}) },
          body: "{}",
        }),
      );
    },
    async report(slug, reason, text) {
      await send(`/api/gallery/${encodeURIComponent(slug)}/report`, { reason, text });
    },
    async mine() {
      return json(await fetch(`${base}/api/gallery/mine`, { credentials: "include" }));
    },
    async publish(slug, input) {
      return send(`/api/gallery/${encodeURIComponent(slug)}/publish`, input);
    },
    async unpublish(slug) {
      await send(`/api/gallery/${encodeURIComponent(slug)}/unpublish`);
    },
    async setVisibility(slug, visibility) {
      await send(`/api/gallery/${encodeURIComponent(slug)}/visibility`, { visibility });
    },
  };
}

const LEVEL_KEY = "buildparty.contentLevel";
/** The viewer's content level (T-31 may move it to the account); default everyone. */
export function viewerLevel(storage: Storage = localStorage): ContentLevel {
  const v = storage.getItem(LEVEL_KEY);
  return v === "teen" || v === "mature" ? v : "everyone";
}
export function setViewerLevel(level: ContentLevel, storage: Storage = localStorage): void {
  storage.setItem(LEVEL_KEY, level);
}
