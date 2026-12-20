// The Loop: lead plans, each worker attempt edits its own copy, health checks
// run in the sandbox, the code-blind judge scores screenshots, and only a
// passing copy is merged back. At most maxAttempts workers per task.
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { appendMemory, ATTEMPTS_DIR, formatMemory, MAX_RECORDS, memoryFile, outcomeLabel, readMemory, type AttemptMemory, type TaskMemory } from "./attempts.ts";
import { Budget, overCaps } from "./budget.ts";
import { readGameSoul, REPO_ROOT, tail } from "./checks.ts";
import { formatCard, kitCardFor } from "./kitcards.ts";
import { upfrontKnownFixes } from "./prefeed.ts";
import { log as logLine } from "./sandbox.ts";
import { SelfCheck, taskNeedsDemo } from "./selfcheck.ts";
import { allChanged, assertInside, changedFiles, changedSymlinks, createWorkerCopy, diffText, mergeBack, snapshot, treeHash, type Changes, type Snapshot } from "./workspace.ts";
import { engineFor } from "../../engines/registry.ts";
import type { EngineAdapter } from "../../engines/types.ts";
import type {
  AttemptRecord, BudgetCaps, CheckRunner, GateName, GateReport, GateRunner, HarnessResult, JudgeAgent, LeadAgent, Plan, Usage, Verdict, WorkerAgent,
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
  /**
   * T-95: the plan's checkable contract (server/gates/src/contract.ts), given
   * by the caller. Unset: `deps.contracts` may write one at plan time. The
   * worker never sees it; the gates replay it on every attempt.
   */
  contract?: unknown;
  /** T-96: write no contract for this task (the party's level-building Core loop task: its layout is the worker's to choose). */
  noContract?: boolean;
  /** The request the contract writer sees (default `task`): the player's words, without the worker's instructions. */
  contractTask?: string;
  /**
   * T-54b failure memory folder (.buildparty/attempts/<task>.json records).
   * Default: <gameDir>/.buildparty/attempts, except with `submit` (a live
   * party game: the party wiring, T-47, passes a folder of its own so the
   * live folder only changes through the merge queue). null: no memory.
   */
  attemptsDir?: string | null;
  /** T-54b: docs/debug-log.md to feed entries from before attempt 1. Default the repo's. */
  debugLog?: string;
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
  /**
   * T-95: writes the plan's contract at plan time, after the lead's plan and
   * before any worker, from the request and the plan's acceptance lines,
   * measuring the unchanged game (`baseDir`, a scratch copy). Off unless the
   * caller sets it (the party's BP_CONTRACTS flag). No contract (an error or
   * none written) means today's gates.
   */
  contracts?: (input: { baseDir: string; task: string; acceptance: string[]; kitCard?: string; scratch: string; log: (l: string) => void }) => Promise<{ contract?: unknown; usage: Usage; error?: string }>;
}

/**
 * T-54b (research R6, repair not restart): at most 5 rounds per task, and at
 * most 3 of them start from the base. A round that failed at the demo,
 * playtest, reviewer or the worker's own checks is repaired: the next round
 * continues from its copy with structured feedback.
 */
export const MAX_ATTEMPTS = 5;
export const MAX_RESTARTS = 3;
/** Frames from a failed round handed to the repair round. */
export const MAX_FEEDBACK_FRAMES = 4;
const REPAIRABLE = new Set<AttemptRecord["outcome"]>(["playtest_failed", "judge_failed", "self_check_failed"]);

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

    // T-54b: the kit's cheat-sheet card goes to the lead and every worker.
    const card = kitCardFor(gameDir);
    const kitCard = formatCard(card) || undefined;
    if (card) log(`[harness] kit card ${card.id}`);
    const lead = await deps.lead.plan({ task: opts.task, gameDir, acceptance: opts.acceptance, ...(kitCard ? { kitCard } : {}) });
    budget.add("lead", lead.usage);
    plan = lead.plan;
    // One entry per distinct criterion, so the judge's verdict can be matched 1:1.
    const seen = new Set<string>();
    plan.acceptance = plan.acceptance.filter((a) => !seen.has(normCriterion(a)) && seen.add(normCriterion(a)) && a.trim() !== "");
    // The gates' reviewer sees screenshots, the input demo and error lines,
    // never the run log or test results, so a criterion the lead added about
    // those can only fail. The caller's own criteria always stay. T-38: an
    // engine with no playtester (Roblox) has the non-visual reviewer, which
    // reads the tests by name, so nothing is dropped there.
    if (deps.gates && engine.playtester) {
      const given = new Set((opts.acceptance ?? []).map(normCriterion));
      const dropped = plan.acceptance.filter((a) => !given.has(normCriterion(a)) && unseeableCriterion(a));
      if (dropped.length) {
        plan.acceptance = plan.acceptance.filter((a) => !dropped.includes(a));
        log(`[harness] dropped ${dropped.length} criteria the reviewer cannot see: ${dropped.join(" / ")}`);
        if (plan.acceptance.length === 0) throw new Error(`every lead criterion needed the run log or tests (dropped: ${dropped.join(" / ")})`);
      }
    }
    log(`[lead] ${plan.summary} | acceptance: ${plan.acceptance.join(" / ")}${plan.role ? ` | role: ${plan.role}` : ""}`);
    if (plan.acceptance.length === 0) throw new Error("lead returned no acceptance criteria");

    // T-95: the plan's contract, written now (before any worker) unless the caller gave one.
    let contract: unknown = opts.contract;
    if (contract === undefined && !opts.noContract && deps.contracts && deps.gates) {
      const scratch = join(workRoot, "contract");
      try {
        mkdirSync(scratch, { recursive: true });
        // As attempt bases: with the merge queue, copyBase fills the folder (it returns the live version, not a path).
        let baseDir = join(scratch, "base", basename(gameDir));
        if (opts.submit) {
          mkdirSync(join(scratch, "base"), { recursive: true });
          await opts.submit.copyBase(baseDir);
        } else baseDir = createWorkerCopy(gameDir, join(scratch, "base"));
        const w = await deps.contracts({ baseDir, task: opts.contractTask ?? opts.task, acceptance: plan.acceptance, ...(kitCard ? { kitCard } : {}), scratch, log });
        budget.add("lead", w.usage);
        if (w.contract !== undefined) {
          contract = w.contract;
          writeFileSync(join(artifactsDir, "contract.json"), JSON.stringify(w.contract, null, 2) + "\n");
          log(`[contract] written ($${w.usage.costUsd.toFixed(3)}): ${JSON.stringify((w.contract as { promise?: string }).promise ?? "")}`);
        } else log(`[contract] none (${w.error ?? "no contract"}): today's gates`);
      } catch (e) {
        log(`[contract] none (${(e as Error).message.slice(0, 200)}): today's gates`);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }

    // T-54b failure memory (RS-4): what earlier attempts and sprints tried.
    const memDir = opts.attemptsDir === null ? undefined : (opts.attemptsDir ?? (opts.submit ? undefined : join(gameDir, ATTEMPTS_DIR)));
    const memFile = memDir ? memoryFile(memDir, opts.task, opts.taskId) : undefined;
    let memory: TaskMemory = memFile ? readMemory(memFile, opts.task, opts.taskId) : { task: opts.task, attempts: [] };
    // T-54b debug protocol up front (R7): matching debug-log entries before attempt 1.
    const known = upfrontKnownFixes([opts.task, plan.summary, ...plan.steps, ...plan.acceptance, card?.text ?? ""].join("\n"), opts.debugLog);
    if (known.ids.length) log(`[harness] debug log fed up front: ${known.ids.join(", ")}`);
    const needsDemo = taskNeedsDemo(opts.task, opts.taskId, opts.mechanic);

    let feedback: string | undefined;
    /** The round to repair (its copy, base and frames), set when a round failed in a repairable way. */
    let repair: { n: number; snap: Snapshot; baseDir: string; baseVersion: string; frames: string[]; gated: boolean } | undefined;
    let restarts = 0;
    /** Per round: did the playtest gate fail on the demo (for the memory label)? */
    const demoFailed = new Set<number>();
    const remember = (rec: AttemptRecord) => {
      rec.label = outcomeLabel(rec, demoFailed.has(rec.attempt));
      const entry: AttemptMemory = {
          id: `${runId}#${rec.attempt}`,
          at: new Date().toISOString(),
          hypothesis: rec.worker.summary.slice(0, 600),
          outcome: rec.label,
          reason: (rec.feedback ?? (rec.outcome === "passed" ? "all gates passed" : rec.outcome))
            .split("\n")
            .filter((l) => l.trim() && !l.startsWith("Repair round:"))
            .slice(0, 2)
            .join(" ")
            .slice(0, 600),
          ...(rec.repairOf ? { from: `${runId}#${rec.repairOf}` } : {}),
      };
      // In this run the memory always grows (the next round reads it); on disk only with a memory folder.
      memory = { ...memory, attempts: [...memory.attempts, entry].slice(-MAX_RECORDS) };
      if (!memFile) return;
      try {
        appendMemory(memFile, { ...memory, attempts: memory.attempts.slice(0, -1) }, entry);
      } catch (e) {
        log(`[harness] could not write the failure memory: ${(e as Error).message}`);
      }
    };
    for (let n = 1; n <= maxAttempts; n++) {
      const prev = attempts.at(-1);
      if (prev) remember(prev);
      if (budget.exhausted()) {
        status = "budget_exceeded";
        log(`[harness] task budget used up before attempt ${n}`);
        break;
      }
      if (!repair && restarts >= MAX_RESTARTS) {
        log(`[harness] ${MAX_RESTARTS} starts from the base used up; no repairable round left`);
        break;
      }
      const caps = budget.workerCaps();
      // With the merge queue, the live game moves while workers work: each
      // attempt starts from a frozen copy of it (baseDir), and diffs and gates
      // compare against that copy, never against the moving live folder.
      // A repair round keeps its round's base (the diff is against the same game).
      let baseDir = gameDir;
      let baseVersion = "";
      if (repair) {
        baseDir = repair.baseDir;
        baseVersion = repair.baseVersion;
      } else {
        restarts++;
        if (opts.submit) {
          baseDir = join(workRoot, `attempt-${n}`, "base", basename(gameDir));
          baseVersion = await opts.submit.copyBase(baseDir);
        }
      }
      // A repair round is the base plus the failed round's frozen change (the
      // snapshot taken before any check ran code in that copy), never the
      // copy as the gates left it.
      const copyDir = createWorkerCopy(baseDir, join(workRoot, `attempt-${n}`, basename(gameDir)));
      if (repair) mergeBack(repair.snap, copyDir);
      const startTree = repair?.gated ? treeHash(copyDir) : undefined;
      const attemptDir = join(artifactsDir, `attempt-${n}`);
      mkdirSync(attemptDir, { recursive: true });
      const repairOf = repair?.n;
      log(`[harness] attempt ${n}/${maxAttempts} ${repairOf ? `repairs attempt ${repairOf}` : "from the base"} copy=${copyDir} caps=${JSON.stringify(caps)}`);
      // Frames of the failing run, where the worker may read them (never inside its copy: they would be diffed).
      const framesDir = join(workRoot, `attempt-${n}`, "feedback-frames");
      const frames = (repair?.frames ?? []).slice(0, MAX_FEEDBACK_FRAMES).flatMap((f, i) => {
        try {
          mkdirSync(framesDir, { recursive: true });
          const dst = join(framesDir, `frame-${i + 1}.png`);
          copyFileSync(f, dst);
          return [dst];
        } catch {
          return [];
        }
      });
      const selfCheck = deps.worker.selfChecks
        ? new SelfCheck({ engine, copyDir, baseDir, outDir: join(workRoot, `attempt-${n}`, "tools"), taskId: opts.taskId, needsDemo, log })
        : undefined;

      const out = await deps.worker.run({
        task: workerTask(opts), plan, copyDir, attempt: n, feedback, caps, log,
        ...(kitCard ? { kitCard } : {}),
        ...(known.text ? { knownFixes: known.text } : {}),
        ...(memory.attempts.length ? { history: formatMemory(memory) } : {}),
        ...(repairOf ? { repairOf } : {}),
        ...(frames.length ? { frames, readRoots: [framesDir] } : {}),
        ...(selfCheck ? { selfCheck } : {}),
      });
      budget.add("worker", out.usage);
      const over = overCaps(out.usage, caps);
      const stop = over ?? out.stop;
      const rec: AttemptRecord = {
        attempt: n,
        worker: { stop, summary: out.summary, usage: out.usage, caps },
        changedFiles: [],
        outcome: "worker_stopped",
        ...(repairOf ? { repairOf } : {}),
      };
      attempts.push(rec);
      // Until a round fails in a repairable way, the next one starts from the base.
      repair = undefined;
      /** gated: the gates (or the judge) already rejected this round's files. */
      const repairable = (shots: string[] = [], gated = false) => {
        if (snap) repair = { n, snap, baseDir, baseVersion, frames: shots.filter((p) => existsSync(p)), gated };
      };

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
        if (stop === "max_turns" && !over && selfCheck && snap && !budget.exhausted()) {
          // T-54b: with the finish rule a worker may run out of turns while
          // fixing what its own checks found: keep its change for a repair round.
          rec.feedback = feedback = `${repairHeader()}You ran out of turns before your own checks passed. ${selfCheck.finishBlock() ?? "Finish now if they pass."}`;
          log(`[harness] attempt ${n}: worker ran out of turns; its change goes to a repair round`);
          repairable();
          continue;
        }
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
      if (startTree && treeHash(copyDir) === startTree) {
        // A repair round that changed nothing would only re-run the gates on what they just rejected.
        rec.outcome = "no_changes";
        rec.feedback = feedback = "The repair round changed nothing; the gates already rejected these files.";
        log(`[harness] attempt ${n}: repair round changed nothing; gates not run again`);
        continue;
      }

      if (links.length || !snap) {
        rec.outcome = "checks_failed";
        rec.feedback = feedback = `Symlinks are not allowed in a game (${links.join(", ")}). Use real files.`;
        log(`[harness] attempt ${n}: symlinks rejected: ${links.join(", ")}`);
        continue;
      }

      if (selfCheck) {
        // T-54b: the finish rule, enforced by the harness (not the model): a
        // clean check() and a passing run_demo() on the files as they are now.
        rec.selfCheck = selfCheck.evidence();
        const blocked = rec.selfCheck.blocked;
        if (blocked) {
          rec.outcome = "self_check_failed";
          rec.feedback = feedback = `${repairHeader()}You finished without your own checks passing on your latest files:\n${blocked}`;
          log(`[harness] attempt ${n}: finish refused, self-check not clean (${out.finishRefusals ?? 0} refusal(s) in the session): ${blocked.split("\n")[0]}`);
          repairable();
          continue;
        }
      }

      if (deps.gates) {
        // Gate order: build check, playtest, reviewer; merge only when all pass.
        const g = await deps.gates.run({ task: opts.task, taskId: opts.taskId, mechanic: opts.mechanic, acceptance: plan.acceptance, gameDir: baseDir, copyDir, outDir: join(attemptDir, "gates"), ...(contract !== undefined ? { contract } : {}) });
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
        if (rec.failedGate === "playtest" && (g.demo ? !g.demo.ok : /\bdemo\b/i.test(g.reason ?? ""))) demoFailed.add(n);
        const plain = g.feedback ?? `Rejected at the ${rec.failedGate} gate: ${g.reason ?? "the reviewer's verdict skipped or failed a criterion"}`;
        if (REPAIRABLE.has(rec.outcome)) {
          rec.feedback = feedback = `${plain}\n\n${repairHeader()}${structuredFeedback(g, rec.failedGate)}`;
          repairable(g.screenshots, true);
        } else rec.feedback = feedback = plain;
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
      rec.feedback = feedback = `${repairHeader()}The judge rejected the result (score ${j.verdict.score}/10):\n- ${[
        ...j.verdict.criteria.filter((c) => !c.pass).map((c) => `${c.criterion}: ${c.reason}`),
        ...j.verdict.reasons,
      ].join("\n- ")}`;
      repairable([checks.screenshot], true);
    }
    const last = attempts.at(-1);
    if (last && !last.label) remember(last);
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

/** The first line of a repair round's feedback. */
function repairHeader(): string {
  return "Repair round: you continue from your previous attempt's copy (your files are still there). Fix what failed below; do not start over.\n\n";
}

/**
 * T-54b (R6): what failed, as structure: the failing gate, each failing
 * criterion with its evidence (the demo's measured against expected value,
 * the reviewer's reason), and how many frames of the failing run the worker gets.
 */
export function structuredFeedback(g: GateReport, gate: GateName): string {
  const lines = [`Failing gate: ${gate}.`, `Reason: ${g.reason ?? "the reviewer's verdict skipped or failed a criterion"}`];
  const demo = g.demo?.results.filter((r) => !r.ok) ?? [];
  const crit = g.verdict?.criteria.filter((c) => !c.pass) ?? [];
  if (demo.length || crit.length) {
    lines.push("Failing criteria (evidence: measured against expected):");
    for (const r of demo) lines.push(`- demo "${r.label}": ${r.detail}`);
    for (const c of crit) lines.push(`- criterion "${c.criterion}": ${c.reason}`);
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
