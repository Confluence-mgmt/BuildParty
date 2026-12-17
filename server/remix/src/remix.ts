/**
 * T-30 remix: a new game from another game's published version, with a
 * frozen credit chain, the license block, remix counts and an optional copy
 * of the original's world save.
 *
 * Publishing is T-29's (the gallery). This module only asks "is this game
 * published, at which version, under which title and visibility" through
 * `PublishedLookup`, so the gallery's store plugs in as is.
 */
import { NotFoundError, type CreditLink, type GameMeta, type GameStore, type RemixOf } from "../../gamestore/src/index.ts";
import { blockMessage, remixBlockers, type Blocker } from "./licenses.ts";
import { readSoul } from "./soul.ts";

export type Visibility = "private" | "friends" | "public";

/** A game's current publication (T-29). Undefined = not published (never, unpublished, or taken down). */
export interface Publication {
  version: string;
  title: string;
  pitch?: string;
  visibility: Visibility;
}
export type PublishedLookup = (gameId: string) => Publication | undefined;

/** A link of the chain as people see it: "removed" hides the title (it may have been taken down). */
export interface ChainView {
  gameId?: string;
  version?: string;
  title?: string;
  authors: string[];
  status: "ok" | "removed";
}

export type RemixErrorCode = "not-found" | "not-published" | "license" | "bad-version" | "no-world";

export class RemixError extends Error {
  constructor(
    readonly code: RemixErrorCode,
    message: string,
    readonly blockers: Blocker[] = [],
  ) {
    super(message);
  }
}

const SOUL = ".buildparty/GameSoul.md";
const ASSETS = ".buildparty/assets.json";

/** People can remix a game anyone with the link may see: friends (link) or public. */
export function remixable(p: Publication | undefined): p is Publication {
  return !!p && (p.visibility === "public" || p.visibility === "friends");
}

function readText(store: GameStore, id: string, path: string, version: string): string | undefined {
  try {
    return store.read(id, path, version).toString("utf8");
  } catch (e) {
    if (e instanceof NotFoundError) return undefined;
    throw e;
  }
}

/** Who made a game: its own credits (a remix's credits are only the remix's makers). */
export function authorsOf(meta: GameMeta): string[] {
  return [...meta.credits].slice(0, 24);
}

/** The frozen chain of a remix, nearest first (empty for an original game). */
export function chainOf(meta: GameMeta): CreditLink[] {
  if (!meta.remixOf) return [];
  const { gameId, version, title, authors } = meta.remixOf;
  return [{ gameId, version, title, authors }, ...meta.remixOf.chain];
}

/**
 * The chain as shown on a game page: each link is "ok" while that game exists
 * and is published (friends or public), else "removed" (no title, no link;
 * the makers stay credited).
 */
export function creditChain(store: GameStore, gameId: string, published: PublishedLookup): ChainView[] {
  return chainOf(store.meta(gameId)).map((l) => {
    let live = false;
    try {
      live = store.exists(l.gameId) && remixable(published(l.gameId));
    } catch {
      live = false;
    }
    return live ? { gameId: l.gameId, version: l.version, title: l.title, authors: l.authors, status: "ok" } : { authors: l.authors, status: "removed" };
  });
}

/** Remixes of a game: how many were ever made, and the public ones to list. */
export function remixesOf(store: GameStore, gameId: string, published: PublishedLookup): { count: number; public: { gameId: string; title: string; authors: string[]; version: string }[] } {
  const all = store.list().filter((m) => m.remixOf?.gameId === gameId);
  const listed: { gameId: string; title: string; authors: string[]; version: string }[] = [];
  for (const m of all) {
    const p = published(m.id);
    if (p?.visibility === "public") listed.push({ gameId: m.id, title: p.title, authors: authorsOf(m), version: p.version });
  }
  return { count: all.length, public: listed };
}

/** A free game id from a title: lower-case words joined by dashes, then -2, -3... */
export function remixId(store: GameStore, title: string): string {
  let base = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 34)
    .replace(/-+$/, "");
  if (!base) base = "game";
  base = `${base}-remix`;
  let id = base;
  for (let n = 2; store.exists(id) || store.list().some((m) => m.id === id); n++) id = `${base}-${n}`;
  return id;
}

export interface RemixInfo {
  gameId: string;
  version: string;
  title: string;
  pitch: string;
  visibility: Visibility;
  authors: string[];
  chain: ChainView[];
  remixCount: number;
  remixes: { gameId: string; title: string; authors: string[]; version: string }[];
  /** Why remixing is blocked (empty when it isn't). */
  blockers: Blocker[];
  blocked?: string;
}

/** What the remix page shows. Throws RemixError not-published for private or unpublished games. */
export function remixInfo(store: GameStore, gameId: string, published: PublishedLookup): RemixInfo {
  const pub = published(gameId);
  if (!store.exists(gameId) || !remixable(pub)) throw new RemixError("not-published", "this game isn't published");
  const meta = store.meta(gameId);
  const soul = readSoul(readText(store, gameId, SOUL, pub.version));
  const blockers = remixBlockers(readText(store, gameId, ASSETS, pub.version));
  const r = remixesOf(store, gameId, published);
  return {
    gameId,
    version: pub.version,
    title: pub.title,
    pitch: pub.pitch ?? soul.pitch ?? "",
    visibility: pub.visibility,
    authors: authorsOf(meta),
    chain: creditChain(store, gameId, published),
    remixCount: r.count,
    remixes: r.public,
    blockers,
    ...(blockers.length ? { blocked: blockMessage(blockers) } : {}),
  };
}

export interface CreateRemixInput {
  gameId: string;
  /** Must be the published version when given (a remix is always of what people can see). */
  version?: string;
  /** New game id; default from the title. */
  newId?: string;
}

/**
 * Makes the remix game: a new repo with the published tag's history (code
 * and recipe: GameSoul, style bible, assets manifest, kit attribution and
 * license files), `remixOf` frozen with the original's makers and chain.
 */
export function createRemix(store: GameStore, published: PublishedLookup, input: CreateRemixInput): { gameId: string; meta: GameMeta } {
  const pub = published(input.gameId);
  if (!store.exists(input.gameId)) throw new RemixError("not-found", "no such game");
  if (!remixable(pub)) throw new RemixError("not-published", "this game isn't published");
  if (input.version && input.version !== pub.version) throw new RemixError("bad-version", `only the published version (${pub.version}) can be remixed`);
  const blockers = remixBlockers(readText(store, input.gameId, ASSETS, pub.version));
  if (blockers.length) throw new RemixError("license", blockMessage(blockers), blockers);
  const meta = store.meta(input.gameId);
  const soul = readSoul(readText(store, input.gameId, SOUL, pub.version));
  const remixOf: RemixOf = {
    gameId: input.gameId,
    version: pub.version,
    title: pub.title.slice(0, 120),
    authors: authorsOf(meta),
    chain: chainOf(meta).slice(0, 50),
    base: { pitch: (pub.pitch ?? soul.pitch ?? pub.title).slice(0, 300), ...(soul.genre ? { genre: soul.genre } : {}), mechanics: soul.mechanics },
  };
  const id = input.newId ?? remixId(store, pub.title);
  const made = store.create(id, { fromTag: { gameId: input.gameId, version: pub.version } }, { remixOf });
  return { gameId: id, meta: made };
}

/** What the Director opens a remix with (from the frozen record, so a later edit of the original changes nothing). */
export interface RemixBase {
  gameId: string;
  title: string;
  pitch: string;
  genre?: string;
  mechanics: string[];
}

export function remixBase(store: GameStore, gameId: string): RemixBase | undefined {
  if (!store.exists(gameId)) return undefined;
  const r = store.meta(gameId).remixOf;
  if (!r) return undefined;
  return { gameId, title: r.title, pitch: r.base?.pitch ?? r.title, genre: r.base?.genre, mechanics: r.base?.mechanics ?? [] };
}
