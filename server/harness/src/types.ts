// Shared types for the studio harness. Every model-backed role sits behind an
// interface so tests can swap in fakes (src/fake.ts) and CI needs no API key.
import type { SelfCheck, SelfCheckEvidence } from "./selfcheck.ts";
import type { OutcomeLabel } from "./attempts.ts";

/** Token-free accounting the harness can enforce on every role. */
export interface Usage {
  costUsd: number;
  turns: number;
}

export interface Plan {
  summary: string;
  steps: string[];
  /** Observable acceptance criteria. The judge scores against these. */
  acceptance: string[];
  /** T-53: the worker profile the lead picked (src/roles.ts); unset or unknown = the generic worker. */
  role?: string;
}

export interface LeadInput {
  task: string;
  gameDir: string;
  /** Acceptance criteria given by the caller. The lead may add, never drop. */
  acceptance?: string[];
  /** T-54b: the kit's cheat-sheet card as a prompt block (kitcards.ts), if the game has one. */
  kitCard?: string;
}

export interface LeadAgent {
  plan(input: LeadInput): Promise<{ plan: Plan; usage: Usage }>;
}

export interface WorkerCaps {
  maxTurns: number;
  maxUsd: number;
}

export interface WorkerInput {
  task: string;
  plan: Plan;
  /** The worker's own copy of the game. It may write here and nowhere else. */
  copyDir: string;
  attempt: number;
  /** Why the previous attempt failed (checks or judge), if any. */
  feedback?: string;
  caps: WorkerCaps;
  log: (line: string) => void;
  /** T-54b: the kit's cheat-sheet card (prompt block). */
  kitCard?: string;
  /** T-54b: debug-log entries fed before attempt 1 (prompt block). */
  knownFixes?: string;
  /** T-54b: earlier attempts at this task from the failure memory (prompt block). */
  history?: string;
  /** T-54b: a repair round continues this attempt's copy. */
  repairOf?: number;
  /** T-54b: frames from the failing run, readable by the worker. */
  frames?: string[];
  /** Folders the worker may read besides its copy (the frames' folder). */
  readRoots?: string[];
  /** T-54b: the worker's own check, run_demo and screenshot tools, and the finish rule. */
  selfCheck?: SelfCheck;
}

export type WorkerStop = "done" | "max_turns" | "max_budget" | "error";

export interface WorkerOutput {
  usage: Usage;
  stop: WorkerStop;
  summary: string;
  /** T-54b: finishes the harness sent back to the worker (Stop hook). */
  finishRefusals?: number;
}

export interface WorkerAgent {
  run(input: WorkerInput): Promise<WorkerOutput>;
  /**
   * T-54b: this worker gets the self-check tools, and the harness enforces
   * the finish rule (clean check, passing demo) on it. The real worker sets
   * it; fakes opt in.
   */
  readonly selfChecks?: boolean;
}

/**
 * Everything the judge may see. There is deliberately no diff and no source
 * code here: the judge is code-blind and scores only what a player would see.
 */
export interface JudgeInput {
  task: string;
  acceptance: string[];
  gameSoul?: string;
  /** Absolute paths to PNG screenshots from the headless run. */
  screenshots: string[];
  /** Tail of the check run log (Godot output), not the code. */
  runLog: string;
}

export interface CriterionVerdict {
  criterion: string;
  pass: boolean;
  reason: string;
}

export interface Verdict {
  pass: boolean;
  /** 0 to 10. */
  score: number;
  reasons: string[];
  criteria: CriterionVerdict[];
}

export interface JudgeAgent {
  judge(input: JudgeInput): Promise<{ verdict: Verdict; usage: Usage }>;
}

export interface CheckStep {
  name: string;
  ok: boolean;
}

export interface CheckResult {
  ok: boolean;
  steps: CheckStep[];
  screenshot?: string;
  logPath: string;
  logTail: string;
  durationMs: number;
}

export interface CheckRunner {
  /** Run the health checks on a worker copy; write outputs under outDir. */
  run(copyDir: string, outDir: string): Promise<CheckResult>;
}

export interface BudgetCaps {
  /** Whole task (lead + every worker attempt + judge). */
  taskUsd: number;
  taskTurns: number;
  /** One worker attempt. */
  workerUsd: number;
  workerTurns: number;
}

export interface AttemptRecord {
  attempt: number;
  worker: { stop: WorkerStop; summary: string; usage: Usage; caps: WorkerCaps };
  changedFiles: string[];
  diffPath?: string;
  checks?: { ok: boolean; steps: CheckStep[]; logPath: string };
  verdict?: Verdict;
  outcome: "passed" | "no_changes" | "worker_stopped" | "checks_failed" | "playtest_failed" | "judge_failed" | "budget_exceeded"
    // T-23 merge queue: base moved (redo on the new base), or not merged (rejected on the live version, or lost a conflict).
    | "queue_rework" | "queue_rejected"
    // T-54b: the worker finished without a clean check() and a passing run_demo() on its latest files.
    | "self_check_failed";
  /** T-54b: the failure-memory label (build_fail, demo_fail, review_fail, ...). */
  label?: OutcomeLabel;
  /** T-54b: a repair round: the attempt whose copy this one continued. Unset: started from the base. */
  repairOf?: number;
  /** T-54b: what the worker's own tool runs showed. */
  selfCheck?: SelfCheckEvidence;
  /** With gates (T-07): which gate stopped this attempt. */
  failedGate?: GateName;
  /** With gates: what each gate decided, in order. */
  gates?: GateOutcome[];
  feedback?: string;
}

/**
 * The gate pipeline (T-07, server/gates): build check, playtest, reviewer,
 * then merge. The harness only knows this interface; server/gates implements it.
 */
export type GateName = "build" | "playtest" | "reviewer" | "merge";

export interface GateOutcome {
  gate: GateName;
  ok: boolean;
  /** Plain words: why it failed, or what it saw. */
  reason: string;
  /** Skipped because an earlier gate failed. */
  skipped?: boolean;
}

export interface GateInput {
  task: string;
  acceptance: string[];
  /** The untouched game (GameSoul and style bible are read from here). */
  gameDir: string;
  /** The worker copy holding the change. Gates run code from here, sandboxed. */
  copyDir: string;
  outDir: string;
  /**
   * T-08c: the plan task's id. With it the playtest gate replays the input
   * demo at .buildparty/demos/<taskId>.json and requires one for mechanic tasks.
   */
  taskId?: string;
  /** Does the task add or change a mechanic? Default: a word check on the task text. */
  mechanic?: boolean;
  /**
   * T-95: the plan's checkable contract (server/gates/src/contract.ts), written
   * from the unchanged game before the worker coded. The gate replays it on the
   * copy; a failing check rejects at the playtest gate. Never read from the copy.
   */
  contract?: unknown;
  /** T-23: called as each gate starts (the merge queue shows it on the Board). Optional. */
  onGate?: (gate: GateName) => void;
}

export interface GateReport {
  accepted: boolean;
  /** The first gate that failed (never "merge": the harness merges). */
  failedGate?: GateName;
  /** Plain-words reason the change was rejected. */
  reason?: string;
  gates: GateOutcome[];
  /** Feedback for the next worker attempt: reasons plus matching debug-log entries. */
  feedback?: string;
  /** Main screenshot of the accepted (or last playable) run. */
  screenshot?: string;
  screenshots: string[];
  verdict?: Verdict;
  usage: Usage;
  /** Short log tail of the failing gate. */
  logTail?: string;
  /** T-08c: the input demo's outcome, when the task had one. */
  demo?: { file: string; ok: boolean; passed: number; failed: number; results: { label: string; ok: boolean; detail: string }[] };
}

export interface GateRunner {
  run(input: GateInput): Promise<GateReport>;
  /**
   * After a rejected attempt is followed by an accepted one: record the fix in
   * the debug log (signature, cause, fix). Optional.
   */
  recordFix?(failed: GateReport, fixSummary: string, project: string): void;
}

export type HarnessStatus = "passed" | "failed" | "budget_exceeded" | "error";

export interface HarnessResult {
  status: HarnessStatus;
  task: string;
  game: string;
  plan?: Plan;
  attempts: AttemptRecord[];
  verdict?: Verdict;
  merged: boolean;
  cost: { usd: number; turns: number; caps: BudgetCaps; byRole: Record<string, Usage> };
  artifacts: { dir: string; log: string; diff?: string; screenshot?: string };
  /** With gates: the gate that stopped the last failed attempt. */
  failedGate?: GateName;
  /** Set when status is not "passed": what failed, what was tried. */
  failureReport?: string;
  error?: string;
}
