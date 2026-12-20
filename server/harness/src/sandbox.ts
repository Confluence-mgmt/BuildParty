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
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { realWorkers, runJailed, workerIsolation } from "./jail.ts";
import { startAllowlistProxy } from "./netproxy.ts";
import { pausableTimeout } from "../../sandbox/src/pausable.ts";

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

export { realWorkers, SANDBOX_SETUP_EXIT, SECRETISH, toolchain, workerIsolation, type WorkerIsolation } from "./jail.ts";

export async function runSandboxed(cmd: string, args: string[], opts: SandboxOptions): Promise<SandboxResult> {
  if (opts.filesystem) {
    const iso = workerIsolation();
    if (iso.ok) return runJailed(cmd, args, opts, iso.mode as "uid" | "userns");
    if (opts.requireIsolation) throw new Error(`sandbox: isolation required but worker tool processes cannot be isolated here: ${iso.why}`);
    // T-26g (spot-check M1): with real workers (BP_WORKERS=real, or production) model-written code never
    // runs unjailed, whatever the caller asked (--allow-unisolated in the gates or e2e CLIs, T-47's wiring).
    if (realWorkers()) throw new Error(`sandbox: real workers need isolation, and worker tool processes cannot be isolated here: ${iso.why}`);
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
      // T-98: time the worker spent paused for a friend's change does not count.
      const timer = pausableTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
      }, opts.timeoutMs);
      child.on("error", (e) => {
        timer.clear();
        reject(e);
      });
      child.on("close", (code, signal) => {
        timer.clear();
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
