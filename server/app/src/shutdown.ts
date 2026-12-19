/**
 * Graceful shutdown (T-40, T-44). The order matters:
 *
 * 1. drain: /health answers 503 for `drainMs` (2 s) before the listener
 *    closes, for health probes already on their way (Fly itself stops
 *    routing on the kill signal; with one machine there is nowhere else);
 * 2. close the party server: rooms close, and each running game server is
 *    asked to save its world and quit (server/gamehost stop);
 * 3. close the world store (its SQLite);
 * 4. the final backup, with whatever is left of the budget (at least 1 s),
 *    even when an earlier step failed.
 *
 * The budget (27 s) stays under Fly's kill_timeout (30 s, deploy/fly.toml).
 */
export interface ShutdownSteps {
  drain(): void;
  closeApp(): Promise<void>;
  closeWorlds(): void;
  finalBackup(timeoutMs: number): Promise<void>;
}

export interface ShutdownOptions {
  budgetMs?: number;
  /** How long /health answers 503 before the listener closes (default 2 s). */
  drainMs?: number;
  /** Kept for the final backup: the closing steps time out this long before the deadline (default 5 s). */
  backupReserveMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export async function gracefulShutdown(steps: ShutdownSteps, opts: ShutdownOptions = {}): Promise<{ ok: boolean }> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((l: string) => console.error(l));
  const deadline = now() + (opts.budgetMs ?? 27_000);
  const reserve = opts.backupReserveMs ?? 5_000;
  let ok = true;
  const attempt = async (what: string, fn: () => unknown, until?: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = Promise.resolve().then(fn);
      if (until === undefined) await work;
      else {
        const left = Math.max(0, until - now());
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out after ${left} ms`)), left);
        });
        work.catch(() => {});
        await Promise.race([work, timeout]);
      }
    } catch (e) {
      ok = false;
      log(`[buildparty] shutdown: ${what} failed: ${(e as Error).message ?? e}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  await attempt("drain", async () => {
    steps.drain();
    const wait = Math.max(0, Math.min(opts.drainMs ?? 2_000, deadline - reserve - now()));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  });
  await attempt("closing the party server (worlds save)", () => steps.closeApp(), deadline - reserve);
  await attempt("closing the world store", () => steps.closeWorlds(), deadline - reserve);
  await attempt("the final backup", () => steps.finalBackup(Math.max(1_000, deadline - now())));
  return { ok };
}
