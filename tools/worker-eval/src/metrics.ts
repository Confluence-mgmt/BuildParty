// Sweep numbers, pure (no Godot, no models): pass@1, worker solve rate, and
// how well our gates and reviewer agree with the hidden verifiers.
//
// Per attempt we know two verdicts: the gates' (accepted or which gate
// rejected it) and the hidden verifier's (pass or fail). Treat "the gates
// accept" as a prediction of "the verifier passes":
//   precision = accepted and correct / accepted   (does an accept mean it works?)
//   recall    = accepted and correct / correct    (do working changes get through?)
// The same over attempts that reached the reviewer gives the reviewer's own
// agreement (its verdict vs the verifier), which T-54c calibrates against.

export interface AttemptEval {
  attempt: number;
  /** The gates accepted it. */
  accepted: boolean;
  /** First gate that rejected it, when not accepted ("worker" when the worker stopped or changed nothing). */
  failedGate?: string;
  reason?: string;
  /** The reviewer gave a verdict (build and playtest passed). */
  reviewed: boolean;
  reviewerPass?: boolean;
  /** Hidden verifier on this attempt's copy. Undefined when it could not run. */
  verifierPass?: boolean;
  verifierReason?: string;
}

export interface TaskEval {
  id: string;
  base: string;
  kind: string;
  /** The harness ended "passed" (the gates accepted an attempt). */
  accepted: boolean;
  /** pass@1: accepted, and the accepted attempt passes the hidden verifier. */
  pass: boolean;
  /** The worker's last attempt passes the hidden verifier, whatever the gates said. */
  solved: boolean;
  costUsd: number;
  /** costUsd is the task's cap, not a meter reading (the harness threw part way). */
  costEstimated?: boolean;
  turns: number;
  seconds: number;
  attempts: AttemptEval[];
  failedGate?: string;
  reason?: string;
  error?: string;
}

export interface Agreement {
  /** Attempts compared. */
  n: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  /** null when there is nothing to divide by (no accepts, or no correct attempts). */
  precision: number | null;
  recall: number | null;
}

export interface SweepMetrics {
  tasks: number;
  pass1: number;
  solved: number;
  accepted: number;
  costUsd: number;
  turns: number;
  seconds: number;
  gates: Agreement;
  reviewer: Agreement;
  byKind: Record<string, { tasks: number; pass1: number }>;
  failedGates: Record<string, number>;
}

export function agreement(pairs: { predicted: boolean; actual: boolean }[]): Agreement {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const p of pairs) {
    if (p.predicted && p.actual) tp++;
    else if (p.predicted && !p.actual) fp++;
    else if (!p.predicted && p.actual) fn++;
    else tn++;
  }
  const div = (a: number, b: number) => (b === 0 ? null : round(a / b));
  return { n: pairs.length, tp, fp, fn, tn, precision: div(tp, tp + fp), recall: div(tp, tp + fn) };
}

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

export function sweepMetrics(tasks: TaskEval[]): SweepMetrics {
  const judged = tasks.flatMap((t) => t.attempts).filter((a) => a.verifierPass !== undefined);
  const byKind: SweepMetrics["byKind"] = {};
  const failedGates: Record<string, number> = {};
  for (const t of tasks) {
    const k = (byKind[t.kind] ??= { tasks: 0, pass1: 0 });
    k.tasks++;
    if (t.pass) k.pass1++;
    if (!t.accepted) failedGates[t.failedGate ?? "error"] = (failedGates[t.failedGate ?? "error"] ?? 0) + 1;
  }
  for (const k of Object.values(byKind)) k.pass1 = round(k.pass1 / k.tasks);
  const n = tasks.length || 1;
  return {
    tasks: tasks.length,
    pass1: round(tasks.filter((t) => t.pass).length / n),
    solved: round(tasks.filter((t) => t.solved).length / n),
    accepted: round(tasks.filter((t) => t.accepted).length / n),
    costUsd: round(tasks.reduce((s, t) => s + t.costUsd, 0), 2),
    turns: tasks.reduce((s, t) => s + t.turns, 0),
    seconds: Math.round(tasks.reduce((s, t) => s + t.seconds, 0)),
    gates: agreement(judged.map((a) => ({ predicted: a.accepted, actual: a.verifierPass! }))),
    reviewer: agreement(judged.filter((a) => a.reviewed && a.reviewerPass !== undefined).map((a) => ({ predicted: a.reviewerPass!, actual: a.verifierPass! }))),
    byKind,
    failedGates,
  };
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

/** One row for docs/worker-eval-results.md. */
export function resultsRow(m: SweepMetrics, info: { date: string; run: string; label: string; model: string; effort: string; commit: string }): string {
  return `| ${info.date} | ${info.run} | ${info.label} | ${info.model} / ${info.effort} | ${info.commit} | ${m.tasks} | **${pct(m.pass1)}** | ${pct(m.solved)} | ${pct(m.gates.precision)} / ${pct(m.gates.recall)} | ${pct(m.reviewer.precision)} / ${pct(m.reviewer.recall)} | $${m.costUsd.toFixed(2)} |`;
}

export const RESULTS_HEADER = [
  "| Date | Run | Label | Worker model / effort | Commit | Tasks | pass@1 | Solved (verifier, any gate verdict) | Gates precision / recall | Reviewer precision / recall | Cost |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
].join("\n");

/** The run's summary in plain words (summary.md in the run folder). */
export function summaryMarkdown(m: SweepMetrics, tasks: TaskEval[], title: string): string {
  const lines = [
    `# ${title}`,
    "",
    `- pass@1: **${pct(m.pass1)}** (${tasks.filter((t) => t.pass).length} of ${m.tasks}): the gates accepted it and the hidden verifier passed.`,
    `- Solved: ${pct(m.solved)}: the worker's last attempt passes the hidden verifier, whatever the gates said.`,
    `- Gates vs verifier, per attempt (${m.gates.n}): precision ${pct(m.gates.precision)}, recall ${pct(m.gates.recall)} (tp ${m.gates.tp}, fp ${m.gates.fp}, fn ${m.gates.fn}, tn ${m.gates.tn}).`,
    `- Reviewer vs verifier, attempts it judged (${m.reviewer.n}): precision ${pct(m.reviewer.precision)}, recall ${pct(m.reviewer.recall)}.`,
    `- Cost $${m.costUsd.toFixed(2)}, ${m.turns} turns, ${Math.round(m.seconds / 60)} min.` +
      (tasks.some((t) => t.costEstimated)
        ? ` Includes the cap of ${tasks.filter((t) => t.costEstimated).length} task(s) whose run threw (not metered).`
        : ""),
    `- Rejected at: ${Object.entries(m.failedGates).map(([g, n]) => `${g} ${n}`).join(", ") || "none"}.`,
    `- By kind: ${Object.entries(m.byKind).map(([k, v]) => `${k} ${pct(v.pass1)} of ${v.tasks}`).join(", ")}.`,
    "",
    "| Task | Base | Kind | pass@1 | Solved | Attempts | Failing gate and reason | Cost | Turns | Min |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...tasks.map((t) => `| ${t.id} | ${t.base} | ${t.kind} | ${t.pass ? "yes" : "no"} | ${t.solved ? "yes" : "no"} | ${t.attempts.length} | ${t.accepted ? "" : `${t.failedGate ?? "error"}: ${(t.reason ?? t.error ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 160)}`} | $${t.costUsd.toFixed(2)} | ${t.turns} | ${(t.seconds / 60).toFixed(1)} |`),
    "",
  ];
  return lines.join("\n");
}
