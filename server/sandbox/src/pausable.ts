/**
 * T-98: timeouts that do not count time this process spent stopped.
 *
 * The party pauses a plan task's worker (SIGSTOP on its whole process tree,
 * server/app/src/friend-first.ts) while a friend's change runs. A plain
 * setTimeout keeps counting through the pause, so on SIGCONT every overdue
 * tool-run or check timeout would fire at once and kill a run that had
 * barely used its time.
 *
 * Only on when BP_PAUSABLE=1 (the party sets it for its worker children);
 * everywhere else this is a plain setTimeout. A stop is known for sure by
 * the SIGCONT that ends it (a busy event loop is not a stop): the SIGCONT
 * handler adds the time since the last heartbeat (minus one beat). A stop
 * alone is under-counted by at most BEAT_MS; a stop that overlaps a blocked
 * event loop also counts the blocked time (the timeout runs that much longer;
 * the worker's outer wall still bounds it). Each timer keeps
 * a deadline in running time and, when it fires, re-arms for what is left.
 */
import { performance } from "node:perf_hooks";

const BEAT_MS = 500;

let stoppedMs = 0;
let lastBeat = performance.now();
let started = false;

function start(): void {
  if (started) return;
  started = true;
  lastBeat = performance.now();
  // The beat stamps in the check phase (setImmediate), after the poll phase where a pending SIGCONT is handled,
  // so the first beat after a resume can't hide the stop from the handler.
  setInterval(() => setImmediate(() => (lastBeat = performance.now())), BEAT_MS).unref();
  process.on("SIGCONT", () => {
    const now = performance.now();
    stoppedMs += Math.max(0, now - lastBeat - BEAT_MS);
    lastBeat = now;
  });
}

/** Whether timers here skip stopped time (BP_PAUSABLE=1). */
export function pausableOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BP_PAUSABLE === "1";
}

/** Milliseconds this process has spent stopped so far (0 when off). */
export function stoppedSoFar(): number {
  return stoppedMs;
}

export interface PausableTimer {
  clear(): void;
}

/**
 * Like setTimeout(fn, ms), but with BP_PAUSABLE=1 time the process spent
 * stopped does not count. `unref` as for a Node timer.
 */
export function pausableTimeout(fn: () => void, ms: number, o: { unref?: boolean } = {}): PausableTimer {
  let t: NodeJS.Timeout | undefined;
  let cleared = false;
  if (!pausableOn()) {
    t = setTimeout(fn, ms);
    if (o.unref) t.unref();
    return { clear: () => clearTimeout(t) };
  }
  start();
  const t0 = performance.now();
  const base = stoppedMs;
  const arm = (wait: number) => {
    t = setTimeout(
      () =>
        // After the poll phase, so a SIGCONT that just woke the process is already counted.
        setImmediate(() => {
          if (cleared) return;
          const ran = performance.now() - t0 - (stoppedMs - base);
          const left = ms - ran;
          if (left > 1) arm(left);
          else fn();
        }),
      wait,
    );
    if (o.unref) t.unref();
  };
  arm(ms);
  return {
    clear: () => {
      cleared = true;
      if (t) clearTimeout(t);
    },
  };
}
