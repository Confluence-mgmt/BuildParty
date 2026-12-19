// The sweep: for each task, the real studio harness (lead, worker, gates) on
// a fresh copy of the task's base, then the hidden verifier on every
// attempt's copy. Costs money: manual workflow only (worker-eval.yml).
import { isolationRequired } from "./godot.ts";
import { netnsAvailable, prlimitAvailable } from "../../../server/harness/src/sandbox.ts";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareBase } from "./bases.ts";
import { BUILD_DIR, REPO_ROOT, RESULTS_DOC, SPEND_LOG } from "./paths.ts";
import { RESULTS_HEADER, resultsRow, summaryMarkdown, sweepMetrics, type AttemptEval, type SweepMetrics, type TaskEval } from "./metrics.ts";
import { acceptanceLines, loadBases, loadTasks, type Task } from "./tasks.ts";
import { verify, type VerifierResult } from "./verify.ts";
import { saveCopies } from "./replay.ts";
import type { HarnessResult } from "./engine.ts";

export interface SweepOptions {
  tasks?: string[];
  model?: string;
  effort?: string;
  label?: string;
  /** Stop starting new tasks once the sweep has spent this much (default 15). */
  maxUsd?: number;
  /** Per-task cap passed to the harness (default 2). */
  taskUsd?: number;
  /** Write rows to docs/worker-eval-results.md and docs/spend-log.md (default true). */
  docs?: boolean;
  out?: string;
}

type Verify = (task: Task, gameDir: string, outDir: string) => Promise<VerifierResult>;

/**
 * Read one harness result into per-attempt verdicts. `copyOf(n)` is attempt
 * n's kept worker copy; the verifier runs there (never on the merged game,
 * so a rejected attempt is judged too).
 */
export async function evaluateTask(task: Task, result: HarnessResult, seconds: number, copyOf: (n: number) => string, verifyFn: Verify): Promise<TaskEval> {
  const attempts: AttemptEval[] = [];
  for (const rec of result.attempts) {
    const gates = rec.gates ?? [];
    const rv = gates.find((g) => g.gate === "reviewer" && !g.skipped);
    const failed = gates.find((g) => !g.ok && !g.skipped);
    const a: AttemptEval = {
      attempt: rec.attempt,
      accepted: rec.outcome === "passed",
      failedGate: rec.outcome === "passed" ? undefined : rec.failedGate ?? (["no_changes", "worker_stopped", "budget_exceeded"].includes(rec.outcome) ? "worker" : rec.outcome),
      reason: failed?.reason ?? (rec.outcome === "passed" ? undefined : `${rec.outcome}: ${rec.worker.summary.slice(0, 200)}`),
      reviewed: rv !== undefined,
      reviewerPass: rv?.ok,
    };
    if (rec.changedFiles.length === 0) {
      a.verifierPass = false;
      a.verifierReason = "no changes (the base fails every verifier, checked in CI)";
    } else {
      const copy = copyOf(rec.attempt);
      if (existsSync(copy)) {
        const v = await verifyFn(task, copy, join(result.artifacts.dir, `attempt-${rec.attempt}`, "bundle", "verifier"));
        a.verifierPass = v.pass;
        a.verifierReason = v.reason;
      } else {
        a.verifierReason = "the attempt's copy was not kept";
      }
    }
    attempts.push(a);
  }
  const last = attempts.at(-1);
  const accepted = result.status === "passed";
  return {
    id: task.id,
    base: task.base,
    kind: task.kind,
    accepted,
    pass: accepted && last?.accepted === true && last.verifierPass === true,
    solved: last?.verifierPass === true,
    costUsd: result.cost.usd,
    turns: result.cost.turns,
    seconds,
    attempts,
    failedGate: accepted ? undefined : last?.failedGate ?? result.failedGate ?? "error",
    reason: accepted ? undefined : last?.reason ?? result.failureReport,
    error: result.error,
  };
}

export function gitCommit(): string {
  const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

/** Add the sweep's row to the results table in docs/worker-eval-results.md. */
export function appendResults(row: string, file = RESULTS_DOC): void {
  if (!existsSync(file)) throw new Error(`${file} is missing; it holds the results table`);
  insertTableRow(file, row, RESULTS_HEADER.split("\n")[0]);
}

/**
 * One row in docs/spend-log.md (date, suite, task, cost in USD, result),
 * inserted after the table's last row: the file has notes below the table.
 */
export function appendSpend(row: { date: string; suite: string; task: string; usd: number; result: string }, file = SPEND_LOG): void {
  const line = `| ${row.date} | ${row.suite} | ${row.task} | ${row.usd.toFixed(2)} | ${row.result.replace(/\|/g, "/")} |`;
  insertTableRow(file, line, "| Date | Suite | Task | Cost (USD) | Result |");
}

/** Insert a row after the last row of the file's (first) table; make the file if missing. */
export function insertTableRow(file: string, line: string, header: string): void {
  if (!existsSync(file)) {
    const cols = header.split("|").length - 2;
    writeFileSync(file, [header, `|${"---|".repeat(cols)}`, line, ""].join("\n"));
    return;
  }
  const lines = readFileSync(file, "utf8").split("\n");
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) throw new Error(`${file} has no table with the header ${header}`);
  let end = start;
  while (end + 1 < lines.length && lines[end + 1].startsWith("|")) end++;
  lines.splice(end + 1, 0, line);
  writeFileSync(file, lines.join("\n"));
}

/** A dollar cap from the command line or workflow input: a finite number above 0, else undefined. */
export function usdCap(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export async function runSweep(o: SweepOptions, verifyFn: Verify = verify): Promise<number> {
  for (const [name, v] of [["max-usd", o.maxUsd], ["task-usd", o.taskUsd]] as const) {
    if (v !== undefined && usdCap(v) === undefined) {
      process.stderr.write(`worker-eval run: --${name} must be a number of dollars above 0 (got ${JSON.stringify(v)}); nothing was run\n`);
      return 2;
    }
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("worker-eval run: ANTHROPIC_API_KEY is not set (the sweep uses real models). `worker-eval validate` is the dry check.\n");
    return 2;
  }
  // Verifiers refuse to run unconfined when a key is around: check before any
  // task spends, or every task would pay for its worker and then error.
  if (isolationRequired() && !(netnsAvailable() && prlimitAvailable())) {
    process.stderr.write("worker-eval run: the verifier sandbox needs unprivileged namespaces (unshare) and prlimit, and this machine lacks them; nothing was run\n");
    return 2;
  }
  const { realEngine, runHarness } = await import("./engine.ts");
  const tasks = loadTasks(o.tasks);
  const bases = loadBases();
  const runId = `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${o.label ?? "sweep"}`;
  const out = o.out ?? join(BUILD_DIR, runId);
  mkdirSync(out, { recursive: true });
  const maxUsd = o.maxUsd ?? 15;
  const taskUsd = o.taskUsd ?? 2;
  const evals: TaskEval[] = [];
  let spent = 0;
  // INFRA_ERROR preflight ($0): the worker tools must reach the engine on this runner before any task spends.
  if (tasks.length) {
    const { realEngine: re, toolsPreflight, INFRA_EXIT } = await import("./engine.ts");
    const first = tasks[0]!;
    const pre = prepareBase(first, bases, join(out, "_preflight", "game", first.base));
    const deps = await re(pre, { allowUnisolated: process.env.BP_ALLOW_UNISOLATED === "1" });
    const why = await toolsPreflight(deps.engine, pre, join(out, "_preflight", "tools"));
    if (why) {
      process.stderr.write(`worker-eval run: infra_error (preflight, $0 spent): ${why}\n`);
      return INFRA_EXIT;
    }
    console.log("[worker-eval] preflight: worker tools import and replay on this runner ($0)");
  }
  for (const task of tasks) {
    if (spent >= maxUsd) {
      console.log(`[worker-eval] stop: spent $${spent.toFixed(2)} of the $${maxUsd} sweep cap; ${tasks.length - evals.length} task(s) not run`);
      break;
    }
    const dir = join(out, task.id);
    const game = prepareBase(task, bases, join(dir, "game", task.base));
    const t0 = Date.now();
    let te: TaskEval;
    try {
      const deps = await realEngine(game, { model: o.model, effort: o.effort, allowUnisolated: process.env.BP_ALLOW_UNISOLATED === "1" });
      const result = await runHarness(
        {
          gameDir: game, task: task.request, taskId: task.id, mechanic: task.mechanic, acceptance: acceptanceLines(task),
          caps: { taskUsd }, artifactsDir: join(dir, "harness"), workRoot: join(dir, "work"), keepCopies: true, merge: false,
        },
        deps,
      );
      te = await evaluateTask(task, result, (Date.now() - t0) / 1000, (n) => join(dir, "work", `attempt-${n}`, task.base), verifyFn);
      // T-93: keep every attempt's copy (as a patch) in the artifact, for the $0 gate replay.
      const kept = saveCopies(dir, task);
      if (kept.skipped.length) console.log(`[worker-eval] ${task.id}: copies not stored: ${kept.skipped.join("; ")}`);
    } catch (e) {
      // The harness threw part way: its spend so far is unknown, so charge the
      // task's cap (the most it may spend) to the sweep cap and the spend log.
      te = { id: task.id, base: task.base, kind: task.kind, accepted: false, pass: false, solved: false, costUsd: taskUsd, costEstimated: true, turns: 0, seconds: (Date.now() - t0) / 1000, attempts: [], failedGate: "error", error: (e as Error).message };
    }
    spent += te.costUsd;
    evals.push(te);
    writeFileSync(join(dir, "eval.json"), JSON.stringify(te, null, 2) + "\n");
    console.log(`[worker-eval] ${task.id}: pass=${te.pass} solved=${te.solved} gate=${te.failedGate ?? "accepted"} $${te.costUsd.toFixed(2)} (sweep $${spent.toFixed(2)})`);
  }
  const m = sweepMetrics(evals);
  finishSweep(out, runId, evals, m, o);
  return 0;
}

export function finishSweep(out: string, runId: string, evals: TaskEval[], m: SweepMetrics, o: Pick<SweepOptions, "model" | "effort" | "label" | "docs">): void {
  const info = { date: new Date().toISOString().slice(0, 10), run: runId, label: o.label ?? "sweep", model: o.model ?? "default (Sonnet 5.5)", effort: o.effort ?? "default", commit: gitCommit() };
  writeFileSync(join(out, "results.json"), JSON.stringify({ info, metrics: m, tasks: evals }, null, 2) + "\n");
  writeFileSync(join(out, "summary.md"), summaryMarkdown(m, evals, `Worker eval ${runId}`));
  console.log(readFileSync(join(out, "summary.md"), "utf8"));
  if (o.docs === false) return;
  appendResults(resultsRow(m, info));
  appendSpend({ date: info.date, suite: "worker-eval", task: "T-54 sweep", usd: m.costUsd, result: `${info.label}: pass@1 ${Math.round(m.pass1 * 100)}% of ${m.tasks}` });
}
