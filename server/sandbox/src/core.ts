/**
 * T-26c: the parts of a sandboxed run shared by the app (run.ts, "userns"
 * mode) and the image's root supervisor (supervisor.ts, "uid" mode): the
 * command line that builds the jail, the watchdog that counts a run's
 * processes and memory through its PID namespace, and the clean-up of the
 * folders a run could write.
 *
 * Plain, erasable TypeScript with no imports outside node: (the supervisor
 * runs it with Node's own type stripping, as root, without the app's
 * dependencies).
 */
import { lchownSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const JAIL = fileURLToPath(new URL("./jail.sh", import.meta.url));

export type RunKind = "server" | "export" | "import";
export const KINDS: readonly RunKind[] = ["server", "export", "import"];

export interface Bind {
  path: string;
  rw: boolean;
}

export interface Limits {
  /** RLIMIT_CPU, seconds (0 = none). */
  cpuSeconds: number;
  /** Memory cap for the whole run (every process's RSS added up), MB; also RLIMIT_DATA at twice this. */
  memoryMb: number;
  /** Processes in the run's PID namespace before it is killed (a fork bomb). */
  maxProcs: number;
  /** RLIMIT_NPROC: processes and threads of the run's user. */
  nproc: number;
  /** RLIMIT_FSIZE, MB: the biggest file the run may write. */
  fileMb: number;
  /** Wall-clock timeout, ms (0 = none: the game server). */
  timeoutMs: number;
  /** Scheduling niceness (0 = the app's). */
  nice: number;
}

export const DEFAULT_LIMITS: Record<RunKind, Limits> = {
  // Game servers: no CPU-seconds or wall-clock cap (they run for hours; the game host's own watchdog caps CPU use).
  server: { cpuSeconds: 0, memoryMb: 768, maxProcs: 16, nproc: 512, fileMb: 256, timeoutMs: 0, nice: 0 },
  export: { cpuSeconds: 900, memoryMb: 1536, maxProcs: 16, nproc: 512, fileMb: 2048, timeoutMs: 600_000, nice: 0 },
  import: { cpuSeconds: 600, memoryMb: 1024, maxProcs: 16, nproc: 512, fileMb: 1024, timeoutMs: 300_000, nice: 0 },
};

/** What a run needs from the jail, whoever starts it. */
export interface JailPlan {
  kind: RunKind;
  cmd: string;
  args: string[];
  cwd: string;
  binds: Bind[];
  /** A network namespace with nothing in it (export, import). */
  noNetwork: boolean;
  limits: Limits;
}

const BAD_PATH = /^\/(proc|sys|dev|run)(\/|$)/;

/** Checks a plan's shape (the supervisor gets it over a socket). Throws on anything odd. */
export function checkPlan(p: JailPlan): void {
  if (!KINDS.includes(p.kind)) throw new Error(`bad kind ${String(p.kind)}`);
  const abs = (s: unknown) => typeof s === "string" && s.startsWith("/") && !s.includes("\n") && !s.includes("\0") && !s.split("/").includes("..");
  if (!abs(p.cmd)) throw new Error("cmd must be an absolute path");
  if (!abs(p.cwd)) throw new Error("cwd must be an absolute path");
  if (!Array.isArray(p.args) || p.args.some((a) => typeof a !== "string" || a.includes("\0"))) throw new Error("bad args");
  if (!Array.isArray(p.binds)) throw new Error("bad binds");
  for (const b of p.binds) {
    if (!abs(b.path) || BAD_PATH.test(b.path) || b.path === "/") throw new Error(`may not bind ${String(b.path)}`);
  }
  const atLeastOne = new Set<keyof Limits>(["memoryMb", "maxProcs", "nproc", "fileMb"]);
  for (const k of Object.keys(DEFAULT_LIMITS.server) as (keyof Limits)[]) {
    const v = p.limits?.[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < (atLeastOne.has(k) ? 1 : 0) || (k === "nice" && v > 19)) throw new Error(`bad limit ${k}`);
  }
}

/** Shallow binds first, so a deeper one is never hidden by a later bind of its parent. */
export function orderBinds(binds: Bind[]): Bind[] {
  const seen = new Map<string, Bind>();
  for (const b of binds) {
    const prev = seen.get(b.path);
    seen.set(b.path, { path: b.path, rw: b.rw || (prev?.rw ?? false) });
  }
  return [...seen.values()].sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
}

/**
 * The full command line: `unshare` (new mount, PID, IPC, UTS and, for export
 * and import, network namespaces; with `userns`, also a user namespace whose
 * root is the caller), then jail.sh (new root, drop to `cred`), then prlimit
 * and nice, then the command. Run it with the plan's env.
 */
export function jailArgv(plan: JailPlan, opts: { root: string; cred: string; userns: boolean }): string[] {
  const ns = ["unshare", ...(opts.userns ? ["--user", "--map-root-user"] : []), "--mount", "--pid", "--fork", "--kill-child", "--ipc", "--uts", ...(plan.noNetwork ? ["--net"] : [])];
  const l = plan.limits;
  const caps = [
    "prlimit",
    `--nproc=${Math.floor(l.nproc)}`,
    `--fsize=${Math.floor(l.fileMb) * 1024 * 1024}`,
    `--data=${Math.floor(l.memoryMb) * 2 * 1024 * 1024}`,
    "--core=0",
    ...(l.cpuSeconds ? [`--cpu=${Math.floor(l.cpuSeconds)}`] : []),
    "--",
  ];
  const nice = l.nice ? ["nice", "-n", String(Math.floor(l.nice)), "--"] : [];
  const specs = orderBinds(plan.binds).map((b) => `${b.rw ? "rw" : "ro"}:${b.path}`);
  return [...ns, "--", "bash", JAIL, opts.root, opts.cred, plan.cwd, ...specs, "--", ...caps, ...nice, plan.cmd, ...plan.args];
}

// --- PID namespace watchdog --------------------------------------------------

export function nsLink(pid: number, which: "pid" | "pid_for_children"): string | undefined {
  try {
    return readlinkSync(`/proc/${pid}/ns/${which}`);
  } catch {
    return undefined;
  }
}

let ownNs: string | undefined;
function selfNs(): string {
  ownNs ??= readlinkSync("/proc/self/ns/pid");
  return ownNs;
}

/** The PID namespace `unshare` made (once it has made it). */
export function childNs(unsharePid: number): string | undefined {
  const ns = nsLink(unsharePid, "pid_for_children");
  return ns && ns !== selfNs() ? ns : undefined;
}

/** A process's start time (clock ticks after boot), from /proc/<pid>/stat field 22. */
function startTime(pid: number): number {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export interface NsUsage {
  pids: number[];
  /** The command itself (PID 2 inside, after jail.sh's init), on the host's numbering. */
  init?: number;
  /** The namespace's init (PID 1 inside): killing it kills everything in the namespace. */
  reaper?: number;
  rssKb: number;
}

/** Every host process in the given PID namespaces, with their memory, in one pass over /proc. */
export function scanNamespaces(namespaces: Set<string>): Map<string, NsUsage> {
  const out = new Map<string, NsUsage>();
  if (!namespaces.size) return out;
  let names: string[];
  try {
    names = readdirSync("/proc");
  } catch {
    return out;
  }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    const pid = Number(n);
    const ns = nsLink(pid, "pid");
    if (!ns || !namespaces.has(ns)) continue;
    let status = "";
    try {
      status = readFileSync(`/proc/${pid}/status`, "utf8");
    } catch {
      continue;
    }
    const u = out.get(ns) ?? { pids: [], rssKb: 0 };
    u.pids.push(pid);
    u.rssKb += Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0);
    // NSpid: <host pid> <pid in the namespace>
    const inner = /^NSpid:\s+\d+\s+(\d+)\s*$/m.exec(status)?.[1];
    if (inner === "1") u.reaper = pid;
    else if (inner === "2") u.init = pid;
    out.set(ns, u);
  }
  return out;
}

export interface Watched {
  unsharePid: number;
  limits: Limits;
  ns?: string;
  init?: number;
  reaper?: number;
  /** Called once when a cap is crossed (the run is already being killed). */
  onCap(why: string): void;
  onInit?(pid: number): void;
  capped?: boolean;
}

/** One timer for every run: finds each run's namespace, kills it when it has too many processes or too much memory. */
export class Watchdog {
  private runs = new Set<Watched>();
  private timer: NodeJS.Timeout | undefined;
  private everyMs: number;

  constructor(everyMs = 250) {
    this.everyMs = everyMs;
  }

  add(w: Watched): void {
    this.runs.add(w);
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), this.everyMs);
      this.timer.unref();
    }
  }

  remove(w: Watched): void {
    this.runs.delete(w);
    if (!this.runs.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  tick(): void {
    const byNs = new Map<string, Watched>();
    for (const w of this.runs) {
      if (!w.ns) w.ns = childNs(w.unsharePid);
      if (w.ns && !w.capped) byNs.set(w.ns, w);
    }
    if (!byNs.size) return;
    let names: string[];
    try {
      names = readdirSync("/proc");
    } catch {
      return;
    }
    // One pass over /proc. A run over its process cap is killed as soon as it is seen (a fork bomb grows faster than a full scan).
    const seen = new Map<Watched, { n: number; rssKb: number; kids: { pid: number; ppid: number }[] }>();
    for (const name of names) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      const ns = nsLink(pid, "pid");
      const w = ns ? byNs.get(ns) : undefined;
      if (!w || w.capped) continue;
      const u = seen.get(w) ?? { n: 0, rssKb: 0, kids: [] };
      seen.set(w, u);
      if (++u.n > w.limits.maxProcs) {
        this.cap(w, `started more than ${w.limits.maxProcs} processes`);
        if ([...byNs.values()].every((x) => x.capped)) break;
        continue;
      }
      let status = "";
      try {
        status = readFileSync(`/proc/${pid}/status`, "utf8");
      } catch {
        continue;
      }
      u.rssKb += Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0);
      if (/^NSpid:\s+\d+\s+1\s*$/m.test(status)) w.reaper = pid;
      else u.kids.push({ pid, ppid: Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0) });
    }
    // The command: the init's first child (later children of the init are orphans it adopted).
    for (const [w, u] of seen) {
      if (w.capped || !w.reaper) continue;
      const kids = u.kids.filter((k) => k.ppid === w.reaper).map((k) => ({ pid: k.pid, start: startTime(k.pid) }));
      kids.sort((a, b) => a.start - b.start || a.pid - b.pid);
      const cmd = kids[0]?.pid;
      if (cmd && w.init === undefined) {
        w.init = cmd;
        w.onInit?.(cmd);
      }
    }
    for (const [w, u] of seen) {
      if (!w.capped && u.rssKb > w.limits.memoryMb * 1024) this.cap(w, `used ${Math.round(u.rssKb / 1024)} MB of memory, over the cap of ${w.limits.memoryMb} MB`);
    }
  }

  private cap(w: Watched, why: string): void {
    w.capped = true;
    killRun(w);
    w.onCap(why);
  }
}

/** Kills a whole run: its namespace's init (the kernel then kills everything in the namespace) and unshare. */
export function killRun(w: { unsharePid: number; reaper?: number; ns?: string }): void {
  const ns = w.ns ?? childNs(w.unsharePid);
  let reaper = w.reaper;
  if (ns && !reaper) reaper = scanNamespaces(new Set([ns])).get(ns)?.reaper;
  for (const pid of [reaper, w.unsharePid]) {
    if (!pid) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
}

// --- the run's folders -----------------------------------------------------------

/**
 * After a run: remove every symlink, FIFO, socket and device it left in a
 * folder it could write (the app reads and serves those folders, and would
 * follow a link to its own database). Never follows a link. Returns what it
 * removed, relative to the folder.
 */
/** godotEnv()'s own link from a run's HOME to the export templates: the app made it, and it only matters inside the jail. */
export const KEEP_LINKS = new Set([".local/share/godot/export_templates"]);

export function sweep(dir: string): string[] {
  const removed: string[] = [];
  const walk = (d: string, rel: string) => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try {
        st = lstatSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p, rel ? `${rel}/${n}` : n);
      else if (st.isSymbolicLink() && KEEP_LINKS.has(rel ? `${rel}/${n}` : n)) continue;
      else if (!st.isFile()) {
        rmSync(p, { force: true });
        removed.push(rel ? `${rel}/${n}` : n);
      }
    }
  };
  walk(dir, "");
  return removed;
}

/**
 * lchown everything under `dir` (and `dir`) to uid:gid without following
 * links. With `share` (handing a folder to a run), folders also get group
 * rwx and setgid (the group, the app's, keeps reading and writing; new files
 * keep the group) and files group rw; other bits stay, so a folder a later run
 * reads keeps working. Without it (handing back), setgid comes off again.
 */
export function chownTree(dir: string, uid: number, gid: number, share = false): void {
  const visit = (p: string) => {
    let st;
    try {
      st = lstatSync(p);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) return;
    try {
      lchownSync(p, uid, gid);
    } catch {
      /* raced away */
    }
    const mode = st.mode & 0o7777 & ~0o4000;
    if (st.isDirectory()) {
      chmodSync(p, share ? mode | 0o2770 : mode & ~0o2000);
      let names: string[] = [];
      try {
        names = readdirSync(p);
      } catch {
        return;
      }
      for (const n of names) visit(join(p, n));
    } else if (share && st.isFile()) {
      chmodSync(p, (mode & ~0o2000) | 0o060);
    }
  };
  visit(dir);
}
