// T-95: the real reviewers on the wrong-change set (dry: a fake ask, fixed replay rows; no model, no Godot).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { recordReviewerInput, REVIEWER_INPUT, StoredReviewer } from "../src/replay.ts";
import { judgeSet, setJudgeRun, setJudgeSummary, type AskFn } from "../src/setjudge.ts";
import { MANIFEST, type SetManifest } from "../src/wrongset.ts";

const manifest: SetManifest = {
  version: 1,
  labelMismatches: [],
  entries: [
    { task: "t1", kind: "tuning", attempt: 1, slug: "reference", expect: "correct", verifierPass: true },
    { task: "t1", kind: "tuning", attempt: 2, slug: "wrong-value-x", expect: "wrong", flaw: "wrong-value", verifierPass: false },
    { task: "t2", kind: "ui", attempt: 1, slug: "reference", expect: "correct", verifierPass: true },
    { task: "t2", kind: "ui", attempt: 2, slug: "partial-y", expect: "wrong", flaw: "partial", verifierPass: false },
    { task: "t2", kind: "ui", attempt: 3, slug: "no-op-z", expect: "wrong", flaw: "no-op", verifierPass: false },
  ],
};
const run = (accepted: boolean, failedGate?: string) => ({ runs: [{ accepted, judgeAssumed: false, ...(failedGate ? { failedGate } : {}) }] });
const rows = [
  { task: "t1", attempt: 1, ...run(true) },
  { task: "t1", attempt: 2, ...run(true) },
  { task: "t2", attempt: 1, ...run(true) },
  { task: "t2", attempt: 2, ...run(true) },
  { task: "t2", attempt: 3, ...run(false, "playtest") },
];

// classic accepts everything; code-first rejects the wrong-value attempt only.
const ask: AskFn = async (who, dir) => ({ pass: who === "classic" || !dir.includes("t1/attempt-2"), costUsd: 0.1, reason: "fake" });

test("judgeSet: both reviewers on every code-accepted attempt; a code-gate reject costs nothing and stays a reject", async () => {
  const calls: string[] = [];
  const r = await judgeSet({ manifest, rows, replay: "/r", capUsd: 10, ask: async (w, d) => (calls.push(`${w} ${d}`), ask(w, d)) });
  assert.equal(calls.length, 8, "4 code-accepted attempts x 2 reviewers; the playtest reject is never asked");
  assert.ok(calls.every((c) => c.endsWith("/run-1")));
  assert.equal(r.costUsd.toFixed(2), "0.80");
  const c = r.scores.classic, f = r.scores["code-first"];
  assert.deepEqual([c.gates.tp, c.gates.fp, c.gates.fn, c.gates.tn], [2, 2, 0, 1]);
  assert.deepEqual([f.gates.tp, f.gates.fp, f.gates.fn, f.gates.tn], [2, 1, 0, 2]);
  assert.deepEqual(f.byFlaw["wrong-value"], { wrong: 1, caught: 1 });
  assert.deepEqual(c.byFlaw["no-op"], { wrong: 1, caught: 1 }, "caught by the code gates");
  assert.deepEqual(c.falseAccepts.sort(), ["t1/wrong-value-x (wrong-value)", "t2/partial-y (partial)"]);
  const md = setJudgeSummary(r);
  assert.match(md, /\| classic \| 4 \| 50% \| 100% \|/);
  assert.match(md, /\| code-first \| 4 \| 67% \| 100% \|/);
});

test("judgeSet: the dollar cap stops asking; unjudged attempts are left out of the score, not counted as rejects", async () => {
  const r = await judgeSet({ manifest, rows, replay: "/r", capUsd: 0.25, jobs: 1, estUsd: 0.1, ask });
  const asked = r.rows.flatMap((x) => Object.values(x.verdicts)).filter((v) => v && !("error" in v)).length;
  assert.equal(asked, 2, "0.1 each: a third call would cross 0.25, so it is never started");
  assert.ok(r.scores.classic.notJudged + r.scores["code-first"].notJudged === 8 - 2);
  assert.equal(r.scores.classic.judged + r.scores["code-first"].judged, 2);
  assert.ok(r.costUsd <= 0.25);
});

test("judgeSet: parallel jobs never overshoot the cap (calls in flight are reserved)", async () => {
  const slow: AskFn = async (w, d) => (await new Promise((res) => setTimeout(res, 5)), ask(w, d));
  for (const cap of [0.25, 0.35, 0.5]) {
    const r = await judgeSet({ manifest, rows, replay: "/r", capUsd: cap, jobs: 4, estUsd: 0.1, ask: slow });
    assert.ok(r.costUsd <= cap + 1e-9, `spent ${r.costUsd} of ${cap}`);
  }
  // A call dearer than the estimate raises it for the rest.
  let n = 0;
  const pricey: AskFn = async (w, d) => ({ ...(await ask(w, d)), costUsd: n++ === 0 ? 0.3 : 0.1 });
  const r = await judgeSet({ manifest, rows, replay: "/r", capUsd: 0.6, jobs: 1, estUsd: 0.1, ask: pricey });
  assert.ok(r.costUsd <= 0.6, `spent ${r.costUsd}`);
});

test("judgeSet: a judge that throws gives no verdict for that reviewer only", async () => {
  const r = await judgeSet({ manifest, rows, replay: "/r", capUsd: 10, ask: async (w, d) => { if (w === "classic") throw new Error("overloaded"); return ask(w, d); } });
  assert.equal(r.scores.classic.judged, 0);
  assert.equal(r.scores.classic.notJudged, 4);
  assert.equal(r.scores["code-first"].judged, 4);
});

test("setJudgeRun: refuses without the API key unless given an ask; writes json, summary and no spend row with docs off", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-setjudge-"));
  const set = join(dir, "set"), rep = join(dir, "rep");
  mkdirSync(set);
  mkdirSync(rep);
  writeFileSync(join(set, MANIFEST), JSON.stringify(manifest));
  writeFileSync(join(rep, "replay.json"), JSON.stringify({ rows }));
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    assert.equal(await setJudgeRun({ run: set, replay: rep, log: () => {} }), 2);
  } finally {
    if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
  }
  const summary = join(dir, "summary.md");
  writeFileSync(summary, "# set\n");
  const lines: string[] = [];
  assert.equal(await setJudgeRun({ run: set, replay: rep, ask, docs: false, summary, log: (l) => lines.push(l) }), 0);
  assert.match(readFileSync(summary, "utf8"), /^# set\n[\s\S]*the real reviewers/);
  assert.ok(lines.filter((l) => l.startsWith("SETJUDGE ")).length === 5, "one machine-readable row per attempt in the log");
  JSON.parse(readFileSync(join(rep, "set-judge.json"), "utf8"));
});

test("replay --record: the stored reviewer writes the exact classic input, images beside it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-record-"));
  const img = join(dir, "shot.png");
  writeFileSync(img, "png");
  const r = new StoredReviewer(true);
  r.recordDir = join(dir, "rec");
  await r.review({ task: "t", acceptance: ["a"], screenshots: [img], playtest: "p", runLog: "" });
  const saved = JSON.parse(readFileSync(join(dir, "rec", REVIEWER_INPUT), "utf8"));
  assert.deepEqual(saved.screenshots, ["images/01-shot.png"]);
  assert.equal(readFileSync(join(dir, "rec", saved.screenshots[0]), "utf8"), "png");
  recordReviewerInput(join(dir, "rec2"), { task: "t", acceptance: [], screenshots: [join(dir, "missing.png")], playtest: "", runLog: "" });
});
