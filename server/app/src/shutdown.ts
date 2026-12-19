/**
 * Graceful shutdown (T-40, T-44). The order matters:
 *
 * 1. drain: /health answers 503, so Fly's proxy stops sending new traffic;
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
  now?: () => number;
  log?: (line: string) => void;
}

export async function gracefulShutdown(steps: ShutdownSteps, opts: ShutdownOptions = {}): Promise<{ ok: boolean }> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? ((l: string) => console.error(l));
  const deadline = now() + (opts.budgetMs ?? 27_000);
  let ok = true;
  const attempt = async (what: string, fn: () => unknown) => {
    try {
      await fn();
    } catch (e) {
      ok = false;
      log(`[buildparty] shutdown: ${what} failed: ${(e as Error).message ?? e}`);
    }
  };
  await attempt("drain", () => steps.drain());
  await attempt("closing the party server (worlds save)", () => steps.closeApp());
  await attempt("closing the world store", () => steps.closeWorlds());
  await attempt("the final backup", () => steps.finalBackup(Math.max(1_000, deadline - now())));
  return { ok };
}
