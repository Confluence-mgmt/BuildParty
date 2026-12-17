// The Director -> realize hand-off (T-15). The Director writes the group's
// GameSoul.md (leader add-ons, the inspire vibe, the polished brief, the Later
// list); realize must start from all of it, not just the winning card's line.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findCreep, findIp, oneLine } from "../../../flow/src/guard.ts";
import { parseGameSoul } from "../../../flow/src/outputs.ts";
import { validate } from "../../../flow/src/schema.ts";
import type { GameSoul } from "../../../flow/src/types.ts";
import type { IdeateResult } from "./types.ts";

/** Every ideate field from a GameSoul.md; `fallbackPitch` fills a missing pitch. */
export function ideateFromGameSoul(md: string, fallbackPitch: string): IdeateResult {
  const s = parseGameSoul(md);
  const out: IdeateResult = { pitch: s.pitch || fallbackPitch };
  if (s.genre) out.genre = s.genre;
  if (s.coreLoop) out.coreLoop = s.coreLoop;
  if (s.mechanics.length) out.mechanics = s.mechanics;
  if (s.tone) out.tone = s.tone;
  if (s.scope?.size) out.scope = s.scope.size;
  if (s.later.length) out.later = s.later;
  // T-15b: the Director's own lines, which realize used to regenerate.
  if (s.winCondition) out.winCondition = s.winCondition;
  if (s.notThis) out.notThis = s.notThis;
  if (s.playerCount?.max) out.online = s.playerCount.max > 1;
  return out;
}

/** Reads <gameDir>/.buildparty/GameSoul.md; just the pitch when it is missing. */
export function ideateFromGameDir(gameDir: string, fallbackPitch: string): IdeateResult {
  const file = join(gameDir, ".buildparty", "GameSoul.md");
  if (!existsSync(file)) return { pitch: fallbackPitch };
  return ideateFromGameSoul(readFileSync(file, "utf8"), fallbackPitch);
}

/**
 * T-15b: realize's GameSoul keeps the Director's win condition, and its
 * "Not this" line when realize settled the same solo/online mode (that line
 * describes the player count, which realize may change). Returns the soul
 * unchanged (same object) when there is nothing to carry.
 */
export function carryDirectorLines(soul: GameSoul, ideate: IdeateResult): GameSoul {
  const out = { ...soul };
  // Same checks as a model rewrite (T-06 okText): one line, no named IP, schema
  // lengths; the scope check only on the win condition ("Not this" names what is left out).
  const clean = (v: string | undefined, scope: boolean) => {
    const t = typeof v === "string" ? oneLine(v) : "";
    if (t.length < 5 || t.length > 200 || findIp(t)) return undefined;
    return scope && findCreep(t, { party: true }).length ? undefined : t;
  };
  const win = clean(ideate.winCondition, true);
  if (win) out.winCondition = win;
  const online = (soul.playerCount?.max ?? 1) > 1;
  const not = clean(ideate.notThis, false);
  if (not && ideate.online !== undefined && ideate.online === online) out.notThis = not;
  if (out.winCondition === soul.winCondition && out.notThis === soul.notThis) return soul;
  return validate("gamesoul", out).length ? soul : out;
}
