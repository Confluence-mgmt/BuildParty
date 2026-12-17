/**
 * "Start from their world" (T-30): the remix party's world starts from the
 * newest T-24 save of the original game, from any party that played it.
 */
import type { GameStore } from "../../gamestore/src/index.ts";

/** The parts of server/worlds' WorldStore this needs. */
export interface WorldsLike {
  listWorlds(partyId: string): { worldId: string; gameSlug: string; lastPlayedAt: number; latest: { saveId: string } | null }[];
  world(partyId: string, gameSlug: string): { id: string };
  readSave(saveId: string): string;
  addSave(worldId: string, text: string, extra?: { restoredFrom?: string; reason?: "restore" }): { id: string } | undefined;
}

/** The newest save of a game's worlds, or undefined. */
export function latestSave(worlds: WorldsLike, store: GameStore, gameId: string): { saveId: string; partyId: string } | undefined {
  let best: { saveId: string; partyId: string; at: number } | undefined;
  for (const partyId of store.meta(gameId).parties ?? []) {
    for (const w of worlds.listWorlds(partyId)) {
      if (w.gameSlug !== gameId || !w.latest) continue;
      if (!best || w.lastPlayedAt > best.at) best = { saveId: w.latest.saveId, partyId, at: w.lastPlayedAt };
    }
  }
  return best && { saveId: best.saveId, partyId: best.partyId };
}

/** Copies the original's newest save into the remix party's world. Returns the new save id, or undefined when there is none. */
export function copyWorld(worlds: WorldsLike, store: GameStore, from: { gameId: string }, to: { partyId: string; gameId: string }): string | undefined {
  const src = latestSave(worlds, store, from.gameId);
  if (!src) return undefined;
  const text = worlds.readSave(src.saveId);
  const w = worlds.world(to.partyId, to.gameId);
  return worlds.addSave(w.id, text, { restoredFrom: src.saveId, reason: "restore" })?.id;
}
