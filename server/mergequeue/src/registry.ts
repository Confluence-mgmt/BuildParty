/**
 * T-20b: one merge queue per game. The queue is the only writer of its live
 * folder (decision 0023), so a second queue on the same game, or on the same
 * folder under another name, would merge over the first one's changes. The
 * party server asks this registry for a game's queue instead of making one.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { MergeQueue } from "./queue.ts";
import type { MergeQueueOptions } from "./types.ts";

export class GameQueues {
  private byGame = new Map<string, MergeQueue>();
  private byDir = new Map<string, string>();

  /** The game's queue, made on first use. Throws when another game's queue already writes that folder. */
  get(game: string, make: () => MergeQueueOptions): MergeQueue {
    const have = this.byGame.get(game);
    if (have) return have;
    const opts = make();
    if (opts.game !== game) throw new Error(`queue options are for ${opts.game}, not ${game}`);
    mkdirSync(opts.liveDir, { recursive: true });
    const dir = realpathSync(opts.liveDir);
    const owner = this.byDir.get(dir);
    if (owner !== undefined) throw new Error(`${opts.liveDir} already has a merge queue (game ${owner}): one queue per game folder`);
    const q = new MergeQueue(opts);
    this.byGame.set(game, q);
    this.byDir.set(dir, game);
    return q;
  }

  has(game: string): boolean {
    return this.byGame.has(game);
  }

  /** Forgets a game's queue (its folder may get a new one). */
  drop(game: string): void {
    if (!this.byGame.delete(game)) return;
    for (const [dir, g] of this.byDir) if (g === game) this.byDir.delete(dir);
  }
}
