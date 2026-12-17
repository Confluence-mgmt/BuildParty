// Running Godot for the hidden verifiers: the pinned binary, inside the
// harness's ProcessSandbox (own user, mount and pid namespaces with a fresh
// /proc, no network, writes only to the game copy and the output dir, host
// env dropped), so worker-written game code can't read this process's
// environment (ANTHROPIC_API_KEY in a sweep) or send anything out.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSandboxed } from "../../../server/harness/src/sandbox.ts";
import { INSTALL_GODOT } from "./paths.ts";

let cached: string | undefined;

/** GODOT (or GODOT_BIN) if set, else the pinned Godot from scripts/ci/install-godot.sh. */
export function godotBin(): string {
  if (cached) return cached;
  const env = process.env.GODOT ?? process.env.GODOT_BIN;
  if (env) return (cached = env);
  const r = spawnSync(INSTALL_GODOT, [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  const bin = r.stdout.trim().split("\n").at(-1)!;
  return (cached = bin);
}

/**
 * Must the verifier refuse to run without namespaces? Always when an API key
 * is in this process's environment (a sweep), or when BP_EVAL_REQUIRE_SANDBOX=1.
 * Dry validation of our own reference diffs may run unconfined.
 */
export function isolationRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BP_EVAL_REQUIRE_SANDBOX === "1" || Boolean(env.ANTHROPIC_API_KEY);
}

/** Each run's own HOME and XDG folders (Godots started together race on the shader cache). */
export function godotEnv(home: string): Record<string, string> {
  return {
    HOME: home,
    XDG_DATA_HOME: join(home, "data"),
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_CACHE_HOME: join(home, "cache"),
    LANG: "C.UTF-8",
  };
}

export interface GodotRun {
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  output: string;
  ms: number;
  /** How the sandbox applied network and filesystem rules. */
  isolation: string;
}

/** Run Godot with writes allowed only in `writable` (the game copy and the output dir). */
export async function runGodot(args: string[], opts: { cwd: string; timeoutMs: number; writable: string[]; logFile: string }): Promise<GodotRun> {
  const home = mkdtempSync(join(tmpdir(), "bp-eval-home-"));
  try {
    const r = await runSandboxed(godotBin(), args, {
      cwd: opts.cwd,
      env: godotEnv(home),
      timeoutMs: opts.timeoutMs,
      cpuSeconds: Math.ceil((opts.timeoutMs / 1000) * 2),
      memoryMb: 16_384,
      network: { mode: "none" },
      filesystem: { writable: [...opts.writable, home], tmpDir: join(home, "tmp") },
      requireIsolation: isolationRequired(),
      logFile: opts.logFile,
    });
    return {
      code: r.code, signal: r.signal, timedOut: r.timedOut,
      output: r.stdout + "\n" + r.stderr, ms: r.durationMs,
      isolation: `network=${r.network} filesystem=${r.filesystem}`,
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
