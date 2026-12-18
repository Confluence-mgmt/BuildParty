// The Loop: lead plans, each worker attempt edits its own copy, health checks
// run in the sandbox, the code-blind judge scores screenshots, and only a
// passing copy is merged back. At most maxAttempts workers per task.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Budget, overCaps } from "./budget.ts";
import { readGameSoul, REPO_ROOT, tail } from "./checks.ts";
import { log as logLine } from "./sandbox.ts";
import { allChanged, assertInside, changedFiles, changedSymlinks, createWorkerCopy, diffText, mergeBack, snapshot, treeHash, type Changes, type Snapshot } from "./workspace.ts";
import { engineFor } from "../../engines/registry.ts";
import type { EngineAdapter } from "../../engines/types.ts";
import type {
  AttemptRecord, BudgetCaps, CheckRunner, GateName, GateReport, GateRunner, HarnessResult, JudgeAgent, LeadAgent, Plan, Verdict, WorkerAgent,
} from "./types.ts";

export interface HarnessOptions {
  gameDir: string;
  task: string;
  /**
   * T-08c: the plan task's id. The gates then replay the worker's input demo
   * (.buildparty/demos/<taskId>.json) and require one for mechanic tasks; the
   * worker is told the file name.
   */
  taskId?: string;
  /** Does the task add or change a mechanic (so it needs an input demo)? Unset: the gates' word check decides. */
  mechanic?: boolean;
  acceptance?: string[];
  maxAttempts?: number;
  caps?: Partial<BudgetCaps>;
  /** Where results, diffs, logs and screenshots go. Default build/harness/<runId>. */
  artifactsDir?: string;
  /** Where worker copies are made. Default: a temp folder. */
  workRoot?: string;
  /** Merge a passing copy back into gameDir. Default true. */
  merge?: boolean;
  keepCopies?: boolean;
  /**
   * T-20 hot reload: runs once right after a passing copy merged into
   * gameDir; server/livereload's LiveReload.apply puts the change into the
   * party's running world. `ok: false` (the world rolled itself back) marks
   * the run "failed" with that error so the task goes back to the queue, and
   * the merge is undone in gameDir (T-20b: the folder matches the live world
   * again, so a later change never resends the broken file). A hook that
   * throws (no world for the party) is logged and ignored: the merge stands
   * and goes live with the next world start.
   */
  onMerged?: (info: { gameDir: string; task: string; changedFiles: string[] }) => Promise<{ ok: boolean; error?: string } | void>;
  /**
   * T-23 merge queue (server/mergequeue): many lanes share one live game.
   * Each attempt starts from `copyBase` (a consistent copy of the live game
   * and its version), and a change the gates accepted is handed to `enqueue`
   * instead of being merged here: the queue rebases, re-gates, merges and
   * hot-reloads it. `retry` (its base moved and it no longer applies) sends
   * the worker round again on the new base, with `feedback`. Needs gates.
   * `onMerged` is not called: the queue puts the change live itself.
   */
  submit?: HarnessSubmit;
}

/** What the harness hands the merge queue for one accepted change. */
export interface Submission {
  task: string;
  taskId?: string;
  acceptance: string[];
  /** The live version the attempt started from (copyBase's answer). */
  baseVersion: string;
  changes: Changes;
  /** New bytes of every added or modified file (exactly what was gated). */
  contents: Map<string, Buffer>;
  /** The same files at the base (null: did not exist). Deleted files included. */
  baseContents: Map<string, Buffer | null>;
  /** workspace.treeHash of the copy the gates ran on. */
  tree: string;
  report: GateReport;
}

export interface HarnessSubmit {
  copyBase(dest: string): Promise<string>;
  enqueue(s: Submission): Promise<{ ok: boolean; merged: boolean; error?: string; retry?: boolean; feedback?: string }>;
}

export interface HarnessDeps {
  lead: LeadAgent;
  worker: WorkerAgent;
  judge: JudgeAgent;
  checks: CheckRunner;
  /**
   * The T-07 gate pipeline (server/gates): build check, playtest, reviewer.
   * When set it replaces `checks` and `judge`, and only an accepted change merges.
   */
  gates?: GateRunner;
  /** T-34: the game's engine (default: the one its plan.json or GameSoul names, Godot for older games). */
  engine?: EngineAdapter;
}

export const MAX_ATTEMPTS = 3;

export async function runHarness(opts: HarnessOptions, deps: HarnessDeps): Promise<HarnessResult> {
  const gameDir = resolve(opts.gameDir);
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const artifactsDir = resolve(opts.artifactsDir ?? join(REPO_ROOT, "build/harness", runId));
  const workRoot = resolve(opts.workRoot ?? join(tmpdir(), "bp-harness", runId));
  const maxAttempts = Math.min(opts.maxAttempts ?? MAX_ATTEMPTS, MAX_ATTEMPTS);
  const logPath = join(artifactsDir, "harness.log");
  mkdirSync(artifactsDir, { recursive: true });
  const log = (l: string) => logLine(logPath, l);
  const budget = new Budget(opts.caps);
  const attempts: AttemptRecord[] = [];
  let plan: Plan | undefined;
  let verdict: Verdict | undefined;
  let merged = false;
  /** gameDir's bytes of every merged file before the merge (null: new): undone when the hot reload fails. */
  let preMerge: Map<string, Buffer | null> | undefined;
  /** The same files right after the merge (null: deleted): only files that still hold these go back. */
  let postMerge: Map<string, Buffer | null> | undefined;
  let status: HarnessResult["status"] = "failed";
  let error: string | undefined;
  let lastDiff: string | undefined;
  let lastShot: string | undefined;
  let failedGate: GateName | undefined;
  let lastRejected: GateReport | undefined;

  const finish = (): HarnessResult => {
    const result: HarnessResult = {
      status,
      task: opts.task,
      game: gameDir,
      plan,
      attempts,
      verdict,
      merged,
      cost: { usd: budget.spentUsd, turns: budget.turns, caps: budget.caps, byRole: budget.byRole },
      artifacts: { dir: artifactsDir, log: logPath, diff: lastDiff, screenshot: lastShot },
      failedGate: status === "passed" ? undefined : failedGate,
      failureReport: status === "passed" ? undefined : failureReport(status, attempts, error),
      error,
    };
    writeFileSync(join(artifactsDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
    if (!opts.keepCopies) rmSync(workRoot, { recursive: true, force: true });
    return result;
  };

  try {
    const engine = deps.engine ?? engineFor(gameDir);
    if (!engine.isGameDir(gameDir)) throw new Error(engine.notGameReason(gameDir));
    if (opts.submit && !deps.gates) throw new Error("the merge queue (submit) needs the gate pipeline (deps.gates)");
    log(`[harness] run ${runId} game=${gameDir} task=${JSON.stringify(opts.task)}`);

    const lead = await deps.lead.plan({ task: opts.task, gameDir, acceptance: opts.acceptance });
    budget.add("lead", lead.usage);
    plan = lead.plan;
    // One entry per distinct criterion, so the judge's verdict can be matched 1:1.
    const seen = new Set<string>();
    plan.acceptance = plan.acceptance.filter((a) => !seen.has(normCriterion(a)) && seen.add(normCriterion(a)) && a.trim() !== "");
    // The gates' reviewer sees screenshots, the input demo and error lines,
    // never the run log or test results, so a criterion the lead added about
    // those can only fail. The caller's own criteria always stay.
    if (deps.gates) {
      const given = new Set((opts.acceptance ?? []).map(normCriterion));
      const dropped = plan.acceptance.filter((a) => !given.has(normCriterion(a)) && unseeableCriterion(a));
      if (dropped.length) {
        plan.acceptance = plan.acceptance.filter((a) => !dropped.includes(a));
        log(`[harness] dropped ${dropped.length} criteria the reviewer cannot see: ${dropped.join(" / ")}`);
        if (plan.acceptance.length === 0) throw new Error(`every lead criterion needed the run log or tests (dropped: ${dropped.join(" / ")})`);
      }
    }
    log(`[lead] ${plan.summary} | acceptance: ${plan.acceptance.join(" / ")}`);
    if (plan.acceptance.length === 0) throw new Error("lead returned no acceptance criteria");

    let feedback: string | undefined;
    for (let n = 1; n <= maxAttempts; n++) {
      if (budget.exhausted()) {
        status = "budget_exceeded";
        log(`[harness] task budget used up before attempt ${n}`);
        break;
      }
      const caps = budget.workerCaps();
      // With the merge queue, the live game moves while workers work: each
      // attempt starts from a frozen copy of it (baseDir), and diffs and gates
      // compare against that copy, never against the moving live folder.
      let baseDir = gameDir;
      let baseVersion = "";
      if (opts.submit) {
        baseDir = join(workRoot, `attempt-${n}`, "base", basename(gameDir));
        baseVersion = await opts.submit.copyBase(baseDir);
      }
      const copyDir = createWorkerCopy(baseDir, join(workRoot, `attempt-${n}`, basename(gameDir)));
      const attemptDir = join(artifactsDir, `attempt-${n}`);
      mkdirSync(attemptDir, { recursive: true });
      log(`[harness] attempt ${n}/${maxAttempts} copy=${copyDir} caps=${JSON.stringify(caps)}`);

      const out = await deps.worker.run({ task: workerTask(opts), plan, copyDir, attempt: n, feedback, caps, log });
      budget.add("worker", out.usage);
      const over = overCaps(out.usage, caps);
      const stop = over ?? out.stop;
      const rec: AttemptRecord = {
        attempt: n,
        worker: { stop, summary: out.summary, usage: out.usage, caps },
        changedFiles: [],
        outcome: "worker_stopped",
      };
      attempts.push(rec);

      const changes = changedFiles(baseDir, copyDir);
      rec.changedFiles = allChanged(changes);
      const links = changedSymlinks(copyDir, changes);
      let snap: Snapshot | undefined;
      let tree = "";
      if (rec.changedFiles.length && !links.length) {
        // Freeze the worker's changes before any check runs code in the copy.
        snap = snapshot(copyDir, changes);
        if (opts.submit) tree = treeHash(copyDir);
        const diff = diffText(baseDir, copyDir, changes);
        rec.diffPath = lastDiff = join(attemptDir, "changes.diff");
        writeFileSync(rec.diffPath, diff);
      }

      if (stop !== "done") {
        rec.outcome = over || budget.exhausted() ? "budget_exceeded" : "worker_stopped";
        rec.feedback = feedback = `The worker stopped early (${stop}) before finishing. Make the change in fewer steps.`;
        log(`[harness] attempt ${n}: worker stopped (${stop}); copy discarded`);
        if (budget.exhausted()) {
          status = "budget_exceeded";
          break;
        }
        continue;
      }
      if (!rec.changedFiles.length) {
        rec.outcome = "no_changes";
        rec.feedback = feedback = "The previous attempt changed no files.";
        log(`[harness] attempt ${n}: no changes`);
        continue;
      }

      if (links.length || !snap) {
        rec.outcome = "checks_failed";
        rec.feedback = feedback = `Symlinks are not allowed in a game (${links.join(", ")}). Use real files.`;
        log(`[harness] attempt ${n}: symlinks rejected: ${links.join(", ")}`);
        continue;
      }

      if (deps.gates) {
        // Gate order: build check, playtest, reviewer; merge only when all pass.
        const g = await deps.gates.run({ task: opts.task, taskId: opts.taskId, mechanic: opts.mechanic, acceptance: plan.acceptance, gameDir: baseDir, copyDir, outDir: join(attemptDir, "gates") });
        budget.add("reviewer", g.usage);
        rec.gates = g.gates;
        if (g.verdict) rec.verdict = verdict = g.verdict;
        if (g.screenshot) lastShot = g.screenshot;
        log(`[gates] attempt ${n}: ${g.gates.map((x) => `${x.skipped ? "SKIP" : x.ok ? "PASS" : "FAIL"} ${x.gate}`).join(", ")}`);
        if (g.accepted && (!g.verdict || verdictPasses(g.verdict, plan.acceptance)) && opts.submit) {
          // T-23: the merge queue takes it from here (rebase, re-gate, merge, hot reload).
          const q = await opts.submit.enqueue({
            task: opts.task, taskId: opts.taskId, acceptance: plan.acceptance, baseVersion, changes,
            contents: snap.contents, baseContents: baseContentsOf(baseDir, changes), tree, report: g,
          });
          log(`[queue] attempt ${n}: ${q.merged ? "merged and live" : q.retry ? "base moved, redo on the new base" : `not merged: ${q.error ?? ""}`}`);
          if (q.retry && !q.merged) {
            rec.outcome = "queue_rework";
            rec.feedback = feedback = q.feedback ?? q.error ?? "The live game changed under this change; redo it on the new base.";
            if (n === maxAttempts) error = q.error;
            continue;
          }
          merged = q.merged;
          rec.outcome = q.ok ? "passed" : "queue_rejected";
          status = q.ok ? "passed" : "failed";
          if (!q.ok) error = q.error ?? "the merge queue did not merge the change";
          break;
        }
        if (g.accepted && (!g.verdict || verdictPasses(g.verdict, plan.acceptance))) {
          rec.outcome = "passed";
          if (opts.merge !== false) {
            preMerge = baseContentsOf(gameDir, changes);
            postMerge = mergedContents(snap);
            mergeBack(snap, gameDir);
            merged = true;
            log(`[harness] merge gate: merged ${rec.changedFiles.length} file(s) into ${gameDir}`);
          }
          if (lastRejected) {
            try {
              deps.gates.recordFix?.(lastRejected, out.summary, basename(gameDir));
            } catch (e) {
              log(`[harness] could not record the fix in the debug log: ${(e as Error).message}`);
            }
          }
          status = "passed";
          break;
        }
        lastRejected = g;
        rec.failedGate = failedGate = g.accepted ? "reviewer" : (g.failedGate ?? "build");
        rec.outcome = rec.failedGate === "build" ? "checks_failed" : rec.failedGate === "playtest" ? "playtest_failed" : "judge_failed";
        rec.feedback = feedback =
          g.feedback ?? `Rejected at the ${rec.failedGate} gate: ${g.reason ?? "the reviewer's verdict skipped or failed a criterion"}`;
        log(`[gates] attempt ${n}: rejected at ${rec.failedGate}: ${g.reason ?? ""}`);
        continue;
      }

      const checks = await deps.checks.run(copyDir, join(attemptDir, "checks"));
      rec.checks = { ok: checks.ok, steps: checks.steps, logPath: checks.logPath };
      if (checks.screenshot) lastShot = checks.screenshot;
      log(`[checks] attempt ${n}: ${checks.steps.map((s) => `${s.ok ? "PASS" : "FAIL"} ${s.name}`).join(", ") || "no steps"}`);
      if (!checks.ok) {
        rec.outcome = "checks_failed";
        const failed = checks.steps.filter((s) => !s.ok).map((s) => s.name).join(", ") || "unknown";
        rec.feedback = feedback = `Health checks failed (${failed}). Log tail:\n${tail(checks.logTail, 3000)}`;
        continue;
      }
      if (!checks.screenshot) {
        rec.outcome = "checks_failed";
        rec.feedback = feedback = "Checks passed but produced no screenshot.";
        continue;
      }

      // Code-blind: the judge gets criteria, screenshots and the run log. Never the diff.
      const j = await deps.judge.judge({
        task: opts.task,
        acceptance: plan.acceptance,
        gameSoul: readGameSoul(gameDir),
        screenshots: [checks.screenshot],
        runLog: checks.logTail,
      });
      budget.add("judge", j.usage);
      rec.verdict = verdict = j.verdict;
      log(`[judge] attempt ${n}: pass=${j.verdict.pass} score=${j.verdict.score} ${j.verdict.reasons.join(" ")}`);
      if (verdictPasses(j.verdict, plan.acceptance)) {
        rec.outcome = "passed";
        if (opts.merge !== false) {
          preMerge = baseContentsOf(gameDir, changes);
          postMerge = mergedContents(snap);
          mergeBack(snap, gameDir);
          merged = true;
          log(`[harness] merged ${rec.changedFiles.length} file(s) into ${gameDir}`);
        }
        status = "passed";
        break;
      }
      rec.outcome = "judge_failed";
      rec.feedback = feedback = `The judge rejected the result (score ${j.verdict.score}/10):\n- ${[
        ...j.verdict.criteria.filter((c) => !c.pass).map((c) => `${c.criterion}: ${c.reason}`),
        ...j.verdict.reasons,
      ].join("\n- ")}`;
    }
    if (merged && status === "passed" && opts.onMerged && !opts.submit) {
      const files = attempts[attempts.length - 1]?.changedFiles ?? [];
      let r: { ok: boolean; error?: string } | void;
      try {
        r = await opts.onMerged({ gameDir, task: opts.task, changedFiles: files });
      } catch (e) {
        // No world to put it in (an untracked party, a stopped world): the
        // merge stands and the change goes live with the next world start.
        r = undefined;
        log(`[harness] hot reload skipped (${(e as Error).message}): the change applies on the next world start`);
      }
      if (r && !r.ok) {
        status = "failed";
        error = `hot reload into the live world failed: ${r.error ?? "unknown error"}`;
        log(`[harness] ${error}`);
        // The world went back to its live version: so does the game folder,
        // or every later change would carry the broken file into its reload.
        if (preMerge) {
          try {
            const kept = restoreFiles(gameDir, preMerge, postMerge);
            merged = false;
            log(`[harness] merge undone: ${preMerge.size - kept.length} file(s) back to the live version${kept.length ? `; kept ${kept.join(", ")} (changed again since the merge)` : ""}`);
          } catch (e) {
            log(`[harness] could not undo the merge: ${(e as Error).message}`);
          }
        }
      } else if (r) {
        log(`[harness] hot reload: done`);
      }
    }
  } catch (e) {
    status = "error";
    error = e instanceof Error ? e.message : String(e);
    log(`[harness] error: ${error}`);
  }
  return finish();
}

/**
 * Puts files back as they were (null: the file did not exist, so it goes),
 * but only files that still hold what the merge wrote (`after`): a file
 * another change wrote since is left alone. Returns the files left alone.
 */
function restoreFiles(dir: string, before: Map<string, Buffer | null>, after?: Map<string, Buffer | null>): string[] {
  const kept: string[] = [];
  for (const [f, data] of before) {
    const dest = join(dir, f);
    assertInside(dir, dest);
    if (after?.has(f)) {
      const now = existsSync(dest) ? readFileSync(dest) : null;
      const want = after.get(f) ?? null;
      if (now === null || want === null ? now !== want : !now.equals(want)) {
        kept.push(f);
        continue;
      }
    }
    if (data === null) rmSync(dest, { force: true });
    else {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, data);
    }
  }
  return kept;
}

/** What a merge writes: new bytes of added and modified files, null for deleted ones. */
function mergedContents(snap: Snapshot): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>(snap.contents);
  for (const f of snap.changes.deleted) out.set(f, null);
  return out;
}

/** The base bytes of every file a change touches (null: the file is new). */
function baseContentsOf(baseDir: string, changes: Changes): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>();
  for (const f of allChanged(changes)) {
    const p = join(baseDir, f);
    out.set(f, existsSync(p) ? readFileSync(p) : null);
  }
  return out;
}

/**
 * A criterion only the run log or a test run could prove: a printed or
 * logged line, a GUT or unit test result, or the code itself. The gates'
 * reviewer never sees those (T-08b batch 7: most rejections were these).
 */
export function unseeableCriterion(a: string): boolean {
  if (/\bGUT\b/.test(a)) return true; // the test framework, never "gut the fish"
  // The reviewer does see error lines, so a pure "no errors" criterion stays.
  if (/\bno\b[^.]*\berrors?\b/i.test(a) && !/["'“‘]|\btests?\b|\bline\b|\bprint/i.test(a)) return false;
  // About the log, tests or code: dropped whatever else the sentence says.
  const strong = [
    /\b(run log|in the logs?|the logs? (show|shows|say|says|contain|contains|has|have)|log (shows|says|contains|has)|test suite|unit tests?|test_\w+|running the tests|in the code|script contains|debugger)\b/i,
    /\bthe (code|script|function) (sets|defines|has|calls|uses)\b|\b\w+\.gd\b/i,
    /\bsignal is emitted\b|\bemits? ["'“\w]+ signal\b/i,
  ];
  if (strong.some((r) => r.test(a))) return true;
  // Tests passing, unless it is a sign or banner the game shows.
  if (/\btests? (pass|passes|passing|passed|are green)\b|\bthe test for [\w ]+ (pass|passes|passed)\b/i.test(a) && !/\bon screen\b|\bbanner\b|\bsign\b/i.test(a)) return true;
  // Printed or logged text: dropped unless the sentence says it is on screen.
  const weak = [
    /(^|\bthe |\bgodot |\bin the )(console|stdout|stderr|output)\b( (shows|says|contains|prints|logs?))?/i,
    /\blogs?\s*["'“]|\bprint(s|ed)?\s*["'“(]|\bprint(s|ed)? (a |the )?(line|message)|\bis printed\b/i,
  ];
  return weak.some((r) => r.test(a)) && !/\bon screen\b|\bbanner\b|\b(text|label) (says|reads|shows)\b/i.test(a);
}

/**
 * A pass needs the judge's overall pass AND one passing entry per acceptance
 * criterion: a verdict that says pass while marking a criterion failed, or
 * skips one, does not count.
 */
export function verdictPasses(v: Verdict, acceptance: string[]): boolean {
  if (!v.pass || !v.criteria.every((c) => c.pass)) return false;
  const want = new Set(acceptance.map(normCriterion));
  const named = new Set(v.criteria.map((c) => normCriterion(c.criterion)));
  return want.size > 0 && want.size === named.size && [...want].every((a) => named.has(a));
}

export function normCriterion(t: string): string {
  return t.trim().replace(/\s+/g, " ").toLowerCase();
}

function failureReport(status: string, attempts: AttemptRecord[], error?: string): string {
  const lines = [`Status: ${status} after ${attempts.length} attempt(s).`];
  if (error) lines.push(`Error: ${error}`);
  for (const a of attempts) {
    const gate = a.failedGate ? ` at the ${a.failedGate} gate` : "";
    lines.push(`Attempt ${a.attempt}: ${a.outcome}${gate}${a.changedFiles.length ? ` (${a.changedFiles.join(", ")})` : ""}.`);
    if (a.feedback) lines.push(`  ${a.feedback.split("\n")[0]}`);
  }
  return lines.join("\n");
}

/** The task as the worker reads it: with a task id, where its input demo goes (T-08c). */
export function workerTask(opts: Pick<HarnessOptions, "task" | "taskId" | "mechanic">): string {
  if (!opts.taskId || opts.mechanic === false) return opts.task;
  if (opts.mechanic === true) {
    return (
      `${opts.task}\n\nTask id: ${opts.taskId}. This task adds or changes a mechanic: also write the input demo ` +
      `.buildparty/demos/${opts.taskId}.json that proves it works (format in your instructions); the playtester replays it ` +
      "and the reviewer judges the mechanic from the demo's screenshots and checks."
    );
  }
  return (
    `${opts.task}\n\nTask id: ${opts.taskId}. If this task adds or changes a mechanic, also write the input demo ` +
    `.buildparty/demos/${opts.taskId}.json that proves it works (format in your instructions); the playtester replays it.`
  );
}
