/**
 * T-47: which workers build a party's game, and the real ones.
 *
 * BP_WORKERS = real | dry (decision 0047):
 * - real when ANTHROPIC_API_KEY is set and NODE_ENV=production or BP_WORKERS=real;
 * - paused when real is asked for (production, or BP_WORKERS=real) but there
 *   is no key: nothing crashes, the host is told "AI building is paused" and
 *   the admin health page flags it;
 * - dry otherwise (CI, local runs without a key): T-15's stand-ins, labelled
 *   dry in the logs and in each task's evidence.
 *
 * The real path runs one harness task (lead, worker, gates through the T-34
 * engine adapter) in a child process (src/worker-main.ts) whose environment
 * holds only what a worker needs (`workerEnv`): the party server's own
 * secrets never reach it (T-26b, T-26c). Before any spend the child checks
 * that worker tool processes can be isolated (T-26e `workerIsolation`) and
 * refuses (exit 3) where they can't.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessCall, HarnessOutcome, HarnessRunner } from "../../agents/producer/src/adapter.ts";
import { meteredRunner } from "../../budget/src/registry.ts";
import { contTree, FriendsFirst } from "./friend-first.ts";
import { workerEnv } from "./worker-env.ts";

const REPO_ROOT_DIR = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

export type WorkersMode = "real" | "dry";

export interface WorkersSetting {
  mode: WorkersMode;
  /** Real workers were asked for but cannot run (no key): AI building is paused. */
  paused: boolean;
  /** Why this mode, in plain words (logged at boot, shown on the admin health page). */
  reason: string;
}

/** The paused notice's words (T-48: no money words for players and hosts). */
export const PAUSED_TEXT = "AI building is paused right now. Your plan and tasks are saved, and building picks up as soon as it's back.";
export const PAUSED_CODE = "ai-paused";

/** The mode matrix (tests/workers-mode.test.ts). Throws on a BP_WORKERS value that is neither. */
export function workersMode(env: NodeJS.ProcessEnv = process.env): WorkersSetting {
  const raw = (env.BP_WORKERS ?? "").trim().toLowerCase();
  if (raw && raw !== "real" && raw !== "dry") throw new Error(`BP_WORKERS must be real or dry, got ${env.BP_WORKERS}`);
  const key = !!env.ANTHROPIC_API_KEY;
  const prod = env.NODE_ENV === "production";
  if (raw === "dry") return { mode: "dry", paused: false, reason: "BP_WORKERS=dry: stand-in workers, $0" };
  const asked = raw === "real" || prod;
  if (!asked) return { mode: "dry", paused: false, reason: "not production and BP_WORKERS is not real: stand-in workers, $0" };
  const why = raw === "real" ? "BP_WORKERS=real" : "NODE_ENV=production";
  if (!key) return { mode: "real", paused: true, reason: `${why} but ANTHROPIC_API_KEY is not set: AI building is paused` };
  return { mode: "real", paused: false, reason: `${why} with ANTHROPIC_API_KEY: real Claude workers` };
}

export { workerEnv } from "./worker-env.ts";

/** What the real child gets on stdin. */
export interface RealTask {
  call: HarnessCall;
  /** Worker copies; must be under the sandbox supervisor's roots (/tmp or /data). */
  workRoot: string;
  /** T-54b failure memory for this party (one folder per party, outside any sandboxed folder). */
  attemptsDir: string;
  caps?: { taskUsd?: number; workerUsd?: number; attempts?: number };
}

export interface RealRunnerOptions {
  partyId: string;
  /** Root of the per-party worker copies (default <BP_WORK_ROOT or /tmp>/bp-workers). */
  workRoot?: string;
  /** Root of the per-party failure memory (default <data>/attempts). */
  attemptsRoot: string;
  caps?: RealTask["caps"];
  /** Runs one task; default: the child process (src/worker-main.ts). Tests pass the in-process `runRealTask`. */
  exec?: (t: RealTask) => Promise<HarnessOutcome>;
  log?: (line: string) => void;
  /** Wall-clock limit for one task's worker child (default WORKER_WALL_MS); past it the child's process group is killed. */
  wallMs?: number;
  /** T-98: pause this party's plan-task workers while a friend's change runs (default on for the child runner). */
  friendsFirst?: boolean;
}

/** A task's worker child may run this long before it is killed (a hung worker must never hold the merge queue). */
export const WORKER_WALL_MS = 20 * 60_000;

/** Supervisor roots worker copies may live under (T-26e: copies and --out under /tmp or /data, never /app/build). */
export const SUPERVISOR_ROOTS = ["/tmp", "/data"];

export function underRoots(p: string, roots = SUPERVISOR_ROOTS): boolean {
  const abs = resolve(p);
  return roots.some((r) => {
    const rel = relative(r, abs);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
}

/** The party's failure-memory folder: <root>/<party id>. Party ids are checked so no id can climb out. */
export function partyAttemptsDir(root: string, partyId: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(partyId)) throw new Error(`bad party id for the attempts folder: ${JSON.stringify(partyId)}`);
  return join(resolve(root), partyId);
}

/**
 * The real harness runner for one party: every call (a lane task, a call-out
 * fix, a playtest follow-up) runs the real harness, metered on the party's
 * usage (T-32c). The caller (src/agents.ts) adds admission control and the
 * merge queue around it.
 */
export function realHarnessRunner(o: RealRunnerOptions): HarnessRunner {
  const workRoot = resolve(o.workRoot ?? join(process.env.BP_WORK_ROOT || "/tmp", "bp-workers"), o.partyId);
  const attemptsDir = partyAttemptsDir(o.attemptsRoot, o.partyId);
  const exec = o.exec ?? childExec(o.log, process.env, o.wallMs, runnerQueue(o));
  const log = o.log ?? (() => undefined);
  return meteredRunner(async (call) => {
    mkdirSync(workRoot, { recursive: true });
    mkdirSync(attemptsDir, { recursive: true });
    log(`[workers] real ${call.taskId} (${call.laneId}): ${call.task.slice(0, 120)}`);
    const r = await exec({ call, workRoot, attemptsDir, ...(o.caps ? { caps: o.caps } : {}) });
    log(`[workers] real ${call.taskId}: ${r.status}${r.failedGate ? ` at ${r.failedGate}` : ""}, $${(r.cost?.usd ?? 0).toFixed(2)}`);
    return Object.assign(r, { workers: "real" as const });
  }, o.partyId);
}

/** T-47 item 5: no key in production. Nothing runs; the outcome says paused, and the adapter parks the task. */
export function pausedRunner(log?: (line: string) => void): HarnessRunner {
  return async (call) => {
    log?.(`[workers] paused: ${call.taskId} waits (no ANTHROPIC_API_KEY)`);
    return { status: "error", paused: true, error: PAUSED_TEXT, failureReport: PAUSED_TEXT };
  };
}

/** Runs src/worker-main.ts as a child with `workerEnv`, the task on stdin, the HarnessResult JSON on stdout. */
export function childExec(log?: (line: string) => void, env: NodeJS.ProcessEnv = process.env, wallMs = WORKER_WALL_MS, friendsFirst?: FriendsFirst): (t: RealTask) => Promise<HarnessOutcome> {
  return (t) =>
    runChild(process.execPath, ["--import", "tsx", join(REPO_ROOT_DIR, "server/app/src/worker-main.ts")], {
      cwd: join(REPO_ROOT_DIR, "server/app"),
      env: workerEnv(env),
      input: JSON.stringify(t),
      wallMs,
      ...(log ? { log } : {}),
      ...(friendsFirst ? { priority: { q: friendsFirst, friend: isFriendTask(t.call.taskId) } } : {}),
    });
}

/** T-98: the runner's friends-first queue: the party's own, or none with `friendsFirst: false`. */
export function runnerQueue(o: Pick<RealRunnerOptions, "partyId" | "log" | "friendsFirst">): FriendsFirst | undefined {
  return o.friendsFirst === false ? undefined : friendsFirstFor(o.partyId, o.log);
}

/** T-98: one FriendsFirst per party, so every runner of the party (lane tasks, call-outs) shares it. Kept for the process's life (runners hold it); a few bytes per party. */
const FRIENDS_FIRST = new Map<string, FriendsFirst>();
export function friendsFirstFor(partyId: string, log?: (line: string) => void): FriendsFirst {
  let q = FRIENDS_FIRST.get(partyId);
  if (!q) FRIENDS_FIRST.set(partyId, (q = new FriendsFirst(undefined, log)));
  return q;
}

/** A friend's own change (a call-out, request or follow-up: ids "t-..."), not one of the plan's tasks ("P-..."). */
export function isFriendTask(taskId: string): boolean {
  return taskId.startsWith("t-");
}

/**
 * Starts one worker child in its own process group, writes `input` on stdin and
 * parses its stdout as the outcome. Exit 3 is a refusal; past `wallMs` the whole
 * group is killed and the outcome says the worker ran out of time.
 */
export function runChild(cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; input: string; wallMs: number; log?: (line: string) => void; priority?: { q: FriendsFirst; friend: boolean } }): Promise<HarnessOutcome> {
  return new Promise((res) => {
    // T-98: a worker the party may pause keeps its tool-run and check timeouts in running time (server/sandbox/src/pausable.ts).
    const env = o.priority ? { ...o.env, BP_PAUSABLE: "1" } : o.env;
    const p = spawn(cmd, args, { cwd: o.cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const kill = () => {
      timedOut = true;
      if (p.pid && o.priority) contTree(p.pid); // a stopped tree must run to die cleanly
      try {
        if (p.pid) process.kill(-p.pid, "SIGKILL");
      } catch {
        p.kill("SIGKILL");
      }
    };
    // T-98: the wall clock stops while a plan worker is paused for a friend's change.
    let left = o.wallMs;
    let since = Date.now();
    let timer: NodeJS.Timeout | undefined = setTimeout(kill, left);
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (p.pid) o.priority?.q.remove(p.pid);
    };
    if (p.pid && o.priority) {
      o.priority.q.add(p.pid, o.priority.friend, {
        paused: () => {
          if (timer) clearTimeout(timer);
          timer = undefined;
          left -= Date.now() - since;
        },
        resumed: () => {
          since = Date.now();
          if (!timedOut) timer = setTimeout(kill, Math.max(0, left));
        },
      });
    }
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => {
      stderr += d;
      for (const l of String(d).split("\n")) if (l.trim()) o.log?.(l);
    });
    p.on("error", (e) => {
      clear();
      res({ status: "error", error: `could not start the worker: ${e.message}` });
    });
    // The pid may be reused once the child exits: leave the queue then, not only at close.
    p.on("exit", () => {
      if (p.pid) o.priority?.q.remove(p.pid);
    });
    p.on("close", (code) => {
      clear();
      if (timedOut) {
        const why = `the worker ran out of time (${Math.round(o.wallMs / 60_000)} min)`;
        res({ status: "error", error: why, failureReport: why });
        return;
      }
      try {
        res(JSON.parse(stdout) as HarnessOutcome);
      } catch {
        const why = code === 3 ? "real workers refused: worker tool processes cannot be isolated here" : `the worker exited ${code}`;
        res({ status: "error", error: `${why}: ${(stderr || stdout).slice(-1200)}`, failureReport: why });
      }
    });
    p.stdin.on("error", () => undefined);
    p.stdin.end(o.input);
  });
}

/** Copies a record's frames into `dest` and returns their names (the party server serves them under /play). */
export function copyFrames(frames: string[], dest: string): string[] {
  mkdirSync(dest, { recursive: true });
  return frames.filter((f) => existsSync(f)).map((f, i) => {
    const name = `${String(i + 1).padStart(2, "0")}-${basename(f).replace(/[^A-Za-z0-9._-]/g, "_")}`;
    cpSync(f, join(dest, name));
    return name;
  });
}
