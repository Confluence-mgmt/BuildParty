/**
 * T-98: timeouts that do not count time this process spent stopped.
 *
 * The party pauses a plan task's worker (SIGSTOP on its whole process tree,
 * server/app/src/friend-first.ts) while a friend's change runs. A plain
 * setTimeout keeps counting wall time through the pause, so on SIGCONT every
 * overdue tool-run or check timeout would fire at once and kill a run that
 * had barely used its time. A heartbeat notices the gaps (a tick that comes
 * far later than scheduled means the process was stopped); a timer that fires
 * late re-arms itself for the stopped time it saw.
 */

const BEAT_MS = 500;
/** A gap longer than this between heartbeats counts as stopped time (a busy event loop alone stays well under it). */
const GAP_MS = 2_000;

let stoppedMs = 0;
let lastBeat = Date.now();
let beat: NodeJS.Timeout | undefined;

/** Folds the gap since the last heartbeat into the stopped total. Safe to call any time. */
function sync(now = Date.now()): void {
  const gap = now - lastBeat;
  if (gap > GAP_MS) stoppedMs += gap - BEAT_MS;
  lastBeat = now;
}

function ensureBeat(): void {
  if (beat) return;
  lastBeat = Date.now();
  beat = setInterval(() => sync(), BEAT_MS);
  beat.unref();
}

/** Milliseconds this process has spent stopped (as seen by the heartbeat) so far. */
export function stoppedSoFar(): number {
  sync();
  return stoppedMs;
}

export interface PausableTimer {
  clear(): void;
}

/**
 * Like setTimeout(fn, ms), but time the process spent stopped does not count.
 * `unref` as for a Node timer.
 */
export function pausableTimeout(fn: () => void, ms: number, o: { unref?: boolean } = {}): PausableTimer {
  ensureBeat();
  let t: NodeJS.Timeout | undefined;
  let cleared = false;
  let owed = stoppedSoFar();
  const arm = (wait: number) => {
    t = setTimeout(() => {
      const now = stoppedSoFar();
      const extra = now - owed;
      owed = now;
      if (extra > 0 && !cleared) return arm(extra);
      if (!cleared) fn();
    }, wait);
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
