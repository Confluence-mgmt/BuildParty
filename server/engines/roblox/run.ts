// The Roblox launcher (T-35): the only file in server/engines/roblox/ that
// starts a process (tests/lint.test.ts lists it in LAUNCHERS). Party code
// (Luau specs run by Lune, Rojo projects) runs only through
// tools/roblox/check.sh inside the harness sandbox: no network, writes only
// to the game copy and the output folder, host environment dropped. The
// one-time tool install (tools/roblox/install.sh) is a trusted step with
// network on, outside the sandbox, like Godot's install-godot.sh.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { runSandboxed } from "../../harness/src/sandbox.ts";
import type { CheckStep } from "../../harness/src/types.ts";
import type { CheckResult } from "../types.ts";

/** The steps tools/roblox/check.sh knows, in its order. */
export const ROBLOX_STEPS = ["lint", "format", "analyze", "test", "build"] as const;
export type RobloxStep = (typeof ROBLOX_STEPS)[number];

/** confine.sh exits with this when the sandbox could not be set up; the command never ran. */
const SANDBOX_SETUP_FAILED = 70;

export interface RobloxRunOptions {
  repoRoot: string;
  /** Folder with rojo, lune, selene, stylua, luau-lsp and roblox.d.luau. */
  bin: string;
  /** Run where namespaces are unavailable (network and filesystem then not enforced). Default false: refuse. */
  allowUnisolated?: boolean;
  timeoutMs?: number;
  cpuSeconds?: number;
  memoryMb?: number;
}

/** Install the pinned tools (network on, trusted). Returns the tools folder. */
export function installRobloxTools(repoRoot: string): string {
  const r = spawnSync(join(repoRoot, "tools/roblox/install.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`tools/roblox/install.sh failed: ${r.stderr || r.error?.message || `exit ${r.status}`}`);
  return r.stdout.trim().split("\n").pop()!;
}

/** The tools folder plus the real folder of every tool linked into it (a stand-in bin may link to the real tools). */
function toolFolders(bin: string): string[] {
  const dirs = new Set([realpathSync(bin)]);
  for (const name of readdirSync(bin)) {
    try {
      dirs.add(dirname(realpathSync(join(bin, name))));
    } catch {
      // A dangling link: the step that needs it fails with its own message.
    }
  }
  return [...dirs];
}

/**
 * Run tools/roblox/check.sh on gameDir in the sandbox, writing the log,
 * sourcemap and .rbxl under outDir. One CheckStep per check.sh step
 * ("roblox-project", "roblox-lint", ...), read from the steps.txt record
 * check.sh writes (never from output, which specs can print into), plus
 * "sandbox" or "timeout" when those failed.
 */
export async function runRobloxCheck(gameDir: string, outDir: string, steps: readonly RobloxStep[], o: RobloxRunOptions): Promise<CheckResult> {
  mkdirSync(outDir, { recursive: true });
  // Real paths: the sandbox binds folders by their real path, and check.sh compares real paths.
  if (existsSync(gameDir)) gameDir = realpathSync(gameDir);
  outDir = realpathSync(outDir);
  const logPath = join(outDir, "checks.log");
  const stepsFile = join(outDir, "steps.txt");
  rmSync(stepsFile, { force: true });
  const started = Date.now();
  const r = await runSandboxed("bash", [join(o.repoRoot, "tools/roblox/check.sh"), gameDir, ...steps], {
    cwd: gameDir,
    env: { HOME: join(outDir, "home"), BP_ROBLOX_BIN: o.bin, BP_CI_OUT: outDir, NO_COLOR: "1" },
    timeoutMs: o.timeoutMs ?? 5 * 60_000,
    cpuSeconds: o.cpuSeconds ?? 600,
    memoryMb: o.memoryMb ?? 16_384,
    network: { mode: "none" },
    // The worker jail (T-26e) shows only the generic toolchain: add check.sh's own folder and the tools.
    filesystem: { writable: [gameDir, outDir], tmpDir: join(outDir, "tmp"), readOnly: [join(o.repoRoot, "tools/roblox"), ...toolFolders(o.bin)] },
    requireIsolation: !o.allowUnisolated,
    logFile: logPath,
  });
  const out = `${r.stdout}\n${r.stderr}`;
  const parsed = existsSync(stepsFile) ? parseRobloxSteps(readFileSync(stepsFile, "utf8")) : [];
  let result: CheckStep[] = parsed;
  if (r.code === SANDBOX_SETUP_FAILED && parsed.length === 0) result = [{ name: "sandbox", ok: false }];
  else if (r.timedOut) result = [...parsed, { name: "timeout", ok: false }];
  else if (parsed.length === 0) result = [{ name: "roblox", ok: false }];
  const ok = r.code === 0 && !r.timedOut && result.length > 0 && result.every((s) => s.ok);
  return { ok, steps: result, logPath, logTail: out.slice(-12_000), durationMs: Date.now() - started };
}

/** "roblox-<step>: ok|FAILED" lines (check.sh's steps.txt), in order. */
export function parseRobloxSteps(out: string): CheckStep[] {
  return [...out.matchAll(/^roblox-([a-z]+): (ok|FAILED)$/gm)].map((m) => ({ name: `roblox-${m[1]}`, ok: m[2] === "ok" }));
}
