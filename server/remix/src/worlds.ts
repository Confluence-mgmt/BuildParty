/**
 * "Start from their world" (T-30, fixed in T-30b): the remix party's world
 * starts from the save frozen with the published version, and from nothing
 * else.
 *
 * The frozen save is the newest save the makers' parties had stored when
 * that version was published (`Publication.publishedAt`). It is copied once
 * into <gamesRoot>/.published-worlds/ (at publish time when the party server
 * sees the publish, else the first time anyone asks) and never changes:
 * saves made after publishing (the makers playing on in their private party,
 * with progress they never published) are never copied. No save from before
 * publishing = no world: the remix page offers "start fresh" only.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkGameId, checkVersion, type GameStore } from "../../gamestore/src/index.ts";
import type { Publication, PublishedLookup } from "./remix.ts";

/** The parts of server/worlds' WorldStore this needs. */
export interface WorldsLike {
  listWorlds(partyId: string): { worldId: string; gameSlug: string; lastPlayedAt: number; latest: { saveId: string } | null }[];
  /** A world's saves, newest first; storedAt is the server's clock (ms). */
  saves(worldId: string): { id: string; storedAt: number }[];
  world(partyId: string, gameSlug: string): { id: string };
  readSave(saveId: string): string;
  addSave(worldId: string, text: string, extra?: { restoredFrom?: string; reason?: "restore" }): { id: string } | undefined;
}

/** A save frozen with a published version. */
export interface PublishedSave {
  gameId: string;
  version: string;
  /** The original game's createdAt: a later game reusing a deleted id doesn't get it. */
  gameCreatedAt: string;
  sourceSaveId: string;
  storedAt: number;
  frozenAt: number;
  text: string;
}

/** Write-once frozen saves, one per published version, next to the games. */
export class PublishedWorlds {
  readonly dir: string;
  constructor(gamesRoot: string) {
    this.dir = join(gamesRoot, ".published-worlds");
  }

  private file(gameId: string, version: string): string {
    checkGameId(gameId);
    checkVersion(version);
    return join(this.dir, gameId, `${version}.json`);
  }

  get(gameId: string, version: string, gameCreatedAt: string): PublishedSave | undefined {
    const f = this.file(gameId, version);
    if (!existsSync(f)) return undefined;
    try {
      const s = JSON.parse(readFileSync(f, "utf8")) as PublishedSave;
      return s.gameCreatedAt === gameCreatedAt && typeof s.text === "string" ? s : undefined;
    } catch {
      return undefined;
    }
  }

  /** Freezes a save for a version; an existing one for the same game is kept (first wins). */
  put(s: PublishedSave): PublishedSave {
    const had = this.get(s.gameId, s.version, s.gameCreatedAt);
    if (had) return had;
    const f = this.file(s.gameId, s.version);
    mkdirSync(join(this.dir, s.gameId), { recursive: true });
    const tmp = `${f}.tmp-${process.pid}-${createHash("sha256").update(s.sourceSaveId).digest("hex").slice(0, 8)}`;
    writeFileSync(tmp, JSON.stringify(s));
    renameSync(tmp, f);
    return s;
  }
}

/**
 * The save for a game's published version: the frozen one, or (once
 * frozen now) the newest save the makers' parties stored at or before the
 * version was published. Undefined when there is none.
 */
export function publishedWorld(worlds: WorldsLike, store: GameStore, snaps: PublishedWorlds, gameId: string, pub: Publication, now: () => number = Date.now): PublishedSave | undefined {
  if (!store.exists(gameId)) return undefined;
  const meta = store.meta(gameId);
  const frozen = snaps.get(gameId, pub.version, meta.createdAt);
  if (frozen) return frozen;
  // Without the publish time nothing can be proved to be part of the published version.
  if (typeof pub.publishedAt !== "number") return undefined;
  let best: { id: string; storedAt: number } | undefined;
  for (const partyId of meta.parties ?? []) {
    for (const w of worlds.listWorlds(partyId)) {
      if (w.gameSlug !== gameId) continue;
      for (const s of worlds.saves(w.worldId)) {
        if (s.storedAt <= pub.publishedAt && (!best || s.storedAt > best.storedAt)) best = s;
      }
    }
  }
  if (!best) return undefined;
  return snaps.put({ gameId, version: pub.version, gameCreatedAt: meta.createdAt, sourceSaveId: best.id, storedAt: best.storedAt, frozenAt: now(), text: worlds.readSave(best.id) });
}

/** True when "start from their world" can be offered for the game's live published version. */
export function hasPublishedWorld(worlds: WorldsLike, store: GameStore, snaps: PublishedWorlds, published: PublishedLookup, gameId: string): boolean {
  const pub = published(gameId);
  return !!pub && !!publishedWorld(worlds, store, snaps, gameId, pub);
}

/** Copies the published version's frozen save into the remix party's world. Returns the new save id, or undefined when there is none. */
export function copyWorld(worlds: WorldsLike, store: GameStore, snaps: PublishedWorlds, published: PublishedLookup, from: { gameId: string }, to: { partyId: string; gameId: string }): string | undefined {
  const pub = published(from.gameId);
  if (!pub) return undefined;
  const src = publishedWorld(worlds, store, snaps, from.gameId, pub);
  if (!src) return undefined;
  const w = worlds.world(to.partyId, to.gameId);
  return worlds.addSave(w.id, src.text, { restoredFrom: src.sourceSaveId, reason: "restore" })?.id;
}
