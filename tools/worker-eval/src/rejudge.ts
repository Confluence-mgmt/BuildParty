// Reviewer-only replay: ask the current reviewer prompt about the evidence a
// sweep stored (bundle/reviewer-input.json + images), compare its verdicts
// with the hidden verifiers, no worker re-run. About $0.10 per bundle.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agreement, type Agreement } from "./metrics.ts";
import { appendSpend } from "./run.ts";

export interface Bundle {
  task: string;
  attempt: number;
  dir: string;
  verifierPass: boolean;
  originalPass: boolean;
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
      out.push({ task, attempt: Number(a.slice(8)), dir, verifierPass: v.pass === true, originalPass: orig.passes === true });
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

export async function rejudgeRun(runDir: string, docs = true): Promise<number> {
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("worker-eval rejudge: ANTHROPIC_API_KEY is not set (it calls the real reviewer).\n");
    return 2;
  }
  const { ClaudeReviewer, verdictPasses } = await import("./engine.ts");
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
  const cost = rows.reduce((s, r) => s + r.costUsd, 0);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  writeFileSync(join(runDir, `rejudge-${stamp}.json`), JSON.stringify({ ...c, costUsd: cost, rows }, null, 2) + "\n");
  const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
  console.log(`Reviewer vs verifier on ${rows.length} bundles: before precision ${pct(c.before.precision)} recall ${pct(c.before.recall)}; now precision ${pct(c.after.precision)} recall ${pct(c.after.recall)}; ${c.flipped} verdicts flipped; $${cost.toFixed(2)}.`);
  if (docs) appendSpend({ date: new Date().toISOString().slice(0, 10), suite: "reviewer-rejudge", task: "T-54", usd: cost, result: `${rows.length} bundles, precision ${pct(c.after.precision)}, recall ${pct(c.after.recall)}` });
  return 0;
}
