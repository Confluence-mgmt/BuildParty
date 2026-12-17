/**
 * T-29 gallery hooks that need other parts of the server: the newest world
 * screenshot as a game's default cover (T-24 thumbnails), and a new cover
 * picture through T-25's asset router (the keyless placeholder unless an
 * image provider key is set).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetRouter } from "../../assets/src/index.ts";
import type { WorldStore } from "../../worlds/src/index.ts";

/** The newest thumbnail of any world these parties played of this game. */
export function worldScreenshot(worlds: WorldStore): (gameId: string, partyIds: string[]) => Buffer | undefined {
  return (gameId, partyIds) => {
    const all = partyIds.flatMap((p) => worlds.listWorlds(p)).filter((w) => w.gameSlug === gameId && w.hasThumbnail);
    all.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
    for (const w of all) {
      const path = worlds.thumbnailPath(w.worldId);
      if (existsSync(path)) return readFileSync(path);
    }
    return undefined;
  };
}

/** Used when a game has no style bible with a palette. */
const DEFAULT_STYLE = "# Style bible\n\n## Palette\n\n- #1d2b53 night\n- #7e2553 plum\n- #ff77a8 glow\n- #ffec27 gold\n";

/** A 1200x630 cover (the link-preview size) in the game's style. */
export function assetCover(o: { providers?: ConstructorParameters<typeof AssetRouter>[0]["providers"] } = {}) {
  return async (i: { gameId: string; title: string; pitch: string; styleBible?: string }): Promise<Buffer> => {
    const dir = mkdtempSync(join(tmpdir(), "bp-cover-"));
    try {
      const r = await new AssetRouter({ gameDir: dir, providers: o.providers, log: () => undefined }).generate({
        kind: "style-frame",
        prompt: `Cover art for the game "${i.title}": ${i.pitch}`,
        styleBible: /#[0-9a-fA-F]{6}\b/.test(i.styleBible ?? "") ? i.styleBible! : DEFAULT_STYLE,
        size: { width: 1200, height: 630 },
        name: "cover",
      });
      return readFileSync(r.path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
