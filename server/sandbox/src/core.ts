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
import { chmodSync, lchownSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const JAIL = fileURLToPath(new URL("./jail.sh", import.meta.url));

/**
 * "worker" (T-26e, decision 0026e): a studio harness tool process (health
 * checks, Godot checks, the playtest gate, later the worker's own tools). It
 * sees only the folders the harness names (no binds worked out from its
 * arguments), never has a network, and may run a shell or Python.
 */
export type RunKind = "server" | "export" | "import" | "worker";
export const KINDS: readonly RunKind[] = ["server", "export", "import", "worker"];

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
  // A whole health check (import, GUT, web export, screenshot under Xvfb) is one run: more processes than a Godot run.
  worker: { cpuSeconds: 900, memoryMb: 4096, maxProcs: 64, nproc: 1024, fileMb: 2048, timeoutMs: 600_000, nice: 0 },
};

/** What a run needs from the jail, whoever starts it. */
export interface JailPlan {
  kind: RunKind;
  cmd: string;
  args: string[];
  cwd: string;
  binds: Bind[];
  /** A network namespace with nothing in it (export, import, worker). */
  noNetwork: boolean;
  limits: Limits;
  /** T-26e: a host folder mounted as the run's /tmp (writable), instead of a fresh tmpfs. */
  tmp?: string;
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
  if (p.tmp !== undefined && (!abs(p.tmp) || BAD_PATH.test(p.tmp) || p.tmp === "/")) throw new Error(`may not use ${String(p.tmp)} as /tmp`);
  if (p.kind === "worker" && !p.noNetwork) throw new Error("worker runs never have a network");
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
  const sorted = [...seen.values()].sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  // A bind inside another adds nothing unless it makes a read-only folder writable. Dropping the rest
  // also keeps single-file binds from going stale when the host replaces the file by rename.
  const kept: Bind[] = [];
  for (const b of sorted) {
    const parent = kept.filter((k) => b.path.startsWith(`${k.path}/`)).sort((x, y) => y.path.length - x.path.length)[0];
    if (!parent || (b.rw && !parent.rw)) kept.push(b);
  }
  return kept;
}

// --- the run's env (T-26g, decision 0026g) ------------------------------------

/** The PATH `unshare` and jail.sh run with: never the run's own (it would pick which mount, setpriv and chroot run as root). */
export const JAIL_PATH = "/usr/sbin:/usr/bin:/sbin:/bin";
/** The run's own variables travel to jail.sh under this prefix, which no shell or loader reads; jail.sh applies them after the uid drop. */
export const RUNENV_PREFIX = "BP_RUNENV_";
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Names that make a shell or the dynamic loader run code or change how it parses: refused for every run, whoever asks. */
export const REFUSED_ENV = /^(LD_[A-Z0-9_]*|BASH_ENV|ENV|GCONV_PATH|SHELLOPTS|BASHOPTS|PS4|BASH_XTRACEFD)$/i;

/** Throws on a variable no sandboxed run may get (a bad name, a refused name, a NUL in the value). */
export function checkRunEnv(runEnv: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(runEnv ?? {})) {
    if (v === undefined) continue;
    if (!ENV_NAME.test(k)) throw new Error(`sandbox: bad variable name ${JSON.stringify(k)}`);
    if (REFUSED_ENV.test(k)) throw new Error(`sandbox: ${k} may not be set for a sandboxed run (it runs code in the shell or loader)`);
    if (typeof v !== "string" || v.includes("\0")) throw new Error(`sandbox: bad value for ${k}`);
  }
}

/**
 * The whole env to start `unshare` (and so jail.sh) with: the fixed PATH,
 * plus the run's own variables renamed BP_RUNENV_<name>. jail.sh renames them
 * back with `env -i` at its very last step, after the uid drop and inside the
 * new root, so nothing the run's env says (BASH_ENV, LD_PRELOAD, PATH) ever
 * touches the steps that run as root (T-26g, spot-check H1).
 */
export function jailEnv(runEnv: Record<string, string | undefined>): Record<string, string> {
  checkRunEnv(runEnv);
  const out: Record<string, string> = { PATH: JAIL_PATH };
  for (const [k, v] of Object.entries(runEnv ?? {})) if (v !== undefined) out[`${RUNENV_PREFIX}${k}`] = v;
  return out;
}

/** The supervisor's egress lock (T-26g, H2): an OUTPUT rule rejecting new connections from every sandbox uid. */
export function egressRule(uidBase: number, slots: number): string[] {
  // Every uid the supervisor ever runs as: the slots and the start-up probe's (UID_BASE + SLOTS + 1).
  return ["OUTPUT", "-m", "owner", "--uid-owner", `${uidBase + 1}-${uidBase + slots + 1}`, "-m", "conntrack", "!", "--ctstate", "ESTABLISHED,RELATED", "-j", "REJECT"];
}

/**
 * The full command line: `unshare` (new mount, PID, IPC, UTS and, for export
 * and import, network namespaces; with `userns`, also a user namespace whose
 * root is the caller), then jail.sh (new root, drop to `cred`), then prlimit
 * and nice, then the command. Start it with jailEnv(the run's env), never
 * with the run's env itself.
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
  const specs = [...(plan.tmp ? [`tmp:${plan.tmp}`] : []), ...orderBinds(plan.binds).map((b) => `${b.rw ? "rw" : "ro"}:${b.path}`)];
  return [...ns, "--", "bash", JAIL, opts.root, opts.cred, plan.cwd, ...specs, "--", ...caps, ...nice, plan.cmd, ...plan.args];
}

// --- the run's processes ----------------------------------------------------

/*
 * A run's processes are found by parentage, not by namespace links: the root
 * supervisor has no CAP_SYS_PTRACE in Docker, so it cannot readlink another
 * uid's /proc/<pid>/ns/*, while /proc/<pid>/stat stays world-readable.
 * `unshare --fork` has one child, the namespace's init (the reaper); every
 * process of the run descends from it, because orphans in a PID namespace are
 * reparented to that init and can never leave it.
 */

interface Proc {
  ppid: number;
  start: number;
  rssKb: number;
}

const PAGE_KB = 4;

/**
 * One pass over /proc: parent, start time and memory of every process.
 * `seen` is told about each process as it is read (return false to stop early).
 */
export function procTable(seen?: (pid: number, p: Proc) => boolean): Map<number, Proc> {
  const out = new Map<number, Proc>();
  let names: string[];
  try {
    names = readdirSync("/proc");
  } catch {
    return out;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    let stat: string;
    try {
      stat = readFileSync(`/proc/${name}/stat`, "utf8");
    } catch {
      continue;
    }
    // Fields after the ")" that closes the command name: ppid is field 4, starttime 22, rss (pages) 24.
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const p = { ppid: Number(f[1]), start: Number(f[19]), rssKb: Number(f[21]) * PAGE_KB };
    out.set(Number(name), p);
    if (seen && !seen(Number(name), p)) break;
  }
  return out;
}

function childrenOf(table: Map<number, Proc>): Map<number, number[]> {
  const kids = new Map<number, number[]>();
  for (const [pid, p] of table) {
    const list = kids.get(p.ppid) ?? [];
    list.push(pid);
    kids.set(p.ppid, list);
  }
  for (const list of kids.values()) list.sort((x, y) => (table.get(x)!.start - table.get(y)!.start) || x - y);
  return kids;
}

/** The run's namespace init: `unshare --fork`'s (first) child. */
function reaperOf(unsharePid: number, table: Map<number, Proc>, kids = childrenOf(table)): number | undefined {
  return kids.get(unsharePid)?.[0];
}

/** Whether a jail's ns PID 1 is already the bp-init shell (jail.sh's last step). */
function isInit(pid: number): boolean {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[3] === "bp-init"; // bash -c <init> bp-init
  } catch {
    return false;
  }
}

export interface Watched {
  unsharePid: number;
  limits: Limits;
  init?: number;
  reaper?: number;
  /** Called once when a cap is crossed (the run is already being killed). */
  onCap(why: string): void;
  onInit?(pid: number): void;
  capped?: boolean;
}

/** One timer for every run: finds each run's processes, kills it when it has too many processes or too much memory. */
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
    const live = [...this.runs].filter((w) => !w.capped);
    if (!live.length) return;
    // While reading /proc, count each run's processes and kill a run over its cap at once: a fork
    // bomb grows faster than a full scan. Pids wrap, so a child can be read before its parent:
    // those wait in `pending` until their parent turns out to be in a run.
    const member = new Map<number, Watched>();
    const pending = new Map<number, number[]>();
    const count = new Map<Watched, number>();
    for (const w of live) member.set(w.unsharePid, w);
    const join = (pid: number, ppid: number, w: Watched): boolean => {
      const todo: [number, number][] = [[pid, ppid]];
      while (todo.length) {
        const [x, parent] = todo.pop()!;
        member.set(x, w);
        if (parent === w.unsharePid) w.reaper ??= x;
        const n = (count.get(w) ?? 0) + 1;
        count.set(w, n);
        // n counts the reaper (the jail's init) too.
        if (n - 1 > w.limits.maxProcs) {
          this.cap(w, `started more than ${w.limits.maxProcs} processes`);
          return false;
        }
        for (const k of pending.get(x) ?? []) todo.push([k, x]);
        pending.delete(x);
      }
      return true;
    };
    const table = procTable((pid, p) => {
      const w = member.get(p.ppid);
      if (!w) {
        const list = pending.get(p.ppid) ?? [];
        list.push(pid);
        pending.set(p.ppid, list);
        return true;
      }
      if (w.capped || join(pid, p.ppid, w)) return true;
      return live.some((x) => !x.capped);
    });
    const kids = childrenOf(table);
    for (const w of live) {
      if (w.capped) continue;
      const reaper = reaperOf(w.unsharePid, table, kids);
      if (!reaper) continue;
      w.reaper = reaper;
      // Everything under the reaper, the reaper included.
      let n = 0;
      let rssKb = 0;
      const todo = [reaper];
      while (todo.length) {
        const pid = todo.pop()!;
        n++;
        rssKb += table.get(pid)?.rssKb ?? 0;
        for (const k of kids.get(pid) ?? []) todo.push(k);
      }
      // The jail's init shell does not count: the cap is on what the command starts.
      if (n - 1 > w.limits.maxProcs) {
        this.cap(w, `started more than ${w.limits.maxProcs} processes`);
        continue;
      }
      if (rssKb > w.limits.memoryMb * 1024) {
        this.cap(w, `used ${Math.round(rssKb / 1024)} MB of memory, over the cap of ${w.limits.memoryMb} MB`);
        continue;
      }
      // The command: the init's first child (later children of the init are orphans it adopted).
      // Until the jail has become the bp-init shell, the reaper's children are its own mount/mkdir helpers.
      if (w.init === undefined && isInit(reaper)) {
        const cmd = kids.get(reaper)?.[0];
        if (cmd) {
          w.init = cmd;
          w.onInit?.(cmd);
        }
      }
    }
  }

  private cap(w: Watched, why: string): void {
    w.capped = true;
    killRun(w);
    w.onCap(why);
  }
}

/** Kills a whole run: its namespace's init (the kernel then kills everything in the namespace) and unshare. */
export function killRun(w: { unsharePid: number; reaper?: number }): void {
  const reaper = w.reaper ?? reaperOf(w.unsharePid, procTable());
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
/** Where godotEnv() puts its link from a run's HOME to the export templates. */
export const TEMPLATES_LINK = ".local/share/godot/export_templates";

/**
 * Whose template link a sweep may keep: godotEnv() makes it for export and
 * import runs only. Game servers (templates: false) and worker runs (T-26e)
 * never have one, so a link there is always the run's own (T-26g, M2).
 */
export function keepsTemplateLink(kind: RunKind): boolean {
  return kind === "export" || kind === "import";
}

/**
 * opts.templates: the real export templates folder. A link at TEMPLATES_LINK
 * (at the top of `dir`) is kept only when it points exactly there; any other
 * link, there or anywhere, is removed. Without it nothing is kept.
 */
export function sweep(dir: string, opts: { templates?: string } = {}): string[] {
  const keep = (p: string, rel: string): boolean => {
    if (!opts.templates || rel !== TEMPLATES_LINK) return false;
    try {
      const to = readlinkSync(p);
      return to === opts.templates || to === realpathSync(opts.templates);
    } catch {
      return false;
    }
  };
  const removed: string[] = [];
  const walk = (d: string, rel: string) => {
    // T-26e: a folder the run left without owner read or search (0311, 0644, 0000) would hide its
    // links from the sweep. The app (userns) or root (supervisor) can always give it u+rwx back:
    // d is a resolved bind or a child lstat showed to be a real folder, so chmod follows no link.
    try {
      const mode = lstatSync(d).mode & 0o7777;
      if ((mode & 0o700) !== 0o700) chmodSync(d, mode | 0o700);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    let names: string[];
    try {
      names = readdirSync(d);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new Error(`sweep: cannot list ${d}: ${(e as Error).message}`);
    }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try {
        st = lstatSync(p);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw new Error(`sweep: cannot look at ${p}: ${(e as Error).message}`);
      }
      if (st.isDirectory()) walk(p, rel ? `${rel}/${n}` : n);
      else if (st.isSymbolicLink() && keep(p, rel ? `${rel}/${n}` : n)) continue;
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
