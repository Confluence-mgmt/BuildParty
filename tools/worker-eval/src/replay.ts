// T-93: the $0 gate replay (research change 2, docs/research/reliability-best-practices.md).
//
// Sweep side: each attempt's game copy is stored in its evidence bundle as a
// compact binary patch against the task's start game (copy.patch), with tree
// hashes of both games (copy.json) and the exact gate input (gate-input.json,
// written by RecordingGates). A sweep artifact is then enough to rebuild every
// attempt the hidden verifier labelled.
//
// Replay side: rebuild each gated attempt, run the current gates on it (build
// and playtest on real Godot; the reviewer step as the code-first verdict with
// an offline judge, or the classic reviewer's stored verdict), and score them
// against the verifier labels: precision / recall before and now, the
// attempts whose verdict flipped, and attempts that differ between repeated
// runs. No model is ever called: the API key is removed from the process.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import { IGNORED, COPY_ONLY } from "../../../server/harness/src/workspace.ts";
import type { GateInput, GateReport, GateRunner, Usage, Verdict } from "../../../server/harness/src/types.ts";
import type { Reviewer, ReviewerInput } from "../../../server/gates/src/types.ts";
import type { Judge, JudgeOutput, JudgeRequest } from "../../../server/gates/src/verdict.ts";
import { applyDiff, copyGame, prepareBase, skipped } from "./bases.ts";
import { agreement, type Agreement, type TaskEval } from "./metrics.ts";
import { BUILD_DIR } from "./paths.ts";
import { loadBases, loadTasks, acceptanceLines, type Base, type Task } from "./tasks.ts";

export const PATCH_FILE = "copy.patch";
export const COPY_META = "copy.json";
export const GATE_INPUT = "gate-input.json";
/** A patch bigger than this is not stored (a worker that copied in a big asset pack); the attempt is then not replayable. */
export const MAX_PATCH_BYTES = 25 * 1024 * 1024;

const ZERO: Usage = { costUsd: 0, turns: 0 };

// ---------------------------------------------------------------------------
// Sweep side: store each attempt's copy

/** Never part of a stored copy: harness-ignored paths (.godot, .git, CI addon), test addons and the eval's own caches and verifier addon. */
function leftOut(rel: string): boolean {
  const p = rel.split(sep).join("/");
  if (p.split("/").some((s) => s.toLowerCase() === ".git")) return true;
  if ([...IGNORED, ...COPY_ONLY].some((x) => p === x || p.startsWith(x + "/"))) return true;
  return skipped(p);
}

/** Every file of a game that a patch carries, relative and sorted. Symlinks are listed (as links), never followed. */
export function gameFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      const rel = relative(root, abs);
      if (leftOut(rel)) continue;
      if (lstatSync(abs).isDirectory()) walk(abs);
      else out.push(rel.split(sep).join("/"));
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort();
}

/** One hash for a game: every carried file's path, mode bit and bytes. */
export function gameTree(root: string): string {
  const h = createHash("sha256");
  for (const f of gameFiles(root)) {
    const abs = join(root, f);
    const st = lstatSync(abs);
    h.update(f).update("\0").update(st.isSymbolicLink() ? "link" : st.mode & 0o111 ? "x" : "-").update("\0");
    h.update(st.isSymbolicLink() ? Buffer.from(readlinkSync(abs)) : readFileSync(abs)).update("\n");
  }
  return h.digest("hex");
}

const fileHash = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

/**
 * A git-style binary patch (a/ and b/ from the game root) that turns the start
 * game into the attempt's copy. `git apply --binary` in a fresh start game rebuilds it.
 */
export function attemptPatch(startDir: string, copyDir: string): string {
  const a = new Set(gameFiles(startDir));
  const b = new Set(gameFiles(copyDir));
  const changed = [...new Set([...a, ...b])].sort().filter((f) => {
    if (!a.has(f) || !b.has(f)) return true;
    const sa = lstatSync(join(startDir, f));
    const sb = lstatSync(join(copyDir, f));
    if (sa.isSymbolicLink() || sb.isSymbolicLink()) return true;
    return (sa.mode & 0o111) !== (sb.mode & 0o111) || sa.size !== sb.size || fileHash(join(startDir, f)) !== fileHash(join(copyDir, f));
  });
  // Paths relative to "/" so git prints them whole; then cut each side back to the game root.
  const S = startDir.replace(/^\/+/, "").replace(/\/+$/, "");
  const C = copyDir.replace(/^\/+/, "").replace(/\/+$/, "");
  let out = "";
  for (const f of changed) {
    const from = a.has(f) ? `${S}/${f}` : "/dev/null";
    const to = b.has(f) ? `${C}/${f}` : "/dev/null";
    // Fixed prefixes and no user or system git config (diff.noprefix, diff.external, ...): the patch must apply anywhere.
    const r = spawnSync("git", ["diff", "--no-index", "--binary", "--no-color", "--no-renames", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "--", from, to], {
      cwd: "/", encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, GIT_DIR: "/nonexistent", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
    if (r.status !== 0 && r.status !== 1) throw new Error(`git diff failed on ${f}: ${r.stderr}`);
    out += r.stdout
      .split("\n")
      .map((l) => (/^(diff --git |--- |\+\+\+ )/.test(l) ? l.split(`a/${S}/`).join("a/").split(`b/${C}/`).join("b/").split(`a/${C}/`).join("a/").split(`b/${S}/`).join("b/") : l))
      .join("\n");
  }
  return out;
}

export interface CopyMeta {
  version: 1;
  startTree: string;
  copyTree: string;
  files: number;
  bytes: number;
  /** Set when the patch was not stored. */
  skipped?: string;
}

/**
 * After a sweep task: store every kept attempt copy (work/attempt-n/<base>) as
 * harness/attempt-n/bundle/copy.patch against the start game (game/<base>).
 * Never throws: a failure here must not cost a paid sweep its other results.
 */
export function saveCopies(taskDir: string, task: Task): { saved: number[]; skipped: string[] } {
  const res = { saved: [] as number[], skipped: [] as string[] };
  const start = join(taskDir, "game", task.base);
  const work = join(taskDir, "work");
  if (!existsSync(start) || !existsSync(work)) return res;
  let startTree: string;
  try {
    startTree = gameTree(start);
  } catch (e) {
    res.skipped.push(`start game: ${(e as Error).message}`);
    return res;
  }
  for (const name of readdirSync(work).filter((n) => /^attempt-\d+$/.test(n)).sort()) {
    const n = Number(name.slice(8));
    const copy = join(work, name, task.base);
    if (!existsSync(copy)) continue;
    const bundle = join(taskDir, "harness", name, "bundle");
    try {
      mkdirSync(bundle, { recursive: true });
      const patch = attemptPatch(start, copy);
      const meta: CopyMeta = { version: 1, startTree, copyTree: gameTree(copy), files: (patch.match(/^diff --git /gm) ?? []).length, bytes: Buffer.byteLength(patch) };
      if (meta.bytes > MAX_PATCH_BYTES) {
        meta.skipped = `patch is ${(meta.bytes / 1048576).toFixed(1)} MB, over the ${MAX_PATCH_BYTES / 1048576} MB cap`;
        res.skipped.push(`attempt ${n}: ${meta.skipped}`);
      } else {
        writeFileSync(join(bundle, PATCH_FILE), patch);
        // Prove the patch rebuilds the copy now, while the copy still exists, not at replay time.
        const why = checkPatch(start, join(bundle, PATCH_FILE), meta.copyTree);
        if (why) {
          meta.skipped = `the patch does not rebuild the copy: ${why}`;
          res.skipped.push(`attempt ${n}: ${meta.skipped}`);
        } else res.saved.push(n);
      }
      writeFileSync(join(bundle, COPY_META), JSON.stringify(meta, null, 2) + "\n");
    } catch (e) {
      res.skipped.push(`attempt ${n}: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return res;
}

/** Apply a patch to a scratch copy of the start game: why it fails to rebuild `want`, or undefined. */
function checkPatch(start: string, patch: string, want: string): string | undefined {
  const scratch = mkdtempSync(join(tmpdir(), "bp-copy-check-"));
  try {
    const dest = copyGame(start, join(scratch, "game"));
    if (statSync(patch).size > 0) applyDiff(dest, patch);
    return gameTree(dest) === want ? undefined : "rebuilt tree differs";
  } catch (e) {
    return (e as Error).message.replace(/\s+/g, " ").slice(0, 200);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The start game again, then the attempt's patch on a copy of it; both trees checked against the sweep's. */
export function rebuildCopy(task: Task, bases: Record<string, Base>, bundleDir: string, startDest: string, copyDest: string): { start?: string; copy?: string; error?: string } {
  const metaFile = join(bundleDir, COPY_META);
  if (!existsSync(metaFile)) return { error: "no copy stored (the sweep predates T-93)" };
  const meta = JSON.parse(readFileSync(metaFile, "utf8")) as CopyMeta;
  if (meta.skipped) return { error: `copy not stored: ${meta.skipped}` };
  if (!existsSync(startDest) || gameTree(startDest) !== meta.startTree) {
    prepareBase(task, bases, startDest);
    if (gameTree(startDest) !== meta.startTree) return { error: "start game differs from the sweep's (the kit, eval files or task setup changed since): replay on the sweep's commit" };
  }
  copyGame(startDest, copyDest);
  const patch = join(bundleDir, PATCH_FILE);
  if (statSync(patch).size > 0) {
    try {
      applyDiff(copyDest, patch);
    } catch (e) {
      return { error: `patch did not apply: ${(e as Error).message.slice(0, 200)}` };
    }
  }
  if (gameTree(copyDest) !== meta.copyTree) return { error: "rebuilt copy differs from the one the verifier judged" };
  return { start: startDest, copy: copyDest };
}

// ---------------------------------------------------------------------------
// The reviewer step with no model

/**
 * The code-first verdict's judge, answered by code: every criterion met (or
 * not) citing its mapped evidence, look 1 (or 0). Code still decides every
 * hard fact first; this answers only what a model would have.
 */
export class OfflineJudge implements Judge {
  calls = 0;
  constructor(public answer: boolean) {}
  async judge(req: JudgeRequest): Promise<{ output: JudgeOutput; usage: Usage }> {
    this.calls++;
    const any = req.evidence[0]?.id;
    const why = `replay: offline judge answered ${this.answer ? "met" : "not met"}`;
    return {
      output: {
        criteria: req.rubric.criteria.map((c) => ({ id: c.id, met: this.answer, evidence: c.evidence.length ? [c.evidence[0]] : any ? [any] : [], reason: why })),
        look: { score: this.answer ? 1 : 0, gross: false, reason: why },
      },
      usage: { ...ZERO },
    };
  }
}

/** The classic reviewer, answered by code (its stored verdict, or an assumption). */
export class StoredReviewer implements Reviewer {
  calls = 0;
  /** T-95: when set, the exact input the reviewer got is written here (REVIEWER_INPUT, images/), so `set-judge` can ask the real reviewer later. */
  recordDir?: string;
  constructor(public answer: boolean) {}
  async review(input: ReviewerInput): Promise<{ verdict: Verdict; usage: Usage }> {
    this.calls++;
    if (this.recordDir) recordReviewerInput(this.recordDir, input);
    const reason = `replay: reviewer verdict ${this.answer ? "pass" : "fail"} (no model)`;
    return {
      verdict: { pass: this.answer, score: this.answer ? 8 : 2, reasons: [reason], criteria: input.acceptance.map((criterion) => ({ criterion, pass: this.answer, reason })) },
      usage: { ...ZERO },
    };
  }
}

export const REVIEWER_INPUT = "reviewer-input.json";

/** The classic reviewer's input with its images copied next to it (paths relative to `dir`). */
export function recordReviewerInput(dir: string, input: ReviewerInput): void {
  mkdirSync(join(dir, "images"), { recursive: true });
  const screenshots = input.screenshots.map((p, i) => {
    const name = `images/${String(i + 1).padStart(2, "0")}-${basename(p)}`;
    if (existsSync(p)) copyFileSync(p, join(dir, name));
    return name;
  });
  writeFileSync(join(dir, REVIEWER_INPUT), JSON.stringify({ ...input, screenshots }, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// Rows and metrics

export interface ReplayRun {
  accepted: boolean;
  failedGate?: string;
  reason?: string;
  /** The reviewer step ran and its answer was assumed (no stored verdict for it). */
  judgeAssumed: boolean;
}

export interface ReplayRow {
  task: string;
  attempt: number;
  /** The sweep's gates ran on it (a gate report exists). Ungated attempts (worker stopped, no changes) keep their outcome. */
  gated: boolean;
  verifierPass?: boolean;
  original: { accepted: boolean; failedGate?: string };
  /** The classic reviewer's stored answer, when the sweep's reviewer judged it. */
  storedReviewer?: boolean;
  runs?: ReplayRun[];
  /** Gated but not replayed (no copy, stale base, patch failed, gates threw). */
  error?: string;
}

export interface ReplayMetrics {
  /** Attempts in both sides (labelled, and ungated or replayed). */
  compared: number;
  notReplayed: number;
  before: Agreement;
  /** The first replay run. */
  now: Agreement;
  /** pass^k: accepted only when every repeated run accepted it. */
  passAll: Agreement;
  flips: { task: string; attempt: number; to: "accept" | "reject"; verifierPass: boolean; gate?: string; reason?: string }[];
  flaky: string[];
  judgeAssumed: number;
  rejectedAt: Record<string, number>;
}

export function replayMetrics(rows: ReplayRow[]): ReplayMetrics {
  const used = rows.filter((r) => r.verifierPass !== undefined && (!r.gated || r.runs?.length));
  const nowOf = (r: ReplayRow) => (r.gated ? r.runs![0].accepted : r.original.accepted);
  const allOf = (r: ReplayRow) => (r.gated ? r.runs!.every((x) => x.accepted) : r.original.accepted);
  const rejectedAt: Record<string, number> = {};
  for (const r of used) {
    if (!nowOf(r)) {
      const g = (r.gated ? r.runs![0].failedGate : r.original.failedGate) ?? "error";
      rejectedAt[g] = (rejectedAt[g] ?? 0) + 1;
    }
  }
  return {
    compared: used.length,
    notReplayed: rows.filter((r) => r.gated && r.verifierPass !== undefined && !r.runs?.length).length,
    before: agreement(used.map((r) => ({ predicted: r.original.accepted, actual: r.verifierPass! }))),
    now: agreement(used.map((r) => ({ predicted: nowOf(r), actual: r.verifierPass! }))),
    passAll: agreement(used.map((r) => ({ predicted: allOf(r), actual: r.verifierPass! }))),
    flips: used
      .filter((r) => r.gated && nowOf(r) !== r.original.accepted)
      .map((r) => ({ task: r.task, attempt: r.attempt, to: nowOf(r) ? "accept" as const : "reject" as const, verifierPass: r.verifierPass!, gate: r.runs![0].failedGate, reason: r.runs![0].reason })),
    flaky: used.filter((r) => r.gated && r.runs!.some((x) => x.accepted !== r.runs![0].accepted)).map((r) => `${r.task} attempt ${r.attempt}`),
    judgeAssumed: used.filter((r) => r.gated && r.runs!.some((x) => x.judgeAssumed)).length,
    rejectedAt,
  };
}

/** Every attempt of a sweep folder, with its verifier label (eval.json) and whether the sweep's gates ran on it. */
export function findReplayAttempts(runDir: string): ReplayRow[] {
  const rows: ReplayRow[] = [];
  for (const id of readdirSync(runDir).sort()) {
    const ev = join(runDir, id, "eval.json");
    if (!existsSync(ev)) continue;
    const te = JSON.parse(readFileSync(ev, "utf8")) as TaskEval;
    for (const a of te.attempts) {
      const bundle = join(runDir, id, "harness", `attempt-${a.attempt}`, "bundle");
      const report = join(bundle, "gate-report.json");
      let storedReviewer: boolean | undefined;
      // A gate input with no report: the sweep's gates started and threw. Still a gated attempt.
      const gated = existsSync(report) || existsSync(join(bundle, GATE_INPUT));
      if (existsSync(report)) {
        const g = JSON.parse(readFileSync(report, "utf8")) as GateReport;
        const rv = g.gates?.find((x) => x.gate === "reviewer" && !x.skipped);
        if (rv) storedReviewer = rv.ok;
      }
      rows.push({
        task: id, attempt: a.attempt, gated, ...(a.verifierPass !== undefined ? { verifierPass: a.verifierPass } : {}),
        original: { accepted: a.accepted, ...(a.failedGate ? { failedGate: a.failedGate } : {}) },
        ...(storedReviewer !== undefined ? { storedReviewer } : {}),
      });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The replay

export type JudgeMode = "stored" | "pass" | "fail";
export type ReviewerMode = "code-first" | "classic";

export interface ReplayOptions {
  run: string;
  out?: string;
  /** Runs per attempt (pass^k and flaky attempts). Default 1. */
  repeat?: number;
  /** stored (default): the sweep's reviewer answer where it judged the attempt, else pass (counted). pass / fail: always. */
  judge?: JudgeMode;
  /** code-first (default, research change 4) or the classic reviewer. */
  reviewer?: ReviewerMode;
  tasks?: string[];
  /** T-95: record what the reviewer step was given (classic input, beside the code-first bundle.json the pipeline always writes) in each run's folder. */
  record?: boolean;
  /** Test hook: the gates for a start game. Default: the eval's real gates (engine.ts evalGates). */
  gatesFor?: (startDir: string, reviewer: Reviewer, judge: Judge | undefined) => GateRunner | Promise<GateRunner>;
}

async function realGatesFor(startDir: string, reviewer: Reviewer, judge: Judge | undefined): Promise<GateRunner> {
  const { evalGates } = await import("./engine.ts");
  return evalGates(startDir, { allowUnisolated: process.env.BP_ALLOW_UNISOLATED === "1" }, reviewer, judge).pipeline;
}

function gateInputOf(runDir: string, task: Task, attempt: number): Pick<GateInput, "task" | "taskId" | "mechanic" | "acceptance"> {
  const f = join(runDir, task.id, "harness", `attempt-${attempt}`, "bundle", GATE_INPUT);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  // Fallback: the lead's plan from the harness result, else the task file's own lines.
  const res = join(runDir, task.id, "harness", "result.json");
  const plan = existsSync(res) ? (JSON.parse(readFileSync(res, "utf8")).plan?.acceptance as string[] | undefined) : undefined;
  return { task: task.request, taskId: task.id, mechanic: task.mechanic, acceptance: plan?.length ? plan : acceptanceLines(task) };
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

export function replaySummary(m: ReplayMetrics, o: { run: string; judge: JudgeMode; reviewer: ReviewerMode; repeat: number; errors: string[] }): string {
  return [
    `# Gate replay of ${o.run} ($0)`,
    "",
    `- Gates vs verifier on ${m.compared} attempts: precision ${pct(m.before.precision)} -> ${pct(m.now.precision)}, recall ${pct(m.before.recall)} -> ${pct(m.now.recall)} (now tp ${m.now.tp}, fp ${m.now.fp}, fn ${m.now.fn}, tn ${m.now.tn}).`,
    o.repeat > 1 ? `- pass^${o.repeat} (accepted in every run): precision ${pct(m.passAll.precision)}, recall ${pct(m.passAll.recall)}; ${m.flaky.length} flaky: ${m.flaky.join(", ") || "none"}.` : "- One run per attempt (REPEAT=2 or more reports flaky attempts).",
    `- Reviewer step: sweep ran the classic reviewer (the eval default); this replay ran ${o.reviewer}${o.reviewer === "code-first" ? " (flips can come from that switch: REVIEWER=classic reproduces the sweep on an unchanged branch)" : ""}, judge ${o.judge}; answer assumed (no stored verdict) on ${m.judgeAssumed} attempt(s).`,
    `- Rejected at now: ${Object.entries(m.rejectedAt).map(([g, n]) => `${g} ${n}`).join(", ") || "none"}.`,
    `- Not replayed: ${m.notReplayed}${o.errors.length ? ` (${[...new Set(o.errors)].slice(0, 5).join("; ")})` : ""}.`,
    `- Acceptance bar for a gate change (research change 2): recall up, precision at least 95%.`,
    "",
    "| Task | Attempt | Verifier | Was | Now | Gate and reason |",
    "|---|---|---|---|---|---|",
    ...m.flips.map((f) => `| ${f.task} | ${f.attempt} | ${f.verifierPass ? "pass" : "fail"} | ${f.to === "accept" ? "reject" : "accept"} | ${f.to} | ${f.to === "reject" ? `${f.gate ?? ""}: ${(f.reason ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 160)}` : ""} |`),
    "",
  ].join("\n");
}

/** Pool of `jobs` workers over items, in order. */
async function pool<T>(items: T[], jobs: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export async function replayRun(o: ReplayOptions & { jobs?: number }): Promise<number> {
  // $0 by construction: no model client can authenticate from here on.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  const judgeMode: JudgeMode = o.judge ?? "stored";
  const reviewerMode: ReviewerMode = o.reviewer ?? "code-first";
  const repeat = Math.max(1, o.repeat ?? 1);
  const out = o.out ?? join(BUILD_DIR, "replay", new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(out, { recursive: true });
  let rows = findReplayAttempts(o.run);
  if (o.tasks?.length) rows = rows.filter((r) => o.tasks!.includes(r.task));
  const stored = rows.filter((r) => r.gated && existsSync(join(o.run, r.task, "harness", `attempt-${r.attempt}`, "bundle", COPY_META)));
  if (!stored.length) {
    process.stderr.write(`worker-eval replay: no stored attempt copies under ${o.run} (${rows.length} attempts found). Sweeps before T-93 did not keep them; run a new sweep.\n`);
    return 1;
  }
  const errors: string[] = [];
  const taskIds = [...new Set(rows.map((r) => r.task))];
  const known = new Set(loadTasks().map((t) => t.id));
  const tasks = loadTasks(taskIds.filter((id) => known.has(id)));
  for (const r of rows.filter((x) => x.gated && !known.has(x.task))) {
    r.error = `unknown task ${r.task} (not in evals/worker/tasks on this checkout)`;
    errors.push(r.error);
  }
  const bases = loadBases();
  const gatesFor = o.gatesFor ?? realGatesFor;
  await pool(tasks, o.jobs ?? 1, async (task) => {
    const start = join(out, "games", task.id, "start", task.base);
    // One gate set per task (its checks' prepare runs once); the reviewer step's answer is set per attempt.
    const judge = reviewerMode === "code-first" ? new OfflineJudge(true) : undefined;
    const reviewer = new StoredReviewer(true);
    let gates: GateRunner | undefined;
    let gatesError: string | undefined;
    for (const r of rows.filter((x) => x.task === task.id && x.gated)) {
      const bundle = join(o.run, task.id, "harness", `attempt-${r.attempt}`, "bundle");
      const copy = join(out, "games", task.id, `attempt-${r.attempt}`, task.base);
      let rb: { error?: string };
      try {
        rb = gatesError ? { error: gatesError } : rebuildCopy(task, bases, bundle, start, copy);
      } catch (e) {
        rb = { error: `rebuild failed: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}` };
      }
      if (!rb.error && !gates) {
        try {
          gates = await gatesFor(start, reviewer, judge);
        } catch (e) {
          gatesError = `gates could not be built (infra, not the attempt): ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`;
          rb.error = gatesError;
        }
      }
      if (rb.error) {
        r.error = rb.error;
        errors.push(rb.error);
        console.log(`[replay] ${task.id} attempt ${r.attempt}: not replayed: ${rb.error}`);
        continue;
      }
      const answer = judgeMode === "pass" ? true : judgeMode === "fail" ? false : r.storedReviewer ?? true;
      const assumed = judgeMode === "stored" && r.storedReviewer === undefined;
      reviewer.answer = answer;
      if (judge) judge.answer = answer;
      r.runs = [];
      for (let k = 1; k <= repeat; k++) {
        const calls = (judge?.calls ?? 0) + reviewer.calls;
        try {
          const runDir = join(out, "gates", task.id, `attempt-${r.attempt}`, `run-${k}`);
          reviewer.recordDir = o.record ? join(runDir, "reviewer") : undefined;
          const rep = await gates!.run({ ...gateInputOf(o.run, task, r.attempt), gameDir: start, copyDir: copy, outDir: runDir });
          const reached = (judge?.calls ?? 0) + reviewer.calls > calls;
          r.runs.push({ accepted: rep.accepted, ...(rep.failedGate ? { failedGate: rep.failedGate } : {}), ...(rep.reason ? { reason: rep.reason } : {}), judgeAssumed: assumed && reached });
        } catch (e) {
          r.runs = undefined;
          r.error = `gates threw: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`;
          errors.push(r.error);
          break;
        }
      }
      const first = r.runs?.[0];
      console.log(`[replay] ${task.id} attempt ${r.attempt}: was ${r.original.accepted ? "accept" : `reject (${r.original.failedGate})`}, now ${r.runs ? r.runs.map((x) => (x.accepted ? "accept" : `reject (${x.failedGate})`)).join(", ") : `error: ${r.error}`}, verifier ${r.verifierPass ? "pass" : "fail"}${first && !first.accepted ? `: ${(first.reason ?? "").slice(0, 160)}` : ""}`);
      // A rebuilt copy is about a kit's size: free the disk as we go.
      rmSync(copy, { recursive: true, force: true });
    }
  });
  const m = replayMetrics(rows);
  const summary = replaySummary(m, { run: o.run, judge: judgeMode, reviewer: reviewerMode, repeat, errors });
  writeFileSync(join(out, "replay.json"), JSON.stringify({ run: o.run, judge: judgeMode, reviewer: reviewerMode, repeat, metrics: m, rows }, null, 2) + "\n");
  writeFileSync(join(out, "summary.md"), summary);
  console.log(summary);
  // Nothing replayed is a broken run (infra or a stale checkout), never a result.
  return rows.some((r) => r.runs?.length) ? 0 : 1;
}
