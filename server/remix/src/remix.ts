/**
 * T-30 remix: a new game from another game's published version, with a
 * frozen credit chain, the license block, remix counts and an optional copy
 * of the original's world save.
 *
 * Publishing is T-29's (the gallery). This module only asks "is this game
 * published, at which version, under which title and visibility" through
 * `PublishedLookup`, so the gallery's store plugs in as is.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NotFoundError, publicSnapshot, type CreditLink, type GameMeta, type GameStore, type RemixOf } from "../../gamestore/src/index.ts";
import { scrubRecipe } from "./snapshot.ts";
import { blockMessage, remixBlockers, type Blocker } from "./licenses.ts";
import { readSoul } from "./soul.ts";
import { creditsFromManifest, type CreditLine } from "../../assets/tools/credit-lines.ts";

export type Visibility = "private" | "link" | "public";

/** A game's current publication (T-29). Undefined = not published (never, unpublished, or taken down). */
export interface Publication {
  version: string;
  title: string;
  pitch?: string;
  visibility: Visibility;
  /** When this version was published (ms): "start from their world" only takes a save from before it (T-30b). */
  publishedAt?: number;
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

/**
 * Only public games can be remixed (the brief: "take any public game"). A
 * friends game is "anyone with the link", but game ids are guessable slugs,
 * so a friends game's code, recipe and credits stay with its friends.
 */
export function remixable(p: Publication | undefined): p is Publication {
  return !!p && p.visibility === "public";
}

/** True while the game a credit link names is still that same game (not a new one that reused a deleted id). */
export function sameGame(store: GameStore, l: { gameId: string; createdAt?: string }): boolean {
  try {
    if (!store.exists(l.gameId)) return false;
    return !l.createdAt || store.meta(l.gameId).createdAt === l.createdAt;
  } catch {
    return false;
  }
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
  const { gameId, version, title, authors, createdAt } = meta.remixOf;
  return [{ gameId, version, title, authors, ...(createdAt ? { createdAt } : {}) }, ...meta.remixOf.chain];
}

/** A chain link is live while it is the same game and still published for everyone. */
export function linkLive(store: GameStore, l: CreditLink, published: PublishedLookup): boolean {
  try {
    return sameGame(store, l) && remixable(published(l.gameId));
  } catch {
    return false;
  }
}

/**
 * The chain as shown on a game page: each link is "ok" while that same game
 * exists and is published (public), else "removed" (no title, no link; the
 * makers stay credited).
 */
export function creditChain(store: GameStore, gameId: string, published: PublishedLookup): ChainView[] {
  return chainOf(store.meta(gameId)).map((l) => {
    const live = linkLive(store, l, published);
    return live ? { gameId: l.gameId, version: l.version, title: l.title, authors: l.authors, status: "ok" } : { authors: l.authors, status: "removed" };
  });
}

/** Remixes of a game: how many were ever made, and the public ones to list. */
export function remixesOf(store: GameStore, gameId: string, published: PublishedLookup): { count: number; public: { gameId: string; title: string; authors: string[]; version: string }[] } {
  const created = store.meta(gameId).createdAt;
  // Same id and same game: remixes of a deleted game whose id was reused are not this game's.
  const all = store.list().filter((m) => m.remixOf?.gameId === gameId && (!m.remixOf.createdAt || m.remixOf.createdAt === created));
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
  const blockers = remixBlockers(readText(store, gameId, ASSETS, pub.version), gameFiles(store, gameId, pub.version));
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
 * Makes the remix game from ONE scrubbed snapshot of the published version
 * (T-30b): a new repo whose single commit holds only what the public export
 * of that version holds (project files plus the recipe: GameSoul, style
 * bible, plan and plan history, assets manifest, kit attribution and license
 * files), the recipe scrubbed by the same function as the public export. No
 * history comes along, so nothing deleted before publishing and no private
 * .buildparty file can reach the remixers. `remixOf` (frozen: the original's
 * makers, chain, version and snapshotHash) is metadata, not git ancestry.
 */
export function createRemix(store: GameStore, published: PublishedLookup, input: CreateRemixInput): { gameId: string; meta: GameMeta } {
  const pub = published(input.gameId);
  if (!store.exists(input.gameId)) throw new RemixError("not-found", "no such game");
  if (!remixable(pub)) throw new RemixError("not-published", "this game isn't published");
  if (input.version && input.version !== pub.version) throw new RemixError("bad-version", `only the published version (${pub.version}) can be remixed`);
  const manifest = readText(store, input.gameId, ASSETS, pub.version);
  const blockers = remixBlockers(manifest, gameFiles(store, input.gameId, pub.version));
  if (blockers.length) throw new RemixError("license", blockMessage(blockers), blockers);
  const meta = store.meta(input.gameId);
  // T-52b: the original's required (CC-BY) asset credits, its own and inherited, frozen into the remix.
  const assetCredits = assetCreditsOf(manifest, meta);
  const soul = readSoul(readText(store, input.gameId, SOUL, pub.version));
  const remixOf: RemixOf = {
    gameId: input.gameId,
    version: pub.version,
    title: pub.title.slice(0, 120),
    authors: authorsOf(meta),
    createdAt: meta.createdAt,
    chain: chainOf(meta).slice(0, 50),
    base: { pitch: (pub.pitch ?? soul.pitch ?? pub.title).slice(0, 300), ...(soul.genre ? { genre: soul.genre } : {}), mechanics: soul.mechanics },
    ...(assetCredits.length ? { assetCredits } : {}),
  };
  const src = { fromSnapshot: { gameId: input.gameId, version: pub.version, ...publicSnapshot(scrubRecipe), message: `Remix of "${remixOf.title}" ${pub.version}` } };
  // T-32a: an id picked here can be taken by a remix made at the same moment; createUnique claims a free one atomically.
  const made = input.newId ? store.create(input.newId, src, { remixOf }) : store.createUnique(remixId(store, pub.title), src, { remixOf });
  return { gameId: made.id, meta: made };
}

/** Every file of a version and a reader, for the licence check (T-52b). */
function gameFiles(store: GameStore, id: string, version: string): { files: string[]; read: (path: string) => Buffer | undefined } {
  return {
    files: store.files(id, version),
    read: (path) => {
      try {
        return store.read(id, path, version);
      } catch (e) {
        if (e instanceof NotFoundError) return undefined;
        throw e;
      }
    },
  };
}

/**
 * The class B credit lines a game must show: its manifest's own plus those it
 * inherited as a remix (T-52b). Used for the remix record, the gallery
 * credits page and the export README.
 */
export function assetCreditsOf(manifest: string | undefined, meta: Pick<GameMeta, "remixOf">): CreditLine[] {
  return creditsFromManifest(manifest, meta.remixOf?.assetCredits ?? []).required.slice(0, 200);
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

/**
 * Removes a remix game that was made for a request that then failed (no
 * party): for good, not to .trash, so failed requests can't fill the disk.
 */
export function discardRemix(store: GameStore, gameId: string): void {
  if (!store.exists(gameId) || !store.meta(gameId).remixOf) return;
  rmSync(store.workspaceDir(gameId), { recursive: true, force: true });
  const versions = join(store.root, ".versions", gameId);
  if (existsSync(versions)) rmSync(versions, { recursive: true, force: true });
  rmSync(store.repoDir(gameId), { recursive: true, force: true });
}
