// Running Godot for the hidden verifiers: the pinned binary, a clean
// environment (no API keys reach game code), a timeout, captured output.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
 * Only what Godot needs. Game code from a worker runs here, so nothing else
 * from the environment (ANTHROPIC_API_KEY, GH tokens) is passed on. Each run
 * gets its own XDG folders (Godots started together race on the shader cache).
 */
export function cleanEnv(): NodeJS.ProcessEnv {
  const home = mkdtempSync(join(tmpdir(), "bp-eval-home-"));
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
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
}

const CAP = 4 * 1024 * 1024;

export function runGodot(args: string[], opts: { cwd: string; timeoutMs: number }): Promise<GodotRun> {
  const t0 = Date.now();
  return new Promise((done) => {
    const p = spawn(godotBin(), args, { cwd: opts.cwd, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const add = (b: Buffer) => {
      if (out.length < CAP) out += b.toString("utf8");
    };
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill("SIGKILL");
    }, opts.timeoutMs);
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      done({ code, signal, timedOut, output: out, ms: Date.now() - t0 });
    });
  });
}
