// T-54c: rejudge also scores the code-first verdict on the gates' own
// bundles (attempt-n/gates/bundle.json), dry with a recorded judge ($0).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RecordedJudge } from "../../../server/gates/src/rejudge.ts";
import { bands, writeFrame } from "../../../server/gates/tests/frames.ts";
import { decide, loadBundle } from "../src/engine.ts";
import { codeFirstAgreement, codeFirstRows, findBundles } from "../src/rejudge.ts";

const BIBLE = "Palette (use only these):\n- #1c2138 night navy\n- #ff8c1a ember orange\n- #e6e6e6 soft grey\n";

function attempt(run: string, task: string, n: number, opts: { colours: [string, number][]; verifier: boolean; gatesBundle?: boolean }): void {
  const a = join(run, task, "harness", `attempt-${n}`);
  mkdirSync(join(a, "bundle", "verifier"), { recursive: true });
  writeFileSync(join(a, "bundle", "reviewer-input.json"), JSON.stringify({ task: "t", acceptance: ["It works"], screenshots: [], playtest: "", runLog: "" }));
  writeFileSync(join(a, "bundle", "reviewer-verdict.json"), JSON.stringify({ passes: true }));
  writeFileSync(join(a, "bundle", "verifier", "verifier.json"), JSON.stringify({ pass: opts.verifier }));
  if (opts.gatesBundle === false) return;
  const g = join(a, "gates");
  mkdirSync(join(g, "playtest"), { recursive: true });
  writeFrame(join(g, "playtest", "shot-1.png"), bands(opts.colours));
  writeFileSync(join(g, "bundle.json"), JSON.stringify({
    version: 1, id: task, task: "t", acceptance: ["It works"], styleBible: BIBLE,
    frames: [{ file: "playtest/shot-1.png", label: "random play shot 1", source: "play" }], errors: [],
  }));
}

test("rejudge finds the gates' bundles and scores the code-first verdict against the verifier", async () => {
  const run = mkdtempSync(join(tmpdir(), "bp-eval-cf-"));
  attempt(run, "good", 1, { colours: [["#1c2138", 0.8], ["#ff8c1a", 0.2]], verifier: true });
  attempt(run, "neon", 1, { colours: [["#ff00cc", 0.7], ["#00ff66", 0.3]], verifier: false });
  attempt(run, "old", 1, { colours: [], verifier: true, gatesBundle: false });

  const bundles = findBundles(run);
  assert.deepEqual(bundles.map((b) => `${b.task}:${!!b.gatesBundle}`), ["good:true", "neon:true", "old:false"]);

  const judge = new RecordedJudge((req) => ({
    criteria: req.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: ["F1"], reason: "shown" })),
    look: { score: 0.8, gross: false, reason: "fits" },
  }));
  const rows = await codeFirstRows(bundles, judge, { decide, loadBundle });
  assert.deepEqual(rows.map((r) => `${r.task}:${r.pass}:${r.decidedBy}`), ["good:true:reviewer", "neon:false:code"]);
  assert.equal(judge.calls.length, 1, "the neon one was rejected by code, no model call");
  const a = codeFirstAgreement(rows);
  assert.deepEqual([a.tp, a.fp, a.fn, a.tn, a.precision, a.recall], [1, 0, 0, 1, 1, 1]);
});

test("a bundle that will not load or a judge without a verdict is reported and left out of the agreement", async () => {
  const run = mkdtempSync(join(tmpdir(), "bp-eval-cf-bad-"));
  attempt(run, "broken", 1, { colours: [["#1c2138", 1]], verifier: true });
  writeFileSync(join(run, "broken", "harness", "attempt-1", "gates", "bundle.json"), JSON.stringify({ version: 1 }));
  attempt(run, "nojudge", 1, { colours: [["#1c2138", 0.8], ["#ff8c1a", 0.2]], verifier: true });
  const judge = new RecordedJudge(() => {
    throw new Error("refused");
  });
  const rows = await codeFirstRows(findBundles(run), judge, { decide, loadBundle });
  assert.deepEqual(rows.map((r) => `${r.task}:${!!r.error}`), ["broken:true", "nojudge:true"]);
  assert.match(rows[0].error!, /bundle did not load/);
  assert.match(rows[1].error!, /^The reviewer gave no verdict/);
  assert.equal(codeFirstAgreement(rows).n, 0);
});
