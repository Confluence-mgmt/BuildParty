/**
 * WorldSession: the hook point between a running game server and the
 * WorldStore (T-24). The game host (T-22's `GameHost`, local adapter) uses it
 * like this:
 *
 *   const session = worlds.session(partyId, gameSlug, { gameVersion });
 *   const child = spawn(godot, [...base, "--", "--server", ..., ...session.args()]);
 *   session.attach(child);            // ingests saves every few seconds and on exit
 *   ...
 *   await session.stop(child);        // asks the game to save and quit, then ingests
 *
 * The game decides when to save (autosave while players are in, the last
 * player leaving, a stop request); the session only collects the files, so a
 * server killed mid-session loses at most one autosave interval.
 */
import { EventEmitter } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IngestResult, LaunchSpec, LoadReport, SaveRow, WorldRow, WorldStore } from "./store.ts";

/** The bit of a ChildProcess the session needs. */
export interface GameProcess {
  exitCode: number | null;
  signalCode?: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
}

export interface WorldSessionOptions {
  gameVersion?: string;
  /** Game autosave interval while players are in (seconds). */
  autosaveSeconds?: number;
  /** How often the session collects new save files (ms). Default 2000. */
  ingestEveryMs?: number;
}

export interface WorldSessionEvents {
  saved: [SaveRow];
  loaded: [LoadReport];
  /** A load notice for the Board (fallback to an older save, or a migration). */
  notice: [string];
  rejected: [{ file: string; error: string }];
}

export class WorldSession extends EventEmitter<WorldSessionEvents> {
  readonly world: WorldRow;
  readonly launch: LaunchSpec;
  private timer: NodeJS.Timeout | undefined;
  private everyMs: number;

  constructor(
    private store: WorldStore,
    partyId: string,
    gameSlug: string,
    opts: WorldSessionOptions = {},
  ) {
    super();
    this.world = store.world(partyId, gameSlug);
    // Collect anything a crashed run left behind before laying out the next start.
    this.collect();
    this.launch = store.prepareLaunch(this.world.id, { gameVersion: opts.gameVersion, autosaveSeconds: opts.autosaveSeconds });
    this.everyMs = opts.ingestEveryMs ?? 2000;
  }

  /** Godot user args for the game server (after `--`). */
  args(): string[] {
    return [...this.launch.args];
  }

  /** Start collecting saves from a running game server; collects once more when it exits. */
  attach(proc: GameProcess): void {
    this.detach();
    this.timer = setInterval(() => this.collect(), this.everyMs);
    this.timer.unref?.();
    proc.once("exit", () => {
      this.detach();
      this.collect();
    });
  }

  detach(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Ask the running game to save now (reason "request"). */
  requestSave(): void {
    writeFileSync(join(this.launch.outDir, "request"), "save");
  }

  /**
   * Ask the game to save and quit; if it has not exited after `timeoutMs`,
   * kill it (the last autosave still stands). Then collect.
   */
  async stop(proc: GameProcess, timeoutMs = 5000): Promise<void> {
    if (proc.exitCode === null && !proc.signalCode) {
      const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
      writeFileSync(join(this.launch.outDir, "request"), "quit");
      const t = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
      await exited;
      clearTimeout(t);
    }
    this.detach();
    this.collect();
  }

  /** Take in new save files now. */
  collect(): IngestResult {
    if (!existsSync(this.store.outDir(this.world.id))) return { added: [], rejected: [] };
    const r = this.store.ingest(this.world.id);
    for (const s of r.added) this.emit("saved", s);
    for (const x of r.rejected) this.emit("rejected", x);
    if (r.loaded) {
      this.emit("loaded", r.loaded);
      if (r.loaded.notice) this.emit("notice", r.loaded.notice);
    }
    return r;
  }
}
