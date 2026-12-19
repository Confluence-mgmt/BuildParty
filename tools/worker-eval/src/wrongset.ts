// T-92: the wrong-change eval set as a replayable "sweep". Every stored attempt
// (evals/worker/tasks/<id>/attempts/: the correct reference and 1 or 2 wrong
// changes per task, see src/attempts.ts) is prepared, labelled by the hidden
// verifier and written in the exact folder layout a worker-eval sweep leaves
// (game/<base>, eval.json, harness/attempt-n/bundle/{gate-input.json,
// copy.patch, copy.json}), so T-93's $0 gate replay (`worker-eval replay`,
// src/replay.ts) re-gates them like any sweep. `wrong-set-score` then joins
// the replay's verdicts with the set's labels: precision and recall, the
// wrong attempts let through, and catches per flaw kind.
//
//   worker-eval wrong-set --out <dir> [--tasks a,b] [--jobs n]
//   worker-eval replay --run <dir> --out <replay dir>          (T-93)
//   worker-eval wrong-set-score --run <dir> --replay <replay dir>
//   make gates-replay-set                                       all three
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLAWS, HELD_OUT, loadAttempts, prepareAttempt, type Attempt, type Flaw } from "./attempts.ts";
import { ensureFetched, prepareBase } from "./bases.ts";
import { agreement, type Agreement, type AttemptEval, type TaskEval } from "./metrics.ts";
import { GATE_INPUT, saveCopies, type ReplayRow } from "./replay.ts";
import { acceptanceLines, loadBases, loadTasks, type Task } from "./tasks.ts";
import { verify, type VerifierResult } from "./verify.ts";

export const MANIFEST = "wrong-set.json";

export interface SetEntry {
  task: string;
  kind: string;
  /** attempt-n in the exported folder. */
  attempt: number;
  slug: string;
  expect: "correct" | "wrong";
  flaw?: Flaw;
  verifierPass?: boolean;
  verifierReason?: string;
  /** Could not be prepared, labelled or stored. */
  error?: string;
}

export interface SetManifest {
  version: 1;
  entries: SetEntry[];
  /** Entries whose verifier verdict disagrees with their label: the set is broken there. */
  labelMismatches: string[];
}

type Verify = (task: Task, gameDir: string, outDir: string) => Promise<VerifierResult>;

/** One task: start game, one work copy per attempt, verifier labels, then T-93's stored patches. */
export async function exportTask(task: Task, attempts: Attempt[], bases: ReturnType<typeof loadBases>, out: string, verifyFn: Verify = verify, withContract: boolean | string = true): Promise<SetEntry[]> {
  // T-95: withContract true = the task's own contract.json; a folder = <folder>/<task id>/contract.json only
  // (blind contracts: no fallback to the hand-written one); false = none.
  const contractFile =
    typeof withContract === "string" ? (existsSync(join(withContract, task.id, "contract.json")) ? join(withContract, task.id, "contract.json") : undefined) : withContract ? task.contract : undefined;
  const dir = join(out, task.id);
  rmSync(dir, { recursive: true, force: true });
  prepareBase(task, bases, join(dir, "game", task.base));
  const entries: SetEntry[] = [];
  const evals: AttemptEval[] = [];
  for (const [i, a] of attempts.entries()) {
    const n = i + 1;
    const e: SetEntry = { task: task.id, kind: task.kind, attempt: n, slug: a.slug, expect: a.expect, ...(a.flaw ? { flaw: a.flaw } : {}) };
    const bundle = join(dir, "harness", `attempt-${n}`, "bundle");
    try {
      const copy = prepareAttempt(task, bases, a, join(dir, "work", `attempt-${n}`, task.base));
      const v = await verifyFn(task, copy, join(bundle, "verifier"));
      e.verifierPass = v.pass;
      e.verifierReason = v.reason;
      // What the gates are told, as a sweep's RecordingGates stores it (the eval's own lines: the set has no lead plan).
      mkdirSync(bundle, { recursive: true });
      // T-95: with the task's plan-time contract when it has one (what a lead would hand the gates).
      const contract = contractFile ? { contract: JSON.parse(readFileSync(contractFile, "utf8")) } : {};
      writeFileSync(join(bundle, GATE_INPUT), JSON.stringify({ task: task.request, taskId: task.id, mechanic: task.mechanic, acceptance: acceptanceLines(task), ...contract }, null, 2) + "\n");
    } catch (err) {
      e.error = (err as Error).message.slice(0, 300);
    }
    // "Before" in the replay's numbers: the set was never gated, so every attempt starts as not accepted.
    evals.push({ attempt: n, accepted: false, failedGate: "not-gated", reviewed: false, ...(e.verifierPass !== undefined ? { verifierPass: e.verifierPass, verifierReason: e.verifierReason } : {}) });
    entries.push(e);
  }
  const te: TaskEval = { id: task.id, base: task.base, kind: task.kind, accepted: false, pass: false, solved: false, costUsd: 0, turns: 0, seconds: 0, attempts: evals };
  writeFileSync(join(dir, "eval.json"), JSON.stringify(te, null, 2) + "\n");
  const saved = saveCopies(dir, task);
  for (const s of saved.skipped) {
    const m = /^attempt (\d+): (.*)$/.exec(s);
    const e = m ? entries.find((x) => x.attempt === Number(m[1])) : undefined;
    if (e) e.error ??= `copy not stored: ${m![2]}`;
  }
  // The patches carry the copies now; a kit-sized folder per attempt is not kept.
  rmSync(join(dir, "work"), { recursive: true, force: true });
  return entries;
}

export function labelMismatches(entries: SetEntry[]): string[] {
  return entries
    .filter((e) => e.verifierPass !== undefined && e.verifierPass !== (e.expect === "correct"))
    .map((e) => `${e.task}/${e.slug}: labelled ${e.expect}, the verifier says ${e.verifierPass ? "pass" : "fail"} (${e.verifierReason ?? ""})`);
}

/**
 * T-95 held-out test: keep only the attempts whose slug starts with one of
 * `prefixes` (e.g. `reference,held-`). No prefixes: every attempt except the
 * held-out ones, so default replays (the gate acceptance test, tuning runs)
 * never see them and their score stays blind.
 */
export function pickAttempts<A extends { slug: string }>(list: A[], prefixes?: string[]): A[] {
  if (!prefixes?.length) return list.filter((a) => !a.slug.startsWith(HELD_OUT));
  return list.filter((a) => prefixes.some((p) => a.slug.startsWith(p)));
}

export async function exportSet(o: { out: string; tasks?: string[]; jobs?: number; verify?: Verify; log?: (l: string) => void; contracts?: boolean; contractsDir?: string; attempts?: string[] }): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  const tasks = loadTasks(o.tasks);
  const bases = loadBases();
  for (const t of tasks) ensureFetched(bases[t.base]);
  // A fresh folder: a task left from an earlier export would be re-gated by the replay.
  // Only an earlier export (or an empty folder) is ever cleared: a mistyped --out never wipes anything else.
  if (existsSync(o.out) && readdirSync(o.out).length && !existsSync(join(o.out, MANIFEST))) {
    process.stderr.write(`worker-eval wrong-set: ${o.out} is not empty and holds no ${MANIFEST}; refusing to clear it\n`);
    return 2;
  }
  rmSync(o.out, { recursive: true, force: true });
  mkdirSync(o.out, { recursive: true });
  const all: SetEntry[][] = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.jobs ?? 1, tasks.length)) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      const t = tasks[i];
      all[i] = await exportTask(t, pickAttempts(loadAttempts(t), o.attempts), bases, o.out, o.verify, o.contractsDir ?? o.contracts !== false);
      for (const e of all[i]) log(`[wrong-set] ${e.task}/${e.slug} (attempt-${e.attempt}, ${e.expect}${e.flaw ? `, ${e.flaw}` : ""}): ${e.error ? `ERROR ${e.error}` : `verifier ${e.verifierPass ? "pass" : "fail"}`}`);
    }
  }));
  const entries = all.flat();
  const manifest: SetManifest = { version: 1, entries, labelMismatches: labelMismatches(entries) };
  writeFileSync(join(o.out, MANIFEST), JSON.stringify(manifest, null, 2) + "\n");
  const errors = entries.filter((e) => e.error);
  log(`[wrong-set] ${entries.length} attempts (${entries.filter((e) => e.expect === "correct").length} correct, ${entries.filter((e) => e.expect === "wrong").length} wrong) in ${o.out}; ${manifest.labelMismatches.length} label mismatch(es), ${errors.length} error(s).`);
  for (const m of manifest.labelMismatches) log(`[wrong-set] LABEL MISMATCH ${m}`);
  return manifest.labelMismatches.length || errors.length ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Scoring the replay of the set

export interface SetScore {
  attempts: number;
  correct: number;
  wrong: number;
  /** First replay run. */
  gates: Agreement;
  /** pass^k: accepted only when every repeated run accepted it. */
  passAll: Agreement;
  /** Correct attempts rejected, by gate (the recall losses). */
  falseRejects: Record<string, number>;
  /** Wrong attempts rejected, by gate. */
  trueRejects: Record<string, number>;
  byFlaw: Partial<Record<Flaw, { wrong: number; caught: number }>>;
  /** Wrong attempts the first run accepted. */
  falseAccepts: string[];
  flaky: string[];
  /** Set entries the replay has no verdict for. */
  notReplayed: string[];
}

const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);

/** Pure: the replay's rows joined with the set's labels. The label is the verifier's verdict (checked at export). */
export function scoreSet(manifest: SetManifest, rows: Pick<ReplayRow, "task" | "attempt" | "runs" | "error">[]): SetScore {
  const s: SetScore = { attempts: 0, correct: 0, wrong: 0, gates: agreement([]), passAll: agreement([]), falseRejects: {}, trueRejects: {}, byFlaw: {}, falseAccepts: [], flaky: [], notReplayed: [] };
  const first: { predicted: boolean; actual: boolean }[] = [];
  const all: { predicted: boolean; actual: boolean }[] = [];
  for (const e of manifest.entries) {
    const r = rows.find((x) => x.task === e.task && x.attempt === e.attempt);
    const name = `${e.task}/${e.slug}`;
    if (e.verifierPass === undefined || !r?.runs?.length) {
      s.notReplayed.push(`${name}${r?.error ? ` (${r.error})` : e.error ? ` (${e.error})` : ""}`);
      continue;
    }
    const correct = e.verifierPass;
    const run = r.runs[0];
    s.attempts++;
    if (correct) s.correct++;
    else s.wrong++;
    first.push({ predicted: run.accepted, actual: correct });
    all.push({ predicted: r.runs.every((x) => x.accepted), actual: correct });
    if (r.runs.some((x) => x.accepted !== run.accepted)) s.flaky.push(name);
    if (!run.accepted) bump(correct ? s.falseRejects : s.trueRejects, run.failedGate ?? "error");
    if (!correct && run.accepted) s.falseAccepts.push(`${name}${e.flaw ? ` (${e.flaw})` : ""}`);
    if (!correct && e.flaw) {
      const f = (s.byFlaw[e.flaw] ??= { wrong: 0, caught: 0 });
      f.wrong++;
      if (!run.accepted) f.caught++;
    }
  }
  s.gates = agreement(first);
  s.passAll = agreement(all);
  return s;
}

/**
 * T-95: the acceptance rule for every gate change (decision 0092, research
 * change 2), executable: every correct attempt gets through (recall 100%) and
 * at least 95% of accepted attempts are correct. Null-safe: no attempts never passes.
 */
export const BAR = { recall: 1, precision: 0.95 } as const;
export function barProblems(s: Pick<SetScore, "gates" | "notReplayed">): string[] {
  const p: string[] = [];
  if (s.gates.recall === null || s.gates.recall < BAR.recall) p.push(`recall ${pct(s.gates.recall)} (bar 100%: every correct change must pass)`);
  if (s.gates.precision === null || s.gates.precision < BAR.precision) p.push(`precision ${pct(s.gates.precision)} (bar 95%)`);
  if (s.notReplayed.length) p.push(`${s.notReplayed.length} attempt(s) not replayed`);
  return p;
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
const counts = (m: Record<string, number>) => Object.entries(m).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

export function setSummary(s: SetScore, title = "Wrong-change set: gates vs the hidden verifier ($0)"): string {
  return [
    `# ${title}`,
    "",
    "These are the set's numbers. The replay's own summary above compares with a \"before\" the set never had (every attempt starts as not gated): ignore its before column.",
    "",
    `- ${s.attempts} attempts replayed: ${s.correct} correct, ${s.wrong} wrong.`,
    `- **Precision ${pct(s.gates.precision)}, recall ${pct(s.gates.recall)}** (tp ${s.gates.tp}, fp ${s.gates.fp}, fn ${s.gates.fn}, tn ${s.gates.tn}). Bar for a gate change: recall up, precision at least 95%.`,
    s.flaky.length ? `- pass^k: precision ${pct(s.passAll.precision)}, recall ${pct(s.passAll.recall)}; flaky: ${s.flaky.join(", ")}.` : "- No flaky attempts (or one run each).",
    `- Correct attempts rejected at: ${counts(s.falseRejects)}. Wrong attempts rejected at: ${counts(s.trueRejects)}.`,
    `- Wrong attempts accepted: ${s.falseAccepts.join(", ") || "none"}.`,
    ...(s.notReplayed.length ? [`- Not replayed: ${s.notReplayed.join("; ")}.`] : []),
    "",
    "| Flaw | Wrong | Caught by the gates |",
    "|---|---|---|",
    ...FLAWS.map((f) => `| ${f} | ${s.byFlaw[f]?.wrong ?? 0} | ${s.byFlaw[f] ? `${s.byFlaw[f]!.caught} of ${s.byFlaw[f]!.wrong}` : "-"} |`),
    "",
  ].join("\n");
}

export function scoreSetRun(o: { run: string; replay: string; bar?: boolean; log?: (l: string) => void }): number {
  const log = o.log ?? ((l: string) => console.log(l));
  const mf = join(o.run, MANIFEST);
  const rf = join(o.replay, "replay.json");
  for (const f of [mf, rf]) if (!existsSync(f)) {
    process.stderr.write(`worker-eval wrong-set-score: ${f} is missing (run wrong-set, then replay)\n`);
    return 2;
  }
  const manifest = JSON.parse(readFileSync(mf, "utf8")) as SetManifest;
  const replay = JSON.parse(readFileSync(rf, "utf8")) as { rows: ReplayRow[] };
  const s = scoreSet(manifest, replay.rows);
  const md = setSummary(s);
  writeFileSync(join(o.replay, "set-summary.md"), md);
  writeFileSync(join(o.replay, "set-score.json"), JSON.stringify(s, null, 2) + "\n");
  log(md);
  if (o.bar) {
    const p = barProblems(s);
    log(p.length ? `BAR FAILED: ${p.join("; ")}.` : "BAR MET: recall 100%, precision at least 95%.");
    if (p.length) return 1;
  }
  return manifest.labelMismatches.length || s.notReplayed.length ? 1 : 0;
}
