// The Director -> realize hand-off (T-15). The Director writes the group's
// GameSoul.md (leader add-ons, the inspire vibe, the polished brief, the Later
// list); realize must start from all of it, not just the winning card's line.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseGameSoul } from "../../../flow/src/outputs.ts";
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
  return out;
}

/** Reads <gameDir>/.buildparty/GameSoul.md; just the pitch when it is missing. */
export function ideateFromGameDir(gameDir: string, fallbackPitch: string): IdeateResult {
  const file = join(gameDir, ".buildparty", "GameSoul.md");
  if (!existsSync(file)) return { pitch: fallbackPitch };
  return ideateFromGameSoul(readFileSync(file, "utf8"), fallbackPitch);
}
