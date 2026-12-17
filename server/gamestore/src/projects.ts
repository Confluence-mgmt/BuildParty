/**
 * T-28: the game host's project resolver backed by the store. A party's game
 * runs from its workspace ("main") or a read-only checkout (a version), once
 * it has been imported (its .godot/ cache exists). Anything else (kits,
 * mp-smoke, games built into the image) falls through to the worlds folder.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { GAME_ID } from "./git.ts";
import type { GameStore } from "./store.ts";

export function storeProjects(store: GameStore): (gameSlug: string, version: string) => string | undefined {
  return (slug, version) => {
    if (!GAME_ID.test(slug) || !store.exists(slug)) return undefined;
    try {
      const dir = store.checkout(slug, version);
      return existsSync(join(dir, "project.godot")) && existsSync(join(dir, ".godot")) ? dir : undefined;
    } catch {
      return undefined;
    }
  };
}
