/**
 * Local adapter (T-22): one headless Godot `--server` child process per party,
 * inside the app's own container. Port pool, CPU and memory caps (a watchdog
 * on /proc), auto-restart on crash (at most `maxRestarts`, then "crashed"),
 * structured logs. Idle stop lives in GameManager (it knows the players).
 */
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { runGodot, type GodotProcess } from "../../sandbox/src/run.ts";
import { godotEnv } from "./godot-env.ts";
import type { PortPool } from "./ports.ts";
import type { GameHost, GameInfo, LogLine, ProxyTarget, StartRequest, StartResult } from "./types.ts";
import { canConnect, checkId, copyInfo, Emitter, LogBook, newGameToken, sleep } from "./util.ts";

export interface LaunchSpec {
  cmd: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** T-26c: more folders the game server may write (tests' control files); it always may write its user:// and save folders. */
  write?: string[];
}

export interface LaunchInput {
  partyId: string;
  gameSlug: string;
  version: string;
  port: number;
  token: string;
  maxPlayers: number;
  /** A private writable folder for this server (Godot's user://). */
  dataDir: string;
  /** T-20: run this project folder instead of the installed game (a hot-reload restart). */
  projectDir?: string;
}

/**
 * T-24's world saves, seen from the host (server/worlds WorldStore). Every
 * launch gets a session: its args go after Godot's `--`, it collects saves
 * while the world runs, and a stop asks the game to save and quit.
 */
export interface WorldSessionLike {
  args(): string[];
  attach(proc: GodotProcess): void;
  stop(proc: GodotProcess, timeoutMs?: number): Promise<void>;
  /** Stop collecting (also when the process never really started). */
  detach(): void;
  on(event: "notice", listener: (text: string) => void): unknown;
}
export interface WorldsHook {
  session(partyId: string, gameSlug: string, opts: { gameVersion?: string }): WorldSessionLike;
}

/**
 * T-20 hot reload, seen from the host (server/livereload LiveReload.hook()):
 * which project folder a version runs from, and the Reload addon's flags
 * (its control folder inside dataDir, the restart snapshot to restore).
 */
export interface ReloadHook {
  projectDir(partyId: string, gameSlug: string, version: string): string | undefined;
  args(input: { partyId: string; gameSlug: string; version: string; dataDir: string }): string[];
  /**
   * T-26c: the party's own reload folders the sandboxed server may see (patch packs and
   * patches.json read-only, the restart snapshot folder writable). Other parties' stay hidden.
   */
  dirs?(partyId: string): { read: string[]; write: string[] };
}

export interface LocalOptions {
  /** T-24 persistent worlds: saves for every world this host runs. */
  worlds?: WorldsHook;
  /** T-20 hot reload: project folders and flags per launch. */
  reload?: ReloadHook;
  ports: PortPool;
  /** The command for one game server; undefined when the game is not installed. */
  launch: (input: LaunchInput) => LaunchSpec | undefined;
  /** Root for per-party data folders. */
  dataRoot: string;
  maxPlayers?: number;
  /** Crash restarts allowed per start() before the status is "crashed". */
  maxRestarts?: number;
  /** How long a server may take to accept TCP connections. */
  readyTimeoutMs?: number;
  restartDelayMs?: number;
  /** Resident memory cap per game server, MB (0 = off). */
  memoryMb?: number;
  /** CPU cap per game server, percent of one core averaged over cpuWindowMs (0 = off). */
  cpuPercent?: number;
  cpuWindowMs?: number;
  /** How often the watchdog samples /proc. */
  sampleMs?: number;
  /** Scheduling priority for game servers (higher = nicer to the party server). */
  niceness?: number;
  /** With world saves: ms a game gets to save and quit before SIGTERM (games without the save addon never quit on request). */
  saveGraceMs?: number;
  logs?: LogBook;
  /** Plain-words notices for a party (a save fallback or migration from the world's session). */
  onNotice?: (partyId: string, text: string) => void;
  /** Address the game server listens on, for the readiness probe and the proxy. */
  host?: string;
  /**
   * T-24d / T-26c: the key world tickets are checked with (server/auth
   * Tickets.worldVerifyKey(): an RSA public key, PEM). With it, every launch
   * gets env BP_WORLD_KEY (base64url of the PEM) and --party=<id>, and the
   * game server takes signed world tickets only. A public key: the world can
   * check seats but not make them. Also settable with setWorldVerifyKey.
   */
  worldVerifyKey?: string;
  /**
   * T-26c, tests only: the longest life a world takes a ticket for (env
   * BP_WORLD_TICKET_MAX_S); default two minutes plus slack, as the party
   * server issues them. For tests whose clients keep one ticket all session.
   */
  worldTicketMaxLifeS?: number;
}

/** T-24d: the env var the game server reads its verifying key from (games/_shared/net); T-26c: the world-ticket public key. */
export const TICKET_KEY_ENV = "BP_WORLD_KEY";
/** What a log line shows instead of the key. */
export const REDACTED = "[redacted]";

interface Entry {
  info: GameInfo;
  /** This start's own user:// folder (never shared with a later start). */
  dataDir: string;
  port?: number;
  child?: GodotProcess;
  /** T-24 save session of the current launch. */
  session?: WorldSessionLike;
  stopping: boolean;
  exited?: Promise<void>;
  watchdog?: NodeJS.Timeout;
  cpu: { t: number; ticks: number }[];
  /** Bumped on every launch, so callbacks of an old process are ignored. */
  gen: number;
}

/** Linux clock ticks per second (USER_HZ); 100 on every mainstream kernel. */
const CLK_TCK = 100;

export class LocalGameHost implements GameHost {
  readonly kind = "local" as const;
  private entries = new Map<string, Entry>();
  /** Per party: the start or stop in flight, so concurrent calls run one after another. */
  private queue = new Map<string, Promise<unknown>>();
  private launches = 0;
  private changes = new Emitter<GameInfo>();
  private readonly logBook: LogBook;
  private readonly o: Required<Omit<LocalOptions, "logs" | "worlds" | "onNotice" | "reload" | "worldVerifyKey" | "worldTicketMaxLifeS">>;
  private readonly worlds?: WorldsHook;
  private readonly reload?: ReloadHook;
  private readonly onNotice?: (partyId: string, text: string) => void;

  constructor(opts: LocalOptions) {
    this.logBook = opts.logs ?? new LogBook();
    this.worlds = opts.worlds;
    this.reload = opts.reload;
    this.onNotice = opts.onNotice;
    if (opts.worldVerifyKey) this.setWorldVerifyKey(opts.worldVerifyKey);
    this.maxLifeS = opts.worldTicketMaxLifeS;
    this.o = {
      maxPlayers: 6,
      maxRestarts: 3,
      readyTimeoutMs: 60_000,
      restartDelayMs: 1_000,
      memoryMb: 512,
      cpuPercent: 100,
      cpuWindowMs: 30_000,
      sampleMs: 2_000,
      niceness: 10,
      saveGraceMs: 3_000,
      host: "127.0.0.1",
      ...opts,
    } as Required<Omit<LocalOptions, "logs" | "worlds" | "onNotice" | "reload" | "worldVerifyKey" | "worldTicketMaxLifeS">>;
  }

  /** Runs start/stop for one party one at a time (friends pressing Join together). */
  private serial<T>(partyId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queue.get(partyId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    this.queue.set(partyId, tail);
    void tail.then(() => {
      if (this.queue.get(partyId) === tail) this.queue.delete(partyId);
    });
    return run;
  }

  start(req: StartRequest): Promise<StartResult> {
    checkId("party id", req.partyId);
    checkId("game", req.gameSlug);
    return this.serial(req.partyId, () => this.startNow(req));
  }

  stop(partyId: string, reason = "stopped"): Promise<void> {
    return this.serial(partyId, () => this.stopNow(partyId, reason));
  }

  private async startNow(req: StartRequest): Promise<StartResult> {
    const cur = this.entries.get(req.partyId);
    // A hot-reload restart keeps the party's token whatever state the last
    // world ended in (its fallback runs right after a crashed new build).
    const kept = req.keepToken && cur && cur.info.gameSlug === req.gameSlug ? cur.info.token : undefined;
    if (cur && !cur.stopping && (cur.info.status === "starting" || cur.info.status === "running")) {
      if (cur.info.gameSlug === req.gameSlug && cur.info.version === req.version) return { url: cur.info.url, token: cur.info.token };
      await this.stopNow(req.partyId, `switching to ${req.gameSlug} ${req.version}`);
    }
    const token = kept ?? newGameToken();
    const dataDir = join(this.o.dataRoot, `${req.partyId}-${++this.launches}`);
    const projectDir = this.reload?.projectDir(req.partyId, req.gameSlug, req.version);
    const probe = this.o.launch({ ...req, port: 0, token, maxPlayers: this.o.maxPlayers, dataDir, projectDir });
    if (!probe) throw new Error(`game ${req.gameSlug} is not installed on this server`);
    const port = await this.o.ports.take();
    if (port === undefined) throw new Error("no free game server slot: too many worlds are running");
    const entry: Entry = {
      info: {
        partyId: req.partyId,
        gameSlug: req.gameSlug,
        version: req.version,
        host: "local",
        status: "starting",
        url: `/play/${req.partyId}`,
        token,
        restarts: 0,
      },
      dataDir,
      port,
      stopping: false,
      cpu: [],
      gen: 0,
    };
    this.entries.set(req.partyId, entry);
    this.log(req.partyId, "host", `start ${req.gameSlug} ${req.version} on port ${port}`);
    this.launch(entry);
    return { url: entry.info.url, token };
  }

  private async stopNow(partyId: string, reason: string): Promise<void> {
    const e = this.entries.get(partyId);
    if (!e || e.info.status === "stopped" || e.info.status === "crashed") return;
    e.stopping = true;
    this.log(partyId, "host", `stop: ${reason}`);
    const child = e.child;
    if (child && e.session) {
      // Ask the game to save and quit; then collect the saves. A game without
      // the save addon never answers, so it gets SIGTERM after a short grace
      // (and the session's SIGKILL after 5 s).
      const term = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      }, this.o.saveGraceMs);
      try {
        await e.session.stop(child);
      } catch (err) {
        this.log(partyId, "host", `save on stop failed: ${(err as Error).message}`);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }
      await e.exited;
      clearTimeout(term);
    } else if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const killer = setTimeout(() => child.kill("SIGKILL"), 5_000);
      await e.exited;
      clearTimeout(killer);
    }
    this.finish(e, "stopped");
  }

  status(partyId: string): GameInfo | undefined {
    const e = this.entries.get(partyId);
    return e ? copyInfo(e.info) : undefined;
  }

  logs(partyId: string, limit?: number): LogLine[] {
    return this.logBook.get(partyId, limit);
  }

  onChange(listener: (info: GameInfo) => void): () => void {
    return this.changes.on(listener);
  }

  target(partyId: string): ProxyTarget | undefined {
    const e = this.entries.get(partyId);
    if (!e || e.info.status !== "running" || e.port === undefined) return undefined;
    return { host: this.o.host, port: e.port };
  }

  /** The OS pid of a party's game server (tests, diagnostics). */
  pid(partyId: string): number | undefined {
    return this.entries.get(partyId)?.child?.pid;
  }

  async close(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((id) => this.stop(id, "shutting down")));
  }

  // --- internals -------------------------------------------------------------

  private log(partyId: string, stream: LogLine["stream"], line: string): void {
    this.logBook.add(partyId, stream, this.redact(line));
  }

  private verifyKey?: string;
  private readonly maxLifeS?: number;
  /** Spellings of the key a game could print (base64url, base64, hex): kept out of logs, though public. */
  private keyForms: string[] = [];

  /** T-26c: the world-ticket public key (PEM) every game server started from now on checks tickets with. */
  setWorldVerifyKey(pem: string): void {
    if (!/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/.test(pem)) throw new Error("world verify key must be a PEM public key");
    this.verifyKey = pem;
    this.addKeyForms(Buffer.from(pem, "utf8"));
  }

  private addKeyForms(key: Buffer): void {
    const forms = [key.toString("base64url"), key.toString("base64"), key.toString("base64").replace(/=+$/, ""), key.toString("hex"), key.toString("hex").toUpperCase()];
    const text = key.toString("utf8");
    if (Buffer.from(text, "utf8").equals(key)) forms.push(text);
    this.keyForms = [...new Set([...this.keyForms, ...forms.filter((f) => f.length >= 16)])].sort((a, b) => b.length - a.length);
  }

  /** T-24d: never let the ticket key reach the logs (a game may print its env or args). */
  private redact(line: string): string {
    let out = line;
    for (const f of this.keyForms) if (out.includes(f)) out = out.split(f).join(REDACTED);
    return out;
  }

  private set(e: Entry, patch: Partial<GameInfo>): void {
    Object.assign(e.info, patch);
    if (patch.error === undefined && "error" in patch) delete e.info.error;
    // A replaced world's late events must not overwrite the new world's status.
    if (this.entries.get(e.info.partyId) === e) this.changes.emit(copyInfo(e.info));
  }

  private launch(e: Entry): void {
    const gen = ++e.gen;
    const { partyId, gameSlug, version, token } = e.info;
    const dataDir = e.dataDir;
    mkdirSync(dataDir, { recursive: true });
    const projectDir = this.reload?.projectDir(partyId, gameSlug, version);
    const spec = this.o.launch({ partyId, gameSlug, version, port: e.port!, token, maxPlayers: this.o.maxPlayers, dataDir, projectDir });
    if (!spec) return this.crashed(e, gen, `game ${gameSlug} is not installed`);
    // A new save session per launch: it first collects what a crashed run left.
    e.session = undefined;
    if (this.worlds) {
      try {
        const session = this.worlds.session(partyId, gameSlug, { gameVersion: version });
        session.on("notice", (text) => {
          this.log(partyId, "host", `world: ${text}`);
          this.onNotice?.(partyId, text);
        });
        e.session = session;
      } catch (err) {
        // The world still runs, just without saves; say so in the log.
        this.log(partyId, "host", `world saves unavailable: ${(err as Error).message}`);
      }
    }
    const args = e.session ? [...spec.args, ...e.session.args()] : [...spec.args];
    if (this.reload) args.push(...this.reload.args({ partyId, gameSlug, version, dataDir }));
    // T-24d: with the party server's key, the world takes signed tickets for this party only.
    const keyEnv: Record<string, string> = {};
    if (this.verifyKey) {
      // Fail closed: a world started with the key always gets its party (Godot's user args follow `--`).
      if (!args.includes("--")) args.push("--");
      args.push(`--party=${partyId}`);
      // T-26c: the public key only: game code may read it, and it signs nothing.
      keyEnv[TICKET_KEY_ENV] = Buffer.from(this.verifyKey, "utf8").toString("base64url");
      if (this.maxLifeS) keyEnv.BP_WORLD_TICKET_MAX_S = String(this.maxLifeS);
    }
    let child: GodotProcess;
    try {
      // T-26b: party code runs here, so only an allowlisted env (no app secrets): the world gets its party's own key.
      const env = godotEnv({ ...spec.env, ...keyEnv }, { home: join(dataDir, "home"), dataHome: dataDir, templates: false, forwardGameVars: true }).env;
      // T-26c: in its own uid and namespaces; it may write only its user:// folder and its world's save folder.
      const reloadDirs = this.reload?.dirs?.(partyId) ?? { read: [], write: [] };
      const write = [dataDir, ...args.filter((a) => a.startsWith("--world-out=")).map((a) => a.slice("--world-out=".length)), ...(spec.write ?? []), ...reloadDirs.write];
      // The e2e probe folder (a host BP_GAME_* setting the game writes to).
      if (env.BP_GAME_PROBE_OUT) mkdirSync(env.BP_GAME_PROBE_OUT, { recursive: true }), write.push(env.BP_GAME_PROBE_OUT);
      child = runGodot("server", spec.cmd, args, { cwd: spec.cwd, env, write, read: reloadDirs.read, limits: { nice: this.o.niceness }, log: (l) => this.log(partyId, "host", l) });
    } catch (err) {
      e.session?.detach();
      return this.crashed(e, gen, `could not start: ${(err as Error).message}`);
    }
    e.child = child;
    e.cpu = [];
    const session = e.session;
    session?.attach(child);
    // A failed spawn (missing binary) emits "close" but never "exit", which is
    // what the session waits for: release its timer on close too.
    if (session) child.once("close", () => session.detach());
    e.exited = new Promise((resolve) => child.once("close", () => resolve()));
    for (const [stream, src] of [["stdout", child.stdout], ["stderr", child.stderr]] as const) {
      if (src) createInterface({ input: src }).on("line", (line) => this.log(partyId, stream, line));
    }
    child.once("error", (err) => {
      this.log(partyId, "host", `spawn error: ${err.message}`);
    });
    child.once("close", (code, signal) => {
      if (gen !== e.gen) return;
      this.stopWatchdog(e);
      if (e.stopping) return;
      this.crashed(e, gen, e.info.error ?? `game server exited (${signal ?? `code ${code}`})`);
    });
    this.set(e, { status: "starting" });
    void this.waitReady(e, gen);
  }

  private async waitReady(e: Entry, gen: number): Promise<void> {
    const end = Date.now() + this.o.readyTimeoutMs;
    while (Date.now() < end) {
      if (gen !== e.gen || e.stopping || !e.child || e.child.exitCode !== null || e.child.signalCode !== null) return;
      if (await canConnect(e.port!, this.o.host, 500)) {
        if (gen !== e.gen || e.stopping) return;
        this.log(e.info.partyId, "host", `running on port ${e.port}`);
        this.set(e, { status: "running", error: undefined });
        this.startWatchdog(e, gen);
        return;
      }
      await sleep(150);
    }
    if (gen !== e.gen || e.stopping) return;
    e.info.error = `did not accept connections within ${Math.round(this.o.readyTimeoutMs / 1000)} s`;
    e.child?.kill("SIGKILL");
  }

  /** An unexpected exit: restart up to maxRestarts times, then give up. */
  private crashed(e: Entry, gen: number, why: string): void {
    if (gen !== e.gen || e.stopping) return;
    this.log(e.info.partyId, "host", `crash: ${why}`);
    if (e.info.restarts >= this.o.maxRestarts) {
      e.stopping = true;
      this.finish(e, "crashed", `${why}; gave up after ${this.o.maxRestarts} restarts`);
      return;
    }
    this.set(e, { status: "starting", restarts: e.info.restarts + 1, error: why });
    setTimeout(() => {
      if (gen !== e.gen || e.stopping) return;
      this.log(e.info.partyId, "host", `restart ${e.info.restarts} of ${this.o.maxRestarts}`);
      this.launch(e);
    }, this.o.restartDelayMs).unref();
  }

  private finish(e: Entry, status: "stopped" | "crashed", error?: string): void {
    e.gen++;
    this.stopWatchdog(e);
    if (e.port !== undefined) this.o.ports.release(e.port);
    e.port = undefined;
    e.child = undefined;
    if (status === "stopped") rmSync(e.dataDir, { recursive: true, force: true });
    this.set(e, { status, error });
  }

  private startWatchdog(e: Entry, gen: number): void {
    this.stopWatchdog(e);
    if (process.platform !== "linux" || (!this.o.memoryMb && !this.o.cpuPercent)) return;
    e.watchdog = setInterval(() => this.sample(e, gen), this.o.sampleMs);
    e.watchdog.unref();
  }

  private stopWatchdog(e: Entry): void {
    if (e.watchdog) clearInterval(e.watchdog);
    e.watchdog = undefined;
  }

  /** One watchdog tick: kill the server (a crash, so it restarts) when over a cap. */
  private sample(e: Entry, gen: number): void {
    const pid = e.child?.pid;
    if (gen !== e.gen || e.stopping || pid === undefined) return;
    const usage = readProcUsage(pid);
    if (!usage) return;
    if (this.o.memoryMb && usage.rssKb > this.o.memoryMb * 1024) {
      return this.capKill(e, `used ${Math.round(usage.rssKb / 1024)} MB of memory, over the ${this.o.memoryMb} MB cap`);
    }
    if (this.o.cpuPercent) {
      const now = Date.now();
      e.cpu.push({ t: now, ticks: usage.cpuTicks });
      while (e.cpu.length > 2 && now - e.cpu[1]!.t >= this.o.cpuWindowMs) e.cpu.shift();
      const first = e.cpu[0]!;
      const span = now - first.t;
      if (span >= this.o.cpuWindowMs) {
        const percent = (((usage.cpuTicks - first.ticks) / CLK_TCK) * 1000 * 100) / span;
        if (percent > this.o.cpuPercent) {
          return this.capKill(e, `used ${Math.round(percent)}% CPU for ${Math.round(span / 1000)} s, over the ${this.o.cpuPercent}% cap`);
        }
      }
    }
  }

  private capKill(e: Entry, why: string): void {
    this.log(e.info.partyId, "host", `cap: ${why}`);
    e.info.error = why;
    e.child?.kill("SIGKILL");
  }
}

/** Resident memory (kB) and CPU time (clock ticks) of a process, from /proc. */
export function readProcUsage(pid: number): { rssKb: number; cpuTicks: number } | undefined {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const rss = /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Fields after the ")" that closes the command name: state is field 3, utime 14, stime 15.
    const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const utime = Number(rest[11]);
    const stime = Number(rest[12]);
    return { rssKb: rss ? Number(rss[1]) : 0, cpuTicks: utime + stime };
  } catch {
    return undefined;
  }
}
