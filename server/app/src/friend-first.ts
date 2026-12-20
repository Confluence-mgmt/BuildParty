/**
 * Friends first (T-98): while a friend's own change (a call-out or request)
 * runs, the party's plan-task workers are paused (SIGSTOP on the worker child
 * and every process under it, including sandboxed tool runs), and resumed
 * (SIGCONT) when no friend's change is running. A paused worker's wall clock
 * stops too, so the plan task loses no time.
 *
 * Measured cause: clean series 2 run 2 (docs/progress/T-96.md). A plan task
 * (an arena upgrade screen) started 8 s before a friend's "add a shield
 * pickup"; both shared the 4-core runner and both hit the 12-minute worker
 * wall at the same moment. The plan already yields before starting a new task
 * (realize.ts yieldWhile); this covers the task that was already running.
 */
import { readdirSync, readFileSync } from "node:fs";

export interface Pausable {
  /** Called once the process tree is stopped. */
  paused(): void;
  /** Called once the process tree runs again. */
  resumed(): void;
}

/** Parent pid of every process this user can see (Linux /proc); empty elsewhere. */
function parents(): Map<number, number> {
  const out = new Map<number, number>();
  let names: string[];
  try {
    names = readdirSync("/proc");
  } catch {
    return out;
  }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const stat = readFileSync(`/proc/${n}/stat`, "utf8");
      // pid (comm) state ppid ...: comm may hold spaces and parentheses, so read after the last ")".
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      out.set(Number(n), ppid);
    } catch {
      // The process ended meanwhile.
    }
  }
  return out;
}

/** `pid` and every process under it, parents before children. */
export function processTree(pid: number): number[] {
  const kids = new Map<number, number[]>();
  for (const [p, pp] of parents()) kids.set(pp, [...(kids.get(pp) ?? []), p]);
  const out: number[] = [];
  const walk = (p: number) => {
    out.push(p);
    for (const k of kids.get(p) ?? []) walk(k);
  };
  walk(pid);
  return out;
}

function signalAll(pids: number[], sig: NodeJS.Signals): void {
  for (const p of pids) {
    try {
      process.kill(p, sig);
    } catch {
      // Gone already.
    }
  }
}

/** Stops a process tree: the root first (so it starts nothing new), then twice over its tree to catch late children. */
export function stopTree(pid: number): void {
  signalAll([pid], "SIGSTOP");
  for (let i = 0; i < 2; i++) signalAll(processTree(pid), "SIGSTOP");
}

/** Resumes a process tree: children first, the root last. */
export function contTree(pid: number): void {
  signalAll(processTree(pid).reverse(), "SIGCONT");
}

export class FriendsFirst {
  private friends = new Set<number>();
  private plans = new Map<number, { hooks?: Pausable; paused: boolean }>();
  constructor(
    private readonly sig: { stop: (pid: number) => void; cont: (pid: number) => void } = { stop: stopTree, cont: contTree },
    private readonly log?: (line: string) => void,
  ) {}

  /** A worker child started; `friend` when it runs a friend's own change. */
  add(pid: number, friend: boolean, hooks?: Pausable): void {
    if (friend) this.friends.add(pid);
    else this.plans.set(pid, { ...(hooks ? { hooks } : {}), paused: false });
    this.apply();
  }

  /** A worker child ended. */
  remove(pid: number): void {
    this.friends.delete(pid);
    this.plans.delete(pid);
    this.apply();
  }

  /** Pids of the plan workers paused now (for tests and the log). */
  pausedPids(): number[] {
    return [...this.plans].filter(([, p]) => p.paused).map(([pid]) => pid);
  }

  private apply(): void {
    const hold = this.friends.size > 0;
    for (const [pid, p] of this.plans) {
      if (hold && !p.paused) {
        this.sig.stop(pid);
        p.paused = true;
        p.hooks?.paused();
        this.log?.(`[workers] plan worker ${pid} paused: a friend's change runs first`);
      } else if (!hold && p.paused) {
        this.sig.cont(pid);
        p.paused = false;
        p.hooks?.resumed();
        this.log?.(`[workers] plan worker ${pid} resumed`);
      }
    }
  }
}
