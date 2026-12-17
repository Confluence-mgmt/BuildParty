// ProcessSandbox: every process the harness spawns (Godot, check scripts) goes
// through runSandboxed. It enforces a wall-clock timeout (kills the whole
// process group), CPU-seconds and address-space caps (prlimit), a minimal
// environment (no API keys), and isolation through Linux namespaces:
// - network "none": own empty network namespace (unshare -n);
// - network "allowlist": HTTP(S) through a local proxy that only forwards
//   listed hosts (cooperative: it relies on proxy variables);
// - filesystem (T-26e, decision 0026e): a run with a filesystem policy is a
//   worker tool process and goes through T-26c's launcher (server/sandbox,
//   kind "worker"): its own uid (the image's supervisor) or user namespace
//   (CI, dev), new PID, mount, IPC, UTS and network namespaces, and a nearly
//   empty root holding only the system read-only, the toolchain read-only
//   (Godot and its templates, scripts/ci, the Genex check script), the
//   workspace and output folders read-write and a private /tmp. No /data,
//   no database, no game store, no app source, no home, no env files, no
//   app /proc. Where that cannot be had, a run that requires isolation is
//   refused; others fall back to src/confine.sh (everything read-only) or
//   no confinement, said in the log.
// Every run is appended to a log file.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runGodot, sandboxMode, type SandboxMode } from "../../sandbox/src/run.ts";
import { startAllowlistProxy } from "./netproxy.ts";

export type NetworkPolicy = { mode: "none" } | { mode: "allowlist"; hosts: string[] } | { mode: "open" };

const CONFINE = fileURLToPath(new URL("./confine.sh", import.meta.url));

/** Host variables a sandboxed process may inherit. Everything else (API keys, tokens) is dropped. */
export const ENV_ALLOW = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "DISPLAY", "XAUTHORITY"];

export interface FilesystemPolicy {
  /** The only places the process may write. */
  writable: string[];
  /** Host dir mounted as the process's private /tmp. */
  tmpDir: string;
  /** More folders it may read (the toolchain below is always added). */
  readOnly?: string[];
}

export interface SandboxOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs: number;
  /** RLIMIT_CPU in seconds. */
  cpuSeconds: number;
  /** RLIMIT_AS in megabytes. */
  memoryMb: number;
  network: NetworkPolicy;
  /** Append a record of the run (command, limits, exit, output) here. */
  logFile: string;
  /** Confine writes to these dirs (needs namespaces). */
  filesystem?: FilesystemPolicy;
  /**
   * Fail instead of running when namespaces are unavailable and the network
   * or filesystem policy would not be enforced.
   */
  requireIsolation?: boolean;
}

export interface SandboxResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** How network rules were actually applied. */
  network: "namespace" | "proxy" | "open" | "unisolated";
  /** How the filesystem policy was applied. */
  filesystem: "confined" | "unconfined" | "none";
  /** T-26e: how a confined run was isolated: T-26c's launcher in "uid" or "userns" mode, the older read-only remount ("readonly"), or not at all. */
  isolation?: "uid" | "userns" | "readonly" | "none";
  /** Why the sandbox killed it (a process or memory cap, the timeout), if it did. */
  killedBy?: string;
}

let netnsProbe: boolean | undefined;

/** Namespaces every confined run gets: user, mount, pid (fresh /proc), hostname, IPC. */
const NS_FLAGS = ["-r", "-m", "-p", "-u", "-i", "--fork", "--kill-child", "--mount-proc"];

/** Can this machine make unprivileged user, mount, pid and network namespaces? */
export function netnsAvailable(): boolean {
  if (netnsProbe === undefined) {
    const r = spawnSync("unshare", [...NS_FLAGS, "-n", "true"], { stdio: "ignore", timeout: 5000 });
    netnsProbe = r.status === 0 && spawnSync("setpriv", ["--help"], { stdio: "ignore" }).status === 0;
  }
  return netnsProbe;
}

export function prlimitAvailable(): boolean {
  return spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;
}

/** Output kept per stream; anything past it is dropped. */
export const OUTPUT_CAP = 4 * 1024 * 1024;

/** Exit code of a run whose sandbox could not be set up (as confine.sh and jail.sh exit). */
export const SANDBOX_SETUP_EXIT = 70;

/** T-26b's pattern: variable names that look like secrets never reach a sandboxed tool process. */
export const SECRETISH = /(KEY|SECRET|TOKEN|PASSW|CREDENTIAL|DSN|COOKIE|AUTH|DATABASE_URL)/i;
/** Host variables a jailed worker tool process may inherit (HOME only as a name: the host home is not in the jail). */
const JAIL_ENV_ALLOW = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "DISPLAY"];

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

export interface WorkerIsolation {
  ok: boolean;
  mode: SandboxMode;
  /** Why not, in plain words, when ok is false. */
  why?: string;
}

/**
 * Can worker tool processes be isolated here (T-26c's launcher in "uid" or
 * "userns" mode)? Real workers refuse to start when not (cli.ts, and T-47's
 * party wiring through the same function).
 */
export function workerIsolation(env: NodeJS.ProcessEnv = process.env): WorkerIsolation {
  if ((env.BP_SANDBOX ?? "").toLowerCase() === "off") return { ok: false, mode: "off", why: "BP_SANDBOX=off turns isolation off" };
  try {
    // The launcher picks its mode once per process, from process.env; `env` can only turn it off.
    const mode = sandboxMode();
    if (mode !== "off") return { ok: true, mode };
    return { ok: false, mode, why: "unprivileged user namespaces are not available here and there is no sandbox supervisor (BP_SANDBOX_SOCKET); BP_SANDBOX=off is the same" };
  } catch (e) {
    return { ok: false, mode: "off", why: (e as Error).message };
  }
}

/** Whether real workers (live models) are asked for: BP_WORKERS=real, or any live run in production. */
export function realWorkers(env: NodeJS.ProcessEnv = process.env, live = true): boolean {
  if ((env.BP_WORKERS ?? "").toLowerCase() === "real") return true;
  return live && env.NODE_ENV === "production";
}

/** The read-only toolchain every worker tool process gets: scripts/ci, the Genex check script, Godot's own folder and its export templates. */
export function toolchain(env: Record<string, string | undefined>): string[] {
  const out = [join(REPO_ROOT, "scripts/ci"), join(REPO_ROOT, "vendor/genex/src/plugins/godot/scripts")];
  // Only the Godot binary's own folder (never a parent: GODOT=/home/dev/godot would otherwise bind /home).
  // BP_GODOT_CACHE is not needed inside: with GODOT set, scripts/ci never installs.
  if (env.GODOT && isAbsolute(env.GODOT)) out.push(dirname(env.GODOT));
  out.push(join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "godot/export_templates"));
  return out.filter((p) => existsSync(p));
}

export async function runSandboxed(cmd: string, args: string[], opts: SandboxOptions): Promise<SandboxResult> {
  if (opts.filesystem) {
    const iso = workerIsolation();
    if (iso.ok) return runJailed(cmd, args, opts, iso.mode as "uid" | "userns");
    if (opts.requireIsolation) throw new Error(`sandbox: isolation required but worker tool processes cannot be isolated here: ${iso.why}`);
    log(opts.logFile, `[sandbox] WARNING worker tool process not jailed (${iso.why}); falling back`);
  }
  const env: Record<string, string> = {};
  for (const k of ENV_ALLOW) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  for (const [k, v] of Object.entries(opts.env ?? {})) if (v !== undefined) env[k] = v;

  let argv: string[] = [cmd, ...args];
  let network: SandboxResult["network"] = "open";
  let filesystem: SandboxResult["filesystem"] = opts.filesystem ? "unconfined" : "none";
  let proxy: Awaited<ReturnType<typeof startAllowlistProxy>> | undefined;
  const ns = netnsAvailable();
  const wantNet = opts.network.mode === "none";
  if (!ns && opts.requireIsolation && (wantNet || opts.filesystem)) {
    throw new Error("sandbox: isolation required but unprivileged namespaces (unshare -rmn) are not available");
  }

  if (opts.network.mode === "allowlist") {
    proxy = await startAllowlistProxy(opts.network.hosts, (line) => log(opts.logFile, `[proxy] ${line}`));
    Object.assign(env, proxyEnv(proxy.url));
    network = "proxy";
  } else if (wantNet) {
    network = ns ? "namespace" : "unisolated";
    // Without a namespace, point proxies at a dead port so well-behaved tools fail fast.
    if (!ns) Object.assign(env, deadProxyEnv());
  }
  if (opts.filesystem && ns) {
    mkdirSync(opts.filesystem.tmpDir, { recursive: true });
    argv = ["bash", CONFINE, resolve(opts.filesystem.tmpDir), ...opts.filesystem.writable.map((w) => resolve(w)), "--", ...argv];
    filesystem = "confined";
  }
  if (ns) {
    // Always a pid namespace when available, so nothing outlives a timeout.
    argv = ["unshare", ...NS_FLAGS, ...(wantNet ? ["-n"] : []), "--", ...argv];
  }

  if (prlimitAvailable()) {
    argv = [
      "prlimit",
      `--cpu=${Math.max(1, Math.floor(opts.cpuSeconds))}`,
      `--as=${Math.max(16, Math.floor(opts.memoryMb)) * 1024 * 1024}`,
      "--",
      ...argv,
    ];
  } else if (opts.requireIsolation) {
    throw new Error("sandbox: isolation required but prlimit (CPU and memory caps) is not available");
  } else {
    log(opts.logFile, "[sandbox] WARNING prlimit not found: CPU and memory caps not applied");
  }

  log(
    opts.logFile,
    `[sandbox] run ${JSON.stringify([cmd, ...args])} cwd=${opts.cwd ?? process.cwd()} timeout=${opts.timeoutMs}ms ` +
      `cpu=${opts.cpuSeconds}s mem=${opts.memoryMb}MB network=${network} filesystem=${filesystem}` +
      (opts.filesystem ? ` writable=${opts.filesystem.writable.join(",")}` : "") +
      (opts.network.mode === "allowlist" ? ` allow=${opts.network.hosts.join(",")}` : ""),
  );

  const started = Date.now();
  try {
    return await new Promise<SandboxResult>((resolve, reject) => {
      const child = spawn(argv[0], argv.slice(1), { cwd: opts.cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      child.stdout.on("data", (d: Buffer) => {
        if (stdout.length < OUTPUT_CAP) stdout += d.toString();
      });
      child.stderr.on("data", (d: Buffer) => {
        if (stderr.length < OUTPUT_CAP) stderr += d.toString();
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
      }, opts.timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        killGroup(child.pid); // reap anything the command left behind
        const durationMs = Date.now() - started;
        log(
          opts.logFile,
          `[sandbox] exit code=${code} signal=${signal} timedOut=${timedOut} ${durationMs}ms\n` +
            `--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}\n--- end ---`,
        );
        resolve({ code, signal, timedOut, stdout, stderr, durationMs, network, filesystem, isolation: filesystem === "confined" ? "readonly" : "none" });
      });
    });
  } finally {
    await proxy?.close();
  }
}

const badPath = (p: string) => !isAbsolute(p) || /[\n\0]/.test(p);

/** A worker tool process in T-26c's jail (kind "worker"). */
async function runJailed(cmd: string, args: string[], opts: SandboxOptions, mode: "uid" | "userns"): Promise<SandboxResult> {
  const fs = opts.filesystem!;
  if (opts.network.mode !== "none") {
    throw new Error(`sandbox: worker tool processes have no network (asked for "${opts.network.mode}"); model calls stay in the harness`);
  }
  const started = Date.now();
  const setupFailed = (why: string): SandboxResult => {
    log(opts.logFile, `[sandbox] refused ${JSON.stringify([cmd, ...args])}: ${why}`);
    return { code: SANDBOX_SETUP_EXIT, signal: null, timedOut: false, stdout: "", stderr: `sandbox: ${why}\n`, durationMs: 0, network: "namespace", filesystem: "confined", isolation: mode };
  };
  for (const p of [...fs.writable, ...(fs.readOnly ?? []), fs.tmpDir, ...(opts.cwd ? [opts.cwd] : [])]) {
    if (badPath(p)) return setupFailed(`folder must be one absolute path with no newline: ${JSON.stringify(p)}`);
  }
  const env: Record<string, string> = {};
  for (const k of JAIL_ENV_ALLOW) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  for (const [k, v] of Object.entries(opts.env ?? {})) {
    if (v === undefined) continue;
    if (SECRETISH.test(k)) throw new Error(`sandbox: ${k} looks like a secret; worker tool processes never get secrets`);
    env[k] = v;
  }
  const writable = fs.writable.map((w) => resolve(w));
  for (const w of writable) mkdirSync(w, { recursive: true });
  const tmp = resolve(fs.tmpDir);
  mkdirSync(tmp, { recursive: true });
  const read = [...toolchain(env), ...(fs.readOnly ?? []).map((r) => resolve(r))];
  log(
    opts.logFile,
    `[sandbox] run ${JSON.stringify([cmd, ...args])} cwd=${opts.cwd ?? "/tmp"} timeout=${opts.timeoutMs}ms ` +
      `cpu=${opts.cpuSeconds}s mem=${opts.memoryMb}MB network=namespace filesystem=confined isolation=${mode} ` +
      `writable=${writable.join(",")} readonly=${read.join(",")} tmp=${tmp}`,
  );
  let p;
  try {
    p = runGodot("worker", cmd, args, {
      env,
      cwd: opts.cwd,
      write: writable,
      read,
      tmp,
      limits: { timeoutMs: Math.max(1, Math.floor(opts.timeoutMs)), cpuSeconds: Math.max(1, Math.floor(opts.cpuSeconds)), memoryMb: Math.max(16, Math.floor(opts.memoryMb)) },
      log: (line) => log(opts.logFile, `[sandbox] ${line}`),
    });
  } catch (e) {
    return setupFailed((e as Error).message.replace(/^sandbox: /, ""));
  }
  let stdout = "";
  let stderr = "";
  p.stdout.on("data", (d: Buffer) => {
    if (stdout.length < OUTPUT_CAP) stdout += d.toString();
  });
  p.stderr.on("data", (d: Buffer) => {
    if (stderr.length < OUTPUT_CAP) stderr += d.toString();
  });
  p.on("error", (e: Error) => {
    if (stderr.length < OUTPUT_CAP) stderr += `sandbox: ${e.message}\n`;
  });
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((done) => p.once("close", (c: number | null, s: NodeJS.Signals | null) => done([c, s])));
  const durationMs = Date.now() - started;
  const timedOut = /longer than/.test(p.killedBy ?? "");
  log(
    opts.logFile,
    `[sandbox] exit code=${code} signal=${signal} timedOut=${timedOut}${p.killedBy ? ` killedBy=${JSON.stringify(p.killedBy)}` : ""} ${durationMs}ms\n` +
      `--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}\n--- end ---`,
  );
  return { code, signal, timedOut, stdout, stderr, durationMs, network: "namespace", filesystem: "confined", isolation: mode, killedBy: p.killedBy };
}

function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

function proxyEnv(url: string): Record<string, string> {
  return { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, ALL_PROXY: url, NO_PROXY: "", no_proxy: "" };
}

function deadProxyEnv(): Record<string, string> {
  return proxyEnv("http://127.0.0.1:9");
}

export function log(file: string, line: string): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
}
