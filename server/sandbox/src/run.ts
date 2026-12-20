/**
 * T-26c: the one launcher for every run of party code (decision 0026c).
 *
 *   const child = runGodot("export", godot, ["--headless", "--path", dir, "--export-release", "Web", out], { env: genv.env });
 *
 * kind is "server" (a party's world), "export" (web or .pck) or "import"
 * (imports and the merge queue's parse check). The result behaves like a
 * ChildProcess (stdout, stderr, pid, kill, exitCode, "exit", "close",
 * "error"), so a spawn site changes by one call.
 *
 * Every run gets its own PID, mount, IPC and UTS namespaces (and no network
 * for export and import), sees only the system read-only, the Godot install
 * and the folders it is given (jail.sh), runs with every capability dropped,
 * no-new-privs and rlimits, and is killed whole when it starts too many
 * processes, uses too much memory or runs past its time. Afterwards the
 * links and special files it left in its folders are removed.
 *
 * Which folders: worked out from Godot's own arguments, so call sites stay
 * one line: `--path <project>` (writable for export and import, which write
 * `.godot/`; read-only for a game server), an export's output folder
 * (writable), any other absolute path in the arguments (read-only), the
 * env's HOME, XDG_* and TMPDIR folders from godotEnv() (writable), the export
 * templates (read-only), plus opts.write and opts.read.
 *
 * Modes, picked once (sandboxMode()):
 * - "uid": the image. BP_SANDBOX_SOCKET names the root supervisor
 *   (supervisor.ts), which runs each run as its own uid (group bpgame); the
 *   app never holds a privilege.
 * - "userns": no supervisor, but unprivileged user namespaces work (CI,
 *   dev): the same jail, as the app's own uid inside a user namespace.
 * - "off": BP_SANDBOX=off, or neither works outside production (a warning).
 *   In production a run without isolation is refused.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { checkRunEnv, DEFAULT_LIMITS, jailArgv, jailEnv, keepsTemplateLink, killRun, sweep, Watchdog, type Bind, type JailPlan, type Limits, type RunKind, type Watched } from "./core.ts";
import { hostTemplatesDir } from "./godot-env.ts";
import { pausableTimeout, type PausableTimer } from "./pausable.ts";

export type { Limits, RunKind } from "./core.ts";
export type SandboxMode = "uid" | "userns" | "off";

export interface RunOptions {
  /** The whole environment (from godotEnv()). */
  env: Record<string, string>;
  cwd?: string;
  /** More folders the run may write (a game server's save folder). */
  write?: string[];
  /** More paths it may read. */
  read?: string[];
  limits?: Partial<Limits>;
  /** Plain-words lines about the sandbox (caps hit, what a sweep removed). */
  log?: (line: string) => void;
  /** T-26e: a host folder to mount as the run's /tmp (else a fresh tmpfs). */
  tmp?: string;
}

/** What runGodot returns: the parts of a ChildProcess the call sites use. */
export interface GodotProcess extends EventEmitter {
  readonly stdout: Readable;
  readonly stderr: Readable;
  /** The command's own process on the host (the namespace's init) once known; until then the launcher's. */
  readonly pid: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  /** Why the sandbox killed it (a cap or the timeout), if it did. */
  readonly killedBy: string | undefined;
  readonly mode: SandboxMode;
  /** The command and its arguments, as ChildProcess.spawnargs (not the sandbox's wrappers). */
  readonly spawnargs: string[];
  kill(signal?: NodeJS.Signals | number): boolean;
}

const EXPORT_FLAGS = new Set(["--export-release", "--export-debug", "--export-pack"]);
const ENV_DIRS = ["HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR", "TMPDIR"];

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};

/** The jail plan for one run: which folders, which caps (see the file comment). */
export function planRun(kind: RunKind, cmd: string, args: string[], opts: RunOptions): JailPlan {
  const binds: Bind[] = [];
  const add = (p: string | undefined, rw: boolean) => {
    if (!p || !isAbsolute(p)) return;
    const r = real(p);
    if (r && r !== "/") binds.push({ path: r, rw });
  };
  const command = real(cmd.includes("/") ? resolve(cmd) : (which(cmd) ?? cmd));
  if (!command) throw new Error(`sandbox: no such command ${cmd}`);
  add(dirname(command), false);
  const tmp = opts.tmp ? real(resolve(opts.tmp)) : undefined;
  if (opts.tmp && (!tmp || tmp === "/")) throw new Error(`sandbox: no such folder for /tmp: ${opts.tmp}`);
  if (kind === "worker") {
    // T-26e: a harness tool process sees exactly the folders the harness names, never one worked out
    // from its arguments or env (a worker can steer those), and never a network.
    for (const w of opts.write ?? []) add(w, true);
    for (const r of opts.read ?? []) add(r, false);
    const cwd = opts.cwd ? real(resolve(opts.cwd)) : undefined;
    if (cwd && !binds.some((b) => cwd === b.path || cwd.startsWith(`${b.path}/`))) throw new Error(`sandbox: worker cwd ${cwd} is not one of its folders`);
    return { kind, cmd: command, args, cwd: cwd ?? "/tmp", binds, noNetwork: true, limits: { ...DEFAULT_LIMITS.worker, ...opts.limits }, ...(tmp ? { tmp } : {}) };
  }
  const editor = kind !== "server";
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--path" && args[i + 1]) {
      add(resolve(args[++i]!), editor);
    } else if (EXPORT_FLAGS.has(a) && args[i + 2]) {
      i += 2; // preset name, then the output file
      add(dirname(resolve(args[i]!)), true);
    } else if (a.startsWith("/")) {
      add(a, false);
    } else {
      const m = /^--?[\w-]+=(\/.*)$/.exec(a);
      if (m) add(m[1], false);
    }
  }
  for (const k of ENV_DIRS) {
    const v = opts.env[k];
    if (v && existsSync(v) && statSync(v).isDirectory()) add(v, true);
  }
  if (editor) add(hostTemplatesDir(), false);
  for (const w of opts.write ?? []) add(w, true);
  for (const r of opts.read ?? []) add(r, false);
  // Tests only (never in production): extra folders, e.g. for a wrapper that records what Godot got.
  if (process.env.NODE_ENV !== "production") {
    for (const spec of (process.env.BP_SANDBOX_TEST_BINDS ?? "").split(",").filter(Boolean)) {
      const m = /^(ro|rw):(\/.+)$/.exec(spec);
      if (m) add(m[2], m[1] === "rw");
    }
  }
  const cwd = opts.cwd ? real(resolve(opts.cwd)) : undefined;
  if (cwd && !binds.some((b) => cwd === b.path || cwd.startsWith(`${b.path}/`))) add(cwd, false);
  const limits = { ...DEFAULT_LIMITS[kind], ...opts.limits };
  return { kind, cmd: command, args, cwd: cwd ?? "/tmp", binds, noNetwork: editor, limits, ...(tmp ? { tmp } : {}) };
}

function which(cmd: string): string | undefined {
  for (const d of (process.env.PATH ?? "").split(":")) {
    if (d && existsSync(join(d, cmd))) return join(d, cmd);
  }
  return undefined;
}

// --- mode --------------------------------------------------------------------

let mode: SandboxMode | undefined;
let warnedOff = false;

/** How runs are isolated on this machine (probed once; BP_SANDBOX=off|userns|uid forces one). */
export function sandboxMode(env: NodeJS.ProcessEnv = process.env): SandboxMode {
  if (mode) return mode;
  const want = (env.BP_SANDBOX ?? "").toLowerCase();
  if (want === "off") return (mode = "off");
  if (want && !["userns", "uid"].includes(want)) throw new Error(`BP_SANDBOX must be off, userns or uid, not ${want}`);
  if (env.BP_SANDBOX_SOCKET && want !== "userns") return (mode = "uid");
  if (want === "uid") throw new Error("BP_SANDBOX=uid needs BP_SANDBOX_SOCKET (the image's supervisor)");
  if (usernsWorks()) return (mode = "userns");
  if (want === "userns") throw new Error("BP_SANDBOX=userns, but user namespaces are not available here");
  return (mode = "off");
}

/** Tests: probe again. */
export function resetSandboxMode(): void {
  mode = undefined;
}

/** What the last user-namespace probe printed when it failed (T-47b: the refusal says why). */
let probeDetail = "";

/** Why the user-namespace probe failed, in the probe's own words ("" when it passed or never ran). */
export function sandboxProbeDetail(): string {
  return probeDetail;
}

type ProbeSpawn = (cmd: string, args: string[], opts: { timeout: number; env: Record<string, string>; encoding: "utf8" }) => { status: number | null; signal?: NodeJS.Signals | null; stderr?: string | null; error?: Error };

/**
 * T-47b: one probe of the jail in user-namespace mode. Returns the probe's own
 * error text when it fails, so a refusal can say why. Tried twice: a busy
 * machine (three browsers and live game servers) can fail one attempt.
 */
export function probeUserns(run: ProbeSpawn = spawnSync as unknown as ProbeSpawn, tries = 2): { ok: boolean; detail: string } {
  let detail = "";
  for (let i = 0; i < tries; i++) {
    let root: string | undefined;
    try {
      root = mkdtempSync(join(tmpdir(), "bp-jail-probe-"));
      const plan: JailPlan = { kind: "import", cmd: "/bin/true", args: [], cwd: "/tmp", binds: [], noNetwork: true, limits: DEFAULT_LIMITS.import };
      const [c, ...a] = jailArgv(plan, { root, cred: "-", userns: true });
      const r = run(c!, a, { timeout: 15_000, env: jailEnv({}), encoding: "utf8" });
      if (r.status === 0) return { ok: true, detail: "" };
      const err = (r.stderr ?? "").trim().split("\n").slice(-3).join(" / ");
      detail = r.error ? `could not start unshare: ${r.error.message}` : `probe exited ${r.status ?? r.signal}${err ? `: ${err}` : " with no output"}`;
    } catch (e) {
      detail = `probe failed: ${(e as Error).message}`;
    } finally {
      if (root) {
        try {
          rmdirSync(root);
        } catch {
          /* still mounted somewhere: harmless */
        }
      }
    }
  }
  return { ok: false, detail: `${detail} (TMPDIR ${tmpdir()})` };
}

function usernsWorks(): boolean {
  const r = probeUserns();
  probeDetail = r.detail;
  return r.ok;
}

// --- the launcher ----------------------------------------------------------------

const watchdog = new Watchdog();

/** Starts one run of party code. See the file comment. */
export function runGodot(kind: RunKind, cmd: string, args: string[], opts: RunOptions): GodotProcess {
  const m = sandboxMode();
  if (m === "off") {
    if (process.env.NODE_ENV === "production" && process.env.BP_SANDBOX?.toLowerCase() !== "off") {
      throw new Error("sandbox: party code needs isolation in production (the image's supervisor, BP_SANDBOX_SOCKET), and none is available");
    }
    if (!warnedOff) {
      warnedOff = true;
      console.error("[sandbox] WARNING: no namespaces here (or BP_SANDBOX=off): party game code runs without isolation");
    }
  }
  // T-26g: refused names (BASH_ENV, LD_*, ...) fail here, in every mode; the supervisor checks again.
  checkRunEnv(opts.env);
  const plan = planRun(kind, cmd, args, opts);
  // T-26g: only the supervisor's egress lock keeps a run with the host network (a game server) from
  // dialling the app, the metrics port or the private network. In production, never without it
  // (a supervisor that never started drops the app to userns; BP_SANDBOX=off).
  if (!plan.noNetwork && m !== "uid" && process.env.NODE_ENV === "production") {
    throw new Error(`sandbox: in production a ${kind} run needs the image's supervisor (uid mode, with its egress lock); this app is in ${m} mode`);
  }
  if (m === "uid") return new SupervisedRun(plan, opts, supervisor());
  return new LocalRun(plan, opts, m);
}

abstract class RunBase extends EventEmitter implements GodotProcess {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killedBy: string | undefined;
  protected hostPid: number | undefined;
  protected initPid: number | undefined;
  protected done = false;
  private timer: PausableTimer | undefined;

  readonly mode: SandboxMode;
  readonly spawnargs: string[];
  protected readonly plan: JailPlan;
  protected readonly opts: RunOptions;

  constructor(mode: SandboxMode, plan: JailPlan, opts: RunOptions) {
    super();
    this.mode = mode;
    this.spawnargs = [plan.cmd, ...plan.args];
    this.plan = plan;
    this.opts = opts;
    if (plan.limits.timeoutMs > 0) {
      // T-98: time the worker spent paused for a friend's change does not count.
      this.timer = pausableTimeout(() => this.capped(`ran longer than ${Math.round(plan.limits.timeoutMs / 1000)} s`), plan.limits.timeoutMs, { unref: true });
    }
  }

  get pid(): number | undefined {
    return this.initPid ?? this.hostPid;
  }

  abstract kill(signal?: NodeJS.Signals | number): boolean;

  protected capped(why: string): void {
    if (this.done || this.killedBy) return;
    this.killedBy = why;
    this.opts.log?.(`sandbox: ${this.plan.kind} run killed: ${why}`);
    this.stderr.write(`\n[sandbox] killed: ${why}\n`);
    this.kill("SIGKILL");
  }

  protected finish(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.done) return;
    this.done = true;
    this.timer?.clear();
    this.exitCode = code;
    this.signalCode = signal;
    this.stdout.end();
    this.stderr.end();
    // Let the streams' last data reach listeners before close (as a ChildProcess does).
    setImmediate(() => {
      this.emit("exit", code, signal);
      setImmediate(() => this.emit("close", code, signal));
    });
  }
}

/** userns and off: the app starts the jail itself. */
class LocalRun extends RunBase {
  private child: ChildProcess;
  private sweepFailed = false;
  private watched?: Watched;
  private root?: string;

  constructor(plan: JailPlan, opts: RunOptions, mode: SandboxMode) {
    super(mode, plan, opts);
    let argv: string[];
    if (mode === "userns") {
      this.root = mkdtempSync(join(tmpdir(), "bp-jail-"));
      argv = jailArgv(plan, { root: this.root, cred: "-", userns: true });
    } else {
      argv = [plan.cmd, ...plan.args];
    }
    // T-26g: unshare and jail.sh start with the fixed env; the run's own goes on only at the last step (jailEnv).
    const env = mode === "userns" ? jailEnv(opts.env) : opts.env;
    this.child = spawn(argv[0]!, argv.slice(1), { cwd: mode === "off" ? plan.cwd : undefined, env, stdio: ["ignore", "pipe", "pipe"] });
    this.hostPid = this.child.pid;
    this.child.stdout!.pipe(this.stdout, { end: false });
    this.child.stderr!.pipe(this.stderr, { end: false });
    this.child.once("spawn", () => this.emit("spawn"));
    this.child.once("error", (err) => {
      this.emit("error", err);
      this.cleanup();
      this.finish(this.child.exitCode ?? -1, null);
    });
    this.child.once("close", (code, signal) => {
      this.cleanup();
      this.finish(this.sweepFailed ? 70 : code, this.sweepFailed ? null : signal);
    });
    if (mode === "userns" && this.child.pid) {
      this.watched = {
        unsharePid: this.child.pid,
        limits: plan.limits,
        onCap: (why) => this.capped(why),
        onInit: (pid) => (this.initPid = pid),
      };
      watchdog.add(this.watched);
      watchdog.tick();
    }
  }

  kill(signal: NodeJS.Signals | number = "SIGTERM"): boolean {
    if (this.done) return false;
    if (this.mode === "off") return this.child.kill(signal);
    if (signal === "SIGKILL" || signal === 9) {
      killRun(this.watched ?? { unsharePid: this.child.pid! });
      return true;
    }
    // Other signals go to the jail's init, which passes TERM, INT and HUP on to the command (unshare ignores them).
    const reaper = this.watched?.reaper;
    try {
      if (reaper) process.kill(reaper, signal);
      else killRun(this.watched ?? { unsharePid: this.child.pid! }); // not started yet: nothing to save
      return true;
    } catch {
      return false;
    }
  }

  private cleanup(): void {
    if (this.watched) watchdog.remove(this.watched);
    if (this.mode !== "userns") return;
    for (const b of [...this.plan.binds, ...(this.plan.tmp ? [{ path: this.plan.tmp, rw: true }] : [])]) {
      if (!b.rw) continue;
      let removed: string[];
      try {
        removed = sweep(b.path, keepsTemplateLink(this.plan.kind) ? { templates: hostTemplatesDir() } : {});
      } catch (e) {
        // Fail closed: a folder that could not be swept must not be read as a good result.
        this.sweepFailed = true;
        this.opts.log?.(`sandbox: ${(e as Error).message}`);
        this.stderr.write(`\n[sandbox] ${(e as Error).message}\n`);
        continue;
      }
      if (removed.length) this.opts.log?.(`sandbox: removed ${removed.length} link(s) or special file(s) the ${this.plan.kind} run left in ${b.path}: ${removed.slice(0, 5).join(", ")}`);
    }
    if (this.root) {
      try {
        rmdirSync(this.root);
      } catch {
        /* leftover empty folder */
      }
    }
  }
}

// --- the supervisor client (mode "uid") ------------------------------------------

interface SupMsg {
  op: string;
  id: number;
  pid?: number;
  fd?: 1 | 2;
  data?: string;
  code?: number | null;
  signal?: NodeJS.Signals | null;
  message?: string;
  why?: string;
  removed?: string[];
}

class SupervisorClient {
  private sock: Socket | undefined;
  private runs = new Map<number, SupervisedRun>();
  private nextId = 1;
  private buf = "";
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  private connect(): Socket {
    if (this.sock && !this.sock.destroyed) return this.sock;
    const s = connect(this.path);
    s.setEncoding("utf8");
    s.unref();
    s.on("data", (d: string) => {
      this.buf += d;
      let nl: number;
      while ((nl = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        try {
          const msg = JSON.parse(line) as SupMsg;
          this.runs.get(msg.id)?.onMessage(msg);
        } catch {
          /* not ours */
        }
      }
    });
    const lost = (err?: Error) => {
      if (this.sock !== s) return;
      this.sock = undefined;
      this.buf = "";
      for (const r of [...this.runs.values()]) r.onLost(err?.message ?? "the sandbox supervisor went away");
      this.runs.clear();
    };
    s.on("error", lost);
    s.on("close", () => lost());
    this.sock = s;
    return s;
  }

  start(run: SupervisedRun, plan: JailPlan, env: Record<string, string>): number {
    const id = this.nextId++;
    this.runs.set(id, run);
    const s = this.connect();
    if (this.runs.size === 1) s.ref();
    s.write(`${JSON.stringify({ op: "spawn", id, plan, env })}\n`);
    return id;
  }

  send(msg: object): void {
    this.sock?.write(`${JSON.stringify(msg)}\n`);
  }

  forget(id: number): void {
    this.runs.delete(id);
    if (!this.runs.size) this.sock?.unref();
  }
}

let client: SupervisorClient | undefined;
function supervisor(): SupervisorClient {
  client ??= new SupervisorClient(process.env.BP_SANDBOX_SOCKET!);
  return client;
}

class SupervisedRun extends RunBase {
  private id: number;
  private readonly sup: SupervisorClient;

  constructor(plan: JailPlan, opts: RunOptions, sup: SupervisorClient) {
    super("uid", plan, opts);
    this.sup = sup;
    this.id = sup.start(this, plan, opts.env);
  }

  onMessage(m: SupMsg): void {
    if (m.op === "spawned") {
      this.hostPid = m.pid;
      this.emit("spawn");
    } else if (m.op === "init") this.initPid = m.pid;
    else if (m.op === "out") (m.fd === 2 ? this.stderr : this.stdout).write(Buffer.from(m.data ?? "", "base64"));
    else if (m.op === "capped") {
      if (!this.killedBy) {
        this.killedBy = m.why;
        this.opts.log?.(`sandbox: ${this.plan.kind} run killed: ${m.why}`);
        this.stderr.write(`\n[sandbox] killed: ${m.why}\n`);
      }
    } else if (m.op === "error") {
      this.emit("error", new Error(m.message ?? "sandbox supervisor error"));
    } else if (m.op === "exit") {
      if (m.removed?.length) this.opts.log?.(`sandbox: removed ${m.removed.length} link(s) or special file(s) the ${this.plan.kind} run left: ${m.removed.slice(0, 5).join(", ")}`);
      this.sup.forget(this.id);
      this.finish(m.code ?? null, m.signal ?? null);
    }
  }

  onLost(why: string): void {
    if (this.done) return;
    this.emit("error", new Error(why));
    this.finish(null, "SIGKILL");
  }

  kill(signal: NodeJS.Signals | number = "SIGTERM"): boolean {
    if (this.done) return false;
    this.sup.send({ op: "kill", id: this.id, signal: typeof signal === "number" ? (signal === 9 ? "SIGKILL" : "SIGTERM") : signal });
    return true;
  }
}
