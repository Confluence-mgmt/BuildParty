// T-26e (decision 0026e): worker tool processes in T-26c's jail, kind
// "worker". Kept apart from sandbox.ts so that file, which spawns the
// harness's own unconfined fallback, never names the launcher (the Godot
// spawn lint flags any non-literal spawn in a file that mentions it).
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runGodot, sandboxMode, sandboxProbeDetail, type SandboxMode } from "../../sandbox/src/run.ts";
import { log, OUTPUT_CAP, type SandboxOptions, type SandboxResult } from "./sandbox.ts";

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
    const probe = sandboxProbeDetail();
    return { ok: false, mode, why: `unprivileged user namespaces are not available here and there is no sandbox supervisor (BP_SANDBOX_SOCKET); BP_SANDBOX=off is the same${probe ? `. The probe said: ${probe}` : ""}` };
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

const badPath = (p: string) => !isAbsolute(p) || /[\n\0]/.test(p);

/** A worker tool process in T-26c's jail (kind "worker"). */
export async function runJailed(cmd: string, args: string[], opts: SandboxOptions, mode: "uid" | "userns"): Promise<SandboxResult> {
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

