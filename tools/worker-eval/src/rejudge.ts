// Reviewer-only replay: ask the current reviewer prompt about the evidence a
// sweep stored (bundle/reviewer-input.json + images), compare its verdicts
// with the hidden verifiers, no worker re-run. About $0.10 per bundle.
// T-54c: where an attempt also has the gates' own evidence bundle
// (attempt-n/gates/bundle.json, written since PR 97), the code-first verdict
// re-judges it too, and both reviewers' agreement is reported side by side.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agreement, type Agreement } from "./metrics.ts";
import { appendSpend } from "./run.ts";

export interface Bundle {
  task: string;
  attempt: number;
  dir: string;
  verifierPass: boolean;
  originalPass: boolean;
  /** attempt-n/gates/bundle.json, when the gates stored one (code-first input). */
  gatesBundle?: string;
}

/** Every attempt bundle in a sweep folder that reached the reviewer and has a verifier verdict. */
export function findBundles(runDir: string): Bundle[] {
  const out: Bundle[] = [];
  for (const task of readdirSync(runDir).sort()) {
    const h = join(runDir, task, "harness");
    if (!existsSync(h) || !statSync(h).isDirectory()) continue;
    for (const a of readdirSync(h).filter((n) => /^attempt-\d+$/.test(n)).sort()) {
      const dir = join(h, a, "bundle");
      const input = join(dir, "reviewer-input.json");
      const ver = join(dir, "verifier", "verifier.json");
      if (!existsSync(input) || !existsSync(ver)) continue;
      const v = JSON.parse(readFileSync(ver, "utf8"));
      const orig = JSON.parse(readFileSync(join(dir, "reviewer-verdict.json"), "utf8"));
      const gb = join(h, a, "gates", "bundle.json");
      out.push({ task, attempt: Number(a.slice(8)), dir, verifierPass: v.pass === true, originalPass: orig.passes === true, ...(existsSync(gb) ? { gatesBundle: gb } : {}) });
    }
  }
  return out;
}

export interface Rejudged extends Bundle {
  pass: boolean;
  costUsd: number;
}

export function compare(rows: Rejudged[]): { before: Agreement; after: Agreement; flipped: number } {
  return {
    before: agreement(rows.map((r) => ({ predicted: r.originalPass, actual: r.verifierPass }))),
    after: agreement(rows.map((r) => ({ predicted: r.pass, actual: r.verifierPass }))),
    flipped: rows.filter((r) => r.pass !== r.originalPass).length,
  };
}

export interface CodeFirstRow {
  task: string;
  attempt: number;
  verifierPass: boolean;
  pass: boolean;
  decidedBy: "code" | "reviewer";
  costUsd: number;
  reasons: string[];
  notes: string[];
  /** No verdict (the judge failed, or the bundle would not load): left out of the agreement. */
  error?: string;
}

type CodeFirst = Pick<typeof import("./engine.ts"), "decide" | "loadBundle">;

/** T-54c: the code-first verdict on every bundle that has the gates' own evidence. */
export async function codeFirstRows(bundles: Bundle[], judge: import("./engine.ts").CodeFirstJudgeT, cf: CodeFirst): Promise<CodeFirstRow[]> {
  const rows: CodeFirstRow[] = [];
  for (const b of bundles) {
    if (!b.gatesBundle) continue;
    const base = { task: b.task, attempt: b.attempt, verifierPass: b.verifierPass };
    let loaded;
    try {
      loaded = cf.loadBundle(dirname(b.gatesBundle));
    } catch (e) {
      rows.push({ ...base, pass: false, decidedBy: "code", costUsd: 0, reasons: [], notes: [], error: `bundle did not load: ${(e as Error).message.slice(0, 200)}` });
      continue;
    }
    let v;
    try {
      v = await cf.decide(loaded.input, judge);
    } catch (e) {
      rows.push({ ...base, pass: false, decidedBy: "code", costUsd: 0, reasons: [], notes: [], error: `verdict failed: ${(e as Error).message.slice(0, 200)}` });
      continue;
    }
    const failed = !v.pass && v.decidedBy === "reviewer" && /^The reviewer gave no verdict/.test(v.reasons[0] ?? "");
    rows.push({ ...base, pass: v.pass, decidedBy: v.decidedBy, costUsd: v.usage.costUsd, reasons: v.reasons, notes: v.notes, ...(failed ? { error: v.reasons[0] } : {}) });
  }
  return rows;
}

export function codeFirstAgreement(rows: CodeFirstRow[]): Agreement {
  return agreement(rows.filter((r) => !r.error).map((r) => ({ predicted: r.pass, actual: r.verifierPass })));
}

export async function rejudgeRun(runDir: string, docs = true): Promise<number> {
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("worker-eval rejudge: ANTHROPIC_API_KEY is not set (it calls the real reviewer).\n");
    return 2;
  }
  const engine = await import("./engine.ts");
  const { ClaudeReviewer, verdictPasses } = engine;
  const reviewer = new ClaudeReviewer();
  const bundles = findBundles(runDir);
  if (!bundles.length) {
    process.stderr.write(`worker-eval rejudge: no reviewer bundles under ${runDir}\n`);
    return 1;
  }
  const rows: Rejudged[] = [];
  for (const b of bundles) {
    const input = JSON.parse(readFileSync(join(b.dir, "reviewer-input.json"), "utf8"));
    input.screenshots = input.screenshots.map((p: string) => join(b.dir, p));
    const r = await reviewer.review(input);
    rows.push({ ...b, pass: verdictPasses(r.verdict, input.acceptance), costUsd: r.usage.costUsd });
    console.log(`[rejudge] ${b.task} attempt ${b.attempt}: was ${b.originalPass ? "pass" : "fail"}, now ${verdictPasses(r.verdict, input.acceptance) ? "pass" : "fail"}, verifier ${b.verifierPass ? "pass" : "fail"}`);
  }
  const c = compare(rows);
  const cfRows = await codeFirstRows(bundles, new engine.CodeFirstJudge(), engine);
  for (const r of cfRows) console.log(`[rejudge code-first] ${r.task} attempt ${r.attempt}: ${r.error ? `no verdict (${r.error})` : `${r.pass ? "pass" : "fail"} (decided by ${r.decidedBy})`}, verifier ${r.verifierPass ? "pass" : "fail"}${r.pass || r.error ? "" : `: ${r.reasons[0] ?? ""}`}`);
  const cfErrors = cfRows.filter((r) => r.error).length;
  const cf = cfRows.length ? codeFirstAgreement(cfRows) : undefined;
  const cfCost = cfRows.reduce((s, r) => s + r.costUsd, 0);
  const cost = rows.reduce((s, r) => s + r.costUsd, 0) + cfCost;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  writeFileSync(join(runDir, `rejudge-${stamp}.json`), JSON.stringify({ ...c, codeFirst: cf, costUsd: cost, rows, codeFirstRows: cfRows }, null, 2) + "\n");
  const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
  console.log(`Reviewer vs verifier on ${rows.length} bundles: before precision ${pct(c.before.precision)} recall ${pct(c.before.recall)}; now precision ${pct(c.after.precision)} recall ${pct(c.after.recall)}; ${c.flipped} verdicts flipped; $${cost.toFixed(2)}.`);
  console.log(cf ? `Code-first verdict on ${cf.n} bundles: precision ${pct(cf.precision)} recall ${pct(cf.recall)}; ${cfRows.filter((r) => !r.error && r.decidedBy === "code").length} decided by code ($0); ${cfErrors} without a verdict, left out; $${cfCost.toFixed(2)}.` : "Code-first verdict: no gates/bundle.json in this sweep (it predates T-54c part 2).");
  const cfText = cf ? `; code-first precision ${pct(cf.precision)}, recall ${pct(cf.recall)}` : "";
  if (docs) appendSpend({ date: new Date().toISOString().slice(0, 10), suite: "reviewer-rejudge", task: "T-54/T-54c", usd: cost, result: `${rows.length} bundles, precision ${pct(c.after.precision)}, recall ${pct(c.after.recall)}${cfText}` });
  return 0;
}
