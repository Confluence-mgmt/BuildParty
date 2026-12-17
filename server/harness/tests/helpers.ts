import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
export const SMOKE = join(REPO, "games/smoke");

/** A throwaway copy of games/smoke (so tests never touch the repo's game) plus scratch dirs. */
export const FPS_TEMPLATE = join(REPO, "vendor/summer/templates/3d-fps-old-school");

export function scratchGame(src = SMOKE): { root: string; game: string; out: string; work: string } {
  const root = mkdtempSync(join(tmpdir(), "bp-harness-test-"));
  const game = join(root, "games", src.split("/").pop()!);
  cpSync(src, game, { recursive: true, filter: (s) => !s.includes("/.godot") && !s.includes("/addons/") });
  return { root, game, out: join(root, "out"), work: join(root, "work") };
}
