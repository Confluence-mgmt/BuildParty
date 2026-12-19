// T-95 step 1: the REAL reviewers on the wrong-change set (T-92). The $0
// replay (`replay --reviewer classic --record`) runs the code gates and stores,
// for every attempt that reached the reviewer step, both the classic
// reviewer's input (reviewer/reviewer-input.json + images) and the code-first
// evidence bundle (bundle.json, written by the pipeline on every run). This
// command then asks the real classic reviewer and the real code-first judge
// about the same evidence, with a dollar cap, and scores each against the
// verifier labels: precision, recall and catches per flaw kind.
//
//   worker-eval set-judge --run <set dir> --replay <replay dir> [--max-usd 5] [--summary file]
//   make worker-eval TASKS=wrong-set MAX_USD=5      (the worker-eval workflow, which has the API key)
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Usage, Verdict } from "../../../server/harness/src/types.ts";
import type { ReviewerInput } from "../../../server/gates/src/types.ts";
import { FLAWS, type Flaw } from "./attempts.ts";
import { agreement, type Agreement } from "./metrics.ts";
import { REVIEWER_INPUT, type ReplayRow } from "./replay.ts";
import { appendSpend } from "./run.ts";
import { MANIFEST, type SetEntry, type SetManifest } from "./wrongset.ts";

export const REVIEWERS = ["classic", "code-first"] as const;
export type ReviewerName = (typeof REVIEWERS)[number];

/** One reviewer call on one stored attempt: did it pass, and what did it cost. */
export type AskFn = (who: ReviewerName, runDir: string) => Promise<{ pass: boolean; costUsd: number; reason: string }>;

export interface JudgedRow {
  task: string;
  slug: string;
  attempt: number;
  correct: boolean;
  flaw?: Flaw;
  /** The code gates' verdict in the replay (the reviewer step was answered "pass" there). */
  codeGates: "accept" | "reject";
  codeGate?: string;
  /** Per reviewer: accept/reject, or why there is no verdict (cap reached, judge failed). */
  verdicts: Partial<Record<ReviewerName, { pass: boolean; costUsd: number; reason: string } | { error: string }>>;
}

export interface ReviewerScore {
  /** Full gates (code gates, then this reviewer) vs the verifier, on the attempts this reviewer judged. */
  gates: Agreement;
  judged: number;
  notJudged: number;
  byFlaw: Partial<Record<Flaw, { wrong: number; caught: number }>>;
  falseAccepts: string[];
  falseRejects: string[];
  costUsd: number;
}

export interface SetJudgeResult {
  rows: JudgedRow[];
  scores: Record<ReviewerName, ReviewerScore>;
  costUsd: number;
  capUsd: number;
}

/** Stable spread order (so a dollar cap cuts across tasks and flaws, not the alphabet's tail). */
const order = (e: SetEntry) => createHash("sha256").update(`${e.task}/${e.slug}`).digest("hex");

/** Pure but for `ask`: judge every attempt that reached the reviewer step, both reviewers in turn, until the cap. */
export async function judgeSet(o: { manifest: SetManifest; rows: Pick<ReplayRow, "task" | "attempt" | "runs">[]; replay: string; ask: AskFn; capUsd: number; jobs?: number; estUsd?: number; log?: (l: string) => void }): Promise<SetJudgeResult> {
  const log = o.log ?? (() => {});
  const out: JudgedRow[] = [];
  for (const e of [...o.manifest.entries].sort((a, b) => order(a).localeCompare(order(b)))) {
    const r = o.rows.find((x) => x.task === e.task && x.attempt === e.attempt);
    const run = r?.runs?.[0];
    if (e.verifierPass === undefined || !run) continue;
    out.push({
      task: e.task, slug: e.slug, attempt: e.attempt, correct: e.verifierPass, ...(e.flaw ? { flaw: e.flaw } : {}),
      codeGates: run.accepted ? "accept" : "reject", ...(run.failedGate ? { codeGate: run.failedGate } : {}), verdicts: {},
    });
  }
  let spent = 0;
  // A call is only started when the spend so far, the calls in flight and this
  // one (each counted at the dearest call seen yet) stay within the cap, so
  // parallel jobs cannot overshoot it the way run 50447009851 did ($5.17 of 5).
  let reserved = 0;
  let inFlight = 0;
  let est = o.estUsd ?? 0.25; // above any single reviewer call in run 50447009851 (classic averaged $0.09)
  const queue = out.filter((r) => r.codeGates === "accept");
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.jobs ?? 4, queue.length)) }, async () => {
    while (next < queue.length) {
      const row = queue[next++];
      const dir = join(o.replay, "gates", row.task, `attempt-${row.attempt}`, "run-1");
      for (const who of REVIEWERS) {
        while (inFlight > 0 && spent + reserved + est > o.capUsd) await new Promise((r) => setTimeout(r, 50));
        if (spent + reserved + est > o.capUsd) {
          row.verdicts[who] = { error: `cap $${o.capUsd} reached` };
          continue;
        }
        const hold = est;
        reserved += hold;
        inFlight++;
        try {
          const v = await o.ask(who, dir).finally(() => {
            reserved -= hold;
            if (--inFlight === 0) reserved = 0;
          });
          spent += v.costUsd;
          est = Math.max(est, v.costUsd);
          row.verdicts[who] = v;
          log(`[set-judge] ${row.task}/${row.slug} ${who}: ${v.pass ? "pass" : "fail"}, verifier ${row.correct ? "pass" : "fail"} ($${v.costUsd.toFixed(3)})${v.pass ? "" : `: ${v.reason.replace(/\s+/g, " ").slice(0, 200)}`}`);
        } catch (err) {
          row.verdicts[who] = { error: (err as Error).message.replace(/\s+/g, " ").slice(0, 200) };
          log(`[set-judge] ${row.task}/${row.slug} ${who}: no verdict (${(row.verdicts[who] as { error: string }).error})`);
        }
      }
    }
  }));
  const scores = Object.fromEntries(REVIEWERS.map((who) => [who, scoreReviewer(out, who)])) as Record<ReviewerName, ReviewerScore>;
  return { rows: out, scores, costUsd: spent, capUsd: o.capUsd };
}

/** The full gates with this reviewer: a code-gate reject stays a reject ($0); otherwise the reviewer decides. */
export function scoreReviewer(rows: JudgedRow[], who: ReviewerName): ReviewerScore {
  const pairs: { predicted: boolean; actual: boolean }[] = [];
  const s: ReviewerScore = { gates: agreement([]), judged: 0, notJudged: 0, byFlaw: {}, falseAccepts: [], falseRejects: [], costUsd: 0 };
  for (const r of rows) {
    let accepted: boolean;
    if (r.codeGates === "reject") accepted = false;
    else {
      const v = r.verdicts[who];
      if (!v || "error" in v) {
        s.notJudged++;
        continue;
      }
      s.judged++;
      s.costUsd += v.costUsd;
      accepted = v.pass;
    }
    pairs.push({ predicted: accepted, actual: r.correct });
    const name = `${r.task}/${r.slug}`;
    if (accepted && !r.correct) s.falseAccepts.push(`${name}${r.flaw ? ` (${r.flaw})` : ""}`);
    if (!accepted && r.correct) s.falseRejects.push(name);
    if (!r.correct && r.flaw) {
      const f = (s.byFlaw[r.flaw] ??= { wrong: 0, caught: 0 });
      f.wrong++;
      if (!accepted) f.caught++;
    }
  }
  s.gates = agreement(pairs);
  return s;
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

export function setJudgeSummary(r: SetJudgeResult): string {
  const lines = [
    "# Wrong-change set: the real reviewers (T-95)",
    "",
    `Code gates from the $0 replay, then each real reviewer on the same stored evidence. Spent $${r.costUsd.toFixed(2)} of a $${r.capUsd} cap.`,
    "",
    "| Reviewer | Judged | Precision | Recall | tp / fp / fn / tn | Cost |",
    "|---|---|---|---|---|---|",
    ...REVIEWERS.map((w) => {
      const s = r.scores[w];
      return `| ${w} | ${s.judged}${s.notJudged ? ` (${s.notJudged} not)` : ""} | ${pct(s.gates.precision)} | ${pct(s.gates.recall)} | ${s.gates.tp} / ${s.gates.fp} / ${s.gates.fn} / ${s.gates.tn} | $${s.costUsd.toFixed(2)} |`;
    }),
    "",
    `| Flaw | ${REVIEWERS.map((w) => `Caught by ${w}`).join(" | ")} |`,
    `|---|${REVIEWERS.map(() => "---|").join("")}`,
    ...FLAWS.map((f) => `| ${f} | ${REVIEWERS.map((w) => { const b = r.scores[w].byFlaw[f]; return b ? `${b.caught} of ${b.wrong}` : "-"; }).join(" | ")} |`),
    "",
    ...REVIEWERS.flatMap((w) => [
      `- ${w}: wrong accepted: ${r.scores[w].falseAccepts.join(", ") || "none"}.`,
      `- ${w}: correct rejected: ${r.scores[w].falseRejects.join(", ") || "none"}.`,
    ]),
    "",
  ];
  return lines.join("\n");
}

/** The real reviewers on a replay folder's recorded evidence (engine.ts: the gates' own classes). */
export async function realAsk(): Promise<AskFn> {
  const engine = await import("./engine.ts");
  const reviewer = new engine.ClaudeReviewer();
  const judge = new engine.CodeFirstJudge();
  return async (who, dir) => {
    if (who === "classic") {
      const f = join(dir, "reviewer", REVIEWER_INPUT);
      if (!existsSync(f)) throw new Error(`no recorded reviewer input (${f})`);
      const input = JSON.parse(readFileSync(f, "utf8")) as ReviewerInput;
      input.screenshots = input.screenshots.map((p) => join(dir, "reviewer", p));
      const res: { verdict: Verdict; usage: Usage } = await reviewer.review(input);
      const pass = engine.verdictPasses(res.verdict, input.acceptance);
      return { pass, costUsd: res.usage.costUsd, reason: res.verdict.reasons.join(" ") || res.verdict.criteria.filter((c) => !c.pass).map((c) => `${c.criterion}: ${c.reason}`).join("; ") };
    }
    if (!existsSync(join(dir, "bundle.json"))) throw new Error(`no evidence bundle (${dir}/bundle.json)`);
    const b = engine.loadBundle(dir);
    const v = await engine.decide(b.input, judge);
    const pass = engine.verdictPasses(v, b.input.acceptance.map((a) => (typeof a === "string" ? a : a.text)));
    return { pass, costUsd: v.usage.costUsd, reason: [...v.reasons, ...v.notes.map((n) => `note: ${n}`)].join(" ") };
  };
}

export async function setJudgeRun(o: { run: string; replay: string; capUsd?: number; summary?: string; docs?: boolean; ask?: AskFn; log?: (l: string) => void }): Promise<number> {
  const log = o.log ?? ((l: string) => console.log(l));
  if (!o.ask && !process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("worker-eval set-judge: ANTHROPIC_API_KEY is not set (it calls the real reviewers).\n");
    return 2;
  }
  const mf = join(o.run, MANIFEST);
  const rf = join(o.replay, "replay.json");
  for (const f of [mf, rf]) if (!existsSync(f)) {
    process.stderr.write(`worker-eval set-judge: ${f} is missing (run wrong-set, then replay --reviewer classic --record)\n`);
    return 2;
  }
  const manifest = JSON.parse(readFileSync(mf, "utf8")) as SetManifest;
  const replay = JSON.parse(readFileSync(rf, "utf8")) as { rows: ReplayRow[] };
  const capUsd = o.capUsd ?? 5;
  const res = await judgeSet({ manifest, rows: replay.rows, replay: o.replay, ask: o.ask ?? (await realAsk()), capUsd, log });
  const md = setJudgeSummary(res);
  writeFileSync(join(o.replay, "set-judge.json"), JSON.stringify(res, null, 2) + "\n");
  writeFileSync(join(o.replay, "set-judge.md"), md);
  if (o.summary) appendFileSync(o.summary, `\n${md}`);
  log(md);
  // Machine-readable rows for the job log (the blob host that serves artifacts is not reachable from every sandbox).
  for (const r of res.rows) log(`SETJUDGE ${JSON.stringify(r)}`);
  if (o.docs !== false && res.costUsd > 0) {
    const c = res.scores.classic.gates, f = res.scores["code-first"].gates;
    appendSpend({
      date: new Date().toISOString().slice(0, 10), suite: "set-judge (wrong-change set, real reviewers)", task: "T-95", usd: res.costUsd,
      result: `classic precision ${pct(c.precision)} recall ${pct(c.recall)}; code-first precision ${pct(f.precision)} recall ${pct(f.recall)}`,
    });
  }
  return 0;
}
