// Dry run of plan.json through the real T-05 harness CLI: every task becomes
// `harness run --fake --game <dir> --task <task> --accept <criterion>...`.
// --fake swaps in fake models and checks (no API key, no Godot) but runs the
// harness loop itself, so this proves the plan's shape is what it accepts.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPO_ROOT } from "./paths.ts";
import { validate } from "./schema.ts";
import type { BuildPlan } from "./types.ts";

export const HARNESS_BIN = join(REPO_ROOT, "server/harness/bin/harness.mjs");

export interface PlanCheckResult {
  id: string;
  status: string;
  exitCode: number;
  detail: string;
}

export function harnessArgs(gameDir: string, t: BuildPlan["tasks"][number], out: string): string[] {
  return ["run", "--fake", "--game", gameDir, "--task", `${t.title}: ${t.task}`, ...t.acceptance.flatMap((a) => ["--accept", a]), "--out", out];
}

export async function checkPlan(gameDir: string, opts: { out: string; limit?: number }): Promise<PlanCheckResult[]> {
  const dir = resolve(gameDir);
  const plan = JSON.parse(readFileSync(join(dir, ".buildparty/plan.json"), "utf8")) as BuildPlan;
  const errs = validate("plan", plan);
  if (errs.length) throw new Error(`plan.json is invalid: ${errs.join("; ")}`);
  const results: PlanCheckResult[] = [];
  for (const t of plan.tasks.slice(0, opts.limit ?? plan.tasks.length)) {
    const out = join(opts.out, t.id);
    mkdirSync(out, { recursive: true });
    const { code, stdout, stderr } = await run(process.execPath, [HARNESS_BIN, ...harnessArgs(dir, t, out)]);
    let status = "error";
    try {
      status = JSON.parse(stdout).status;
    } catch {
      /* not JSON: usage error */
    }
    results.push({ id: t.id, status, exitCode: code, detail: code === 0 ? "" : (stderr || stdout).slice(-2000) });
  }
  return results;
}

function run(cmd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { cwd: REPO_ROOT, env: { ...process.env, ANTHROPIC_API_KEY: "" } });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("error", rej);
    p.on("close", (code) => res({ code: code ?? 1, stdout, stderr }));
  });
}
