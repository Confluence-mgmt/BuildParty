/**
 * The backup schedule inside the party server (T-40): a backup every
 * `everyMs` (BACKUP_EVERY_MINUTES, default 15; 0 = off), pruned after each,
 * one at a time, and one last backup on shutdown (bounded by a timeout so a
 * stop never hangs). Failures are logged, never thrown into the server.
 */
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import { runBackup } from "./backup.ts";
import type { Manifest } from "./manifest.ts";
import { backupStoreFromEnv, minFreeBytesFromEnv, type DataPaths } from "./paths.ts";
import { prune } from "./prune.ts";

export interface Schedule {
  /** Runs a backup now (waits for one already running first). */
  runNow(reason?: Manifest["reason"]): Promise<Manifest | undefined>;
  /**
   * Stops the timer; with final, waits for a running backup and takes one
   * more ("shutdown", not pruned). The whole stop is bounded by timeoutMs.
   */
  stop(o?: { final?: boolean; timeoutMs?: number }): Promise<void>;
  readonly everyMs: number;
  readonly describe: string;
}

export function startBackups(o: { paths: DataPaths; objects: ObjectStore; everyMs: number; log?: (l: string) => void; now?: () => number; minFreeBytes?: number }): Schedule {
  const log = o.log ?? ((l: string) => console.log(l));
  let running: Promise<Manifest | undefined> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const once = (reason: Manifest["reason"]): Promise<Manifest | undefined> => {
    const p = (async () => {
      try {
        const m = await runBackup({ paths: o.paths, objects: o.objects, reason, now: o.now, log, minFreeBytes: o.minFreeBytes });
        if (reason !== "shutdown") await prune({ objects: o.objects, now: o.now, log });
        return m;
      } catch (e) {
        log(`[backup] FAILED (${reason}): ${(e as Error).message}`);
        return undefined;
      }
    })();
    running = p;
    void p.finally(() => {
      if (running === p) running = undefined;
    });
    return p;
  };

  const tick = () => {
    if (stopped) return;
    if (!running) void once("interval");
    timer = setTimeout(tick, o.everyMs);
    timer.unref();
  };
  timer = setTimeout(tick, o.everyMs);
  timer.unref();

  return {
    everyMs: o.everyMs,
    describe: o.objects.describe,
    async runNow(reason = "manual") {
      if (running) await running;
      return once(reason);
    },
    async stop({ final = false, timeoutMs = 25_000 } = {}) {
      stopped = true;
      if (timer) clearTimeout(timer);
      const work = (async () => {
        if (running) await running;
        if (final) await once("shutdown");
      })();
      let to: NodeJS.Timeout | undefined;
      const timeout = new Promise<"timeout">((res) => {
        to = setTimeout(() => res("timeout"), timeoutMs);
      });
      const r = await Promise.race([work.then(() => "done" as const), timeout]);
      if (to) clearTimeout(to);
      if (r === "timeout") log(`[backup] stop: backup still running after ${timeoutMs} ms; stopping without waiting${final ? " (the shutdown backup may be missing)" : ""}`);
    },
  };
}

/** The schedule as the party server runs it, from the environment; undefined when BACKUP_EVERY_MINUTES=0. */
export function startBackupsFromEnv(env: NodeJS.ProcessEnv, paths: DataPaths, log?: (l: string) => void): Schedule | undefined {
  const raw = env.BACKUP_EVERY_MINUTES ?? "15";
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error(`BACKUP_EVERY_MINUTES must be a number of minutes (0 = off), got ${raw}`);
  if (minutes === 0) return undefined;
  return startBackups({ paths, objects: backupStoreFromEnv(env, paths), everyMs: minutes * 60_000, log, minFreeBytes: minFreeBytesFromEnv(env) });
}
