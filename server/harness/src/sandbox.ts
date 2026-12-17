// ProcessSandbox: every process the harness spawns (Godot, check scripts) goes
// through runSandboxed. It enforces a wall-clock timeout (kills the whole
// process group), CPU-seconds and address-space caps (prlimit), and network
// rules: "none" puts the process in its own empty network namespace
// (unshare -rn); "allowlist" routes HTTP(S) through a local proxy that only
// lets listed hosts through. Every run is appended to a log file.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { startAllowlistProxy } from "./netproxy.ts";

export type NetworkPolicy = { mode: "none" } | { mode: "allowlist"; hosts: string[] } | { mode: "open" };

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
  /** Fail instead of running without isolation when network namespaces are unavailable. */
  requireNetworkIsolation?: boolean;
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
}

let netnsProbe: boolean | undefined;

/** Can this machine make an empty network namespace without root? */
export function netnsAvailable(): boolean {
  if (netnsProbe === undefined) {
    const r = spawnSync("unshare", ["-rn", "true"], { stdio: "ignore", timeout: 5000 });
    netnsProbe = r.status === 0;
  }
  return netnsProbe;
}

export function prlimitAvailable(): boolean {
  return spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;
}

const OUTPUT_CAP = 4 * 1024 * 1024;

export async function runSandboxed(cmd: string, args: string[], opts: SandboxOptions): Promise<SandboxResult> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...opts.env })) if (v !== undefined) env[k] = v;

  let argv: string[] = [cmd, ...args];
  let network: SandboxResult["network"] = "open";
  let proxy: Awaited<ReturnType<typeof startAllowlistProxy>> | undefined;

  if (opts.network.mode === "none") {
    if (netnsAvailable()) {
      argv = ["unshare", "-rn", "--", ...argv];
      network = "namespace";
    } else if (opts.requireNetworkIsolation) {
      throw new Error("sandbox: network isolation required but unshare -rn is not available");
    } else {
      // Best effort: point proxies at a dead port so well-behaved tools fail fast.
      Object.assign(env, deadProxyEnv());
      network = "unisolated";
    }
  } else if (opts.network.mode === "allowlist") {
    proxy = await startAllowlistProxy(opts.network.hosts, (line) => log(opts.logFile, `[proxy] ${line}`));
    Object.assign(env, proxyEnv(proxy.url));
    network = "proxy";
  }

  if (prlimitAvailable()) {
    argv = [
      "prlimit",
      `--cpu=${Math.max(1, Math.floor(opts.cpuSeconds))}`,
      `--as=${Math.max(16, Math.floor(opts.memoryMb)) * 1024 * 1024}`,
      "--",
      ...argv,
    ];
  } else {
    log(opts.logFile, "[sandbox] WARNING prlimit not found: CPU and memory caps not applied");
  }

  log(
    opts.logFile,
    `[sandbox] run ${JSON.stringify([cmd, ...args])} cwd=${opts.cwd ?? process.cwd()} timeout=${opts.timeoutMs}ms ` +
      `cpu=${opts.cpuSeconds}s mem=${opts.memoryMb}MB network=${network}` +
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
        resolve({ code, signal, timedOut, stdout, stderr, durationMs, network });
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
