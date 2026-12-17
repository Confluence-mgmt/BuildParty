// The hidden verifier: run a task's verifier/check.gd against a game folder
// with tools/worker-eval/godot/eval_runner.gd, on a fresh copy (the worker's
// folder is never touched, and the check never lands in it).
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyGame } from "./bases.ts";
import { runGodot } from "./godot.ts";
import { API_GD, RUNNER_GD } from "./paths.ts";
import type { Task } from "./tasks.ts";

export const TAG = "BP_EVAL ";

export interface Expectation {
  label: string;
  ok: boolean;
  detail: string;
  t_ms?: number;
}

export interface VerifierResult {
  pass: boolean;
  /** Plain words: why it passed or failed. */
  reason: string;
  passed: number;
  failed: number;
  results: Expectation[];
  exit: number | null;
  timedOut: boolean;
  /** Script errors from the run (the game's or the check's), first 20. */
  errors: string[];
  ms: number;
  /** How the sandbox applied its rules for the check run (sweeps require namespaces). */
  isolation?: string;
}

const ERROR_LINE = /(^|\s)(SCRIPT ERROR|Parse Error|USER SCRIPT ERROR):/;

/**
 * Turn the runner's output into a verdict. Passes only when the check reached
 * its end (one `done` event), recorded at least one expectation and none
 * failed. Lines that hold the tag but are not exactly `BP_EVAL {json}` at the
 * line start make it fail: the game printed something that looks like ours.
 */
export function parseRun(output: string, exit: number | null, timedOut: boolean, nonce?: string): Omit<VerifierResult, "ms"> {
  const results: Expectation[] = [];
  let done = 0;
  let starts = 0;
  let doneCount = -1;
  let malformed = 0;
  let message = "";
  const errors: string[] = [];
  for (const line of output.split("\n")) {
    if (ERROR_LINE.test(line) && errors.length < 20) errors.push(line.trim());
    const i = line.indexOf(TAG);
    if (i < 0) continue;
    if (i !== 0) {
      malformed++;
      continue;
    }
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line.slice(TAG.length));
    } catch {
      malformed++;
      continue;
    }
    if (nonce !== undefined && e.n !== nonce) {
      malformed++;
      continue;
    }
    if (e.event === "start") starts++;
    if (e.event === "done") doneCount = Number(e.passed) + Number(e.failed);
    if (e.event === "expect") results.push({ label: String(e.label), ok: e.ok === true, detail: String(e.detail ?? ""), t_ms: Number(e.t_ms) });
    else if (e.event === "done") done++;
    else if (e.event === "timeout" || e.event === "error") message = String(e.message ?? e.event);
  }
  const failed = results.filter((r) => !r.ok).length;
  const passed = results.length - failed;
  const base = { passed, failed, results, exit, timedOut, errors };
  const no = (reason: string) => ({ ...base, pass: false, reason });
  if (malformed) return no(`the run printed ${malformed} line(s) that imitate the verifier's output`);
  if (timedOut) return no("Godot did not finish in time");
  if (nonce !== undefined && starts !== 1) return no(`the run printed ${starts} start events (want exactly 1)`);
  if (done !== 1) {
    const err = errors[0] ? `: ${errors[0]}` : "";
    return no(message || `the verifier stopped before its end${err}`);
  }
  if (exit !== 0) return no(`Godot exited ${exit}`);
  if (!results.length) return no("the verifier checked nothing");
  if (doneCount !== results.length) return no(`the verifier's end reports ${doneCount} checks but ${results.length} were printed`);
  if (failed) return no(`${failed} of ${results.length} checks failed: ${results.filter((r) => !r.ok).map((r) => `${r.label} (${r.detail || "no"})`).join("; ")}`);
  return { ...base, pass: true, reason: `all ${results.length} checks passed` };
}

/** Import the game, then run the task's hidden check on a fresh copy of gameDir. */
export async function verify(task: Pick<Task, "check" | "maxSeconds">, gameDir: string, outDir: string): Promise<VerifierResult> {
  const work = mkdtempSync(join(tmpdir(), "bp-eval-verify-"));
  const game = copyGame(gameDir, join(work, "game"));
  try {
    mkdirSync(outDir, { recursive: true });
    const box = { writable: [work, outDir], logFile: join(outDir, "sandbox.log") };
    const imp = await runGodot(["--headless", "--path", game, "--import"], { cwd: game, timeoutMs: 5 * 60_000, ...box });
    writeFileSync(join(outDir, "import.log"), imp.output);
    const addon = join(game, "addons/buildparty_eval");
    mkdirSync(addon, { recursive: true });
    copyFileSync(RUNNER_GD, join(addon, "eval_runner.gd"));
    copyFileSync(API_GD, join(addon, "eval_api.gd"));
    copyFileSync(task.check, join(addon, "check.gd"));
    const nonce = randomBytes(16).toString("hex");
    writeFileSync(join(addon, "nonce.txt"), nonce);
    const max = task.maxSeconds ?? 60;
    const r = await runGodot(
      ["--headless", "--path", game, "--audio-driver", "Dummy", "--fixed-fps", "30",
        "-s", "res://addons/buildparty_eval/eval_runner.gd", "--", `--out=${outDir}`, `--max-seconds=${max}`],
      { cwd: game, timeoutMs: (max + 60) * 1000, ...box },
    );
    writeFileSync(join(outDir, "verify.log"), r.output);
    const v = { ...parseRun(r.output, r.code, r.timedOut, nonce), ms: imp.ms + r.ms, isolation: r.isolation };
    writeFileSync(join(outDir, "verifier.json"), JSON.stringify(v, null, 2) + "\n");
    return v;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
