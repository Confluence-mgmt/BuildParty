// T-54c: the code-first verdict. Hard facts are decided by code before the
// reviewer; the reviewer judges each criterion against evidence ids; must and
// should tiers; the look is a score with a floor only for gross violations.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildRubric, fontClassOf } from "../src/rubric.ts";
import { buildJudgeRequest, collectEvidence, decide, type Judge, type JudgeOutput, type JudgeRequest, type VerdictInput } from "../src/verdict.ts";
import { verdictPasses } from "../../harness/src/harness.ts";
import { bands, writeFrame } from "./frames.ts";

const BIBLE = `# Style bible\n\nMood: muted, calm, night. Chunky pixel font for all text.\n\nPalette:\n- #1c2138 night navy\n- #ff8c1a ember orange\n- #e6e6e6 soft grey\n`;
const dir = mkdtempSync(join(tmpdir(), "bp-verdict-"));
const frame = (name: string, spec: [string, number][]) => writeFrame(join(dir, `${name}.png`), bands(spec));
const ON = frame("on", [["#1c2138", 70], ["#ff8c1a", 20], ["#e6e6e6", 10]]);
const NEAR = frame("near", [["#222844", 70], ["#f27a1e", 20], ["#dcd8d0", 10]]);
const MID = frame("mid", [["#3a4a7a", 60], ["#ffd000", 30], ["#a0a0a0", 10]]);
const NEON = frame("neon", [["#ff1494", 75], ["#ff00ff", 25]]);
const BLANK = frame("blank", [["#000000", 1]]);

function input(over: Partial<VerdictInput> = {}): VerdictInput {
  return {
    task: "add a double jump",
    acceptance: [{ text: "The player jumps a second time in mid-air", evidence: ["demo:second jump rises"] }, "The jump shows on screen"],
    styleBible: BIBLE,
    frames: [
      { path: ON, label: "top of the second jump", source: "demo" },
      { path: ON, label: "random play 1", source: "play" },
    ],
    demo: { results: [{ label: "second jump rises", ok: true, detail: "y moved -140 (want < -100)" }] },
    errors: [],
    ...over,
  };
}

class MockJudge implements Judge {
  calls: JudgeRequest[] = [];
  constructor(private out: (r: JudgeRequest) => JudgeOutput) {}
  async judge(req: JudgeRequest) {
    this.calls.push(req);
    return { output: this.out(req), usage: { costUsd: 0.1, turns: 1 } };
  }
}

/** Every criterion met, citing its mapped evidence (or the first frame). */
const allMet = (look = 0.8) =>
  new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: c.evidence.length ? c.evidence : ["F1"], reason: "seen" })),
    look: { score: look, gross: false, reason: "in the spirit of the bible" },
    font: { matches: true, reason: "pixel font" },
  }));

test("rubric: criteria are must by default, should when marked, and map evidence refs to ids", () => {
  const r = buildRubric({
    acceptance: [{ text: "A", evidence: ["demo:second jump rises", "shot:top of the second jump"] }, { text: "B", tier: "should" }, "(should) C has a sparkle"],
    styleBible: BIBLE,
    evidence: collectEvidence(input()),
  });
  assert.deepEqual(r.criteria.map((c) => [c.id, c.tier]), [["C1", "must"], ["C2", "should"], ["C3", "should"]]);
  assert.equal(r.criteria[2].text, "C has a sparkle");
  assert.deepEqual(r.criteria[0].evidence, ["D1", "F1"]);
  assert.ok(r.checks.some((c) => c.kind === "palette" && c.tier === "should"));
  assert.ok(r.checks.some((c) => c.kind === "font" && c.tier === "should" && c.detail.includes("pixel")));
  assert.ok(r.checks.filter((c) => ["errors", "blank", "demo"].includes(c.kind)).every((c) => c.tier === "must" && c.by === "code"));
});

test("font classes, not faces", () => {
  assert.equal(fontClassOf("Text in a chunky pixel font"), "pixel");
  assert.equal(fontClassOf("Use Press Start 2P for the HUD"), "pixel");
  assert.equal(fontClassOf("A friendly rounded sans-serif"), "sans");
  assert.equal(fontClassOf("Old storybook serif titles"), "serif");
  assert.equal(fontClassOf("No fonts mentioned"), undefined);
});

test("a passing change: per-criterion verdicts tied to evidence ids, and the harness accepts it", async () => {
  const judge = allMet();
  const v = await decide(input(), judge);
  assert.equal(judge.calls.length, 1);
  assert.equal(v.pass, true, v.reasons.join(" "));
  assert.equal(v.decidedBy, "reviewer");
  assert.equal(v.criteria.length, 2);
  assert.deepEqual(v.criteria[0].evidence, ["D1"]);
  assert.ok(verdictPasses(v, ["The player jumps a second time in mid-air", "The jump shows on screen"]));
  // The request names each evidence item by id and keeps the demo result measured by code.
  const text = JSON.stringify(judge.calls[0].evidence);
  assert.match(text, /"id":"D1"/);
  assert.match(text, /"id":"F2"/);
});

test("a hard-fact failure short-circuits before the reviewer runs", async () => {
  const cases: [string, Partial<VerdictInput>, RegExp][] = [
    ["failed demo expectation", { demo: { results: [{ label: "second jump rises", ok: false, detail: "y moved -60 (want < -100)" }] } }, /demo/i],
    ["error lines", { errors: ["SCRIPT ERROR: Invalid call. Nonexistent function 'jump2'"] }, /error/i],
    ["blank frames", { frames: [{ path: BLANK, label: "a", source: "play" }, { path: BLANK, label: "b", source: "play" }] }, /blank/i],
    ["gross palette violation (neon pink)", { frames: [{ path: NEON, label: "a", source: "play" }] }, /palette/i],
    ["demo passes on the base game (mutant)", { mutant: { baseAllPass: true, handsOffSame: false } }, /without your change/i],
    ["demo equals hands-off replay", { mutant: { baseAllPass: false, handsOffSame: true } }, /no input/i],
  ];
  for (const [name, over, why] of cases) {
    const judge = allMet();
    const v = await decide(input(over), judge);
    assert.equal(v.pass, false, name);
    assert.equal(judge.calls.length, 0, `${name}: reviewer must not run`);
    assert.equal(v.decidedBy, "code", name);
    assert.match(v.reasons.join(" "), why, name);
    assert.equal(v.usage.costUsd, 0, name);
    assert.equal(verdictPasses(v, ["The player jumps a second time in mid-air", "The jump shows on screen"]), false, name);
  }
});

test("palette near the bible passes; a drift between near and gross is a note, not a reject", async () => {
  const near = await decide(input({ frames: [{ path: NEAR, label: "a", source: "play" }] }), allMet());
  assert.equal(near.pass, true);
  assert.equal(near.notes.filter((n) => /palette/i.test(n)).length, 0);
  const mid = await decide(input({ frames: [{ path: MID, label: "a", source: "play" }] }), allMet());
  assert.equal(mid.pass, true, mid.reasons.join(" "));
  assert.ok(mid.notes.some((n) => /palette/i.test(n)), mid.notes.join(" | "));
});

test("a must criterion not met fails; a should criterion not met is a note", async () => {
  const miss = (id: string) =>
    new MockJudge((r) => ({
      criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: c.id !== id, evidence: ["F1"], reason: c.id === id ? "not visible in any frame" : "seen" })),
      look: { score: 0.7, gross: false, reason: "fine" },
    }));
  const must = await decide(input(), miss("C2"));
  assert.equal(must.pass, false);
  assert.match(must.reasons.join(" "), /not visible/);
  const should = await decide(input({ acceptance: ["The player jumps a second time in mid-air", { text: "Dust puffs on landing", tier: "should" }] }), miss("C2"));
  assert.equal(should.pass, true, should.reasons.join(" "));
  assert.ok(should.notes.some((n) => n.includes("Dust puffs")));
  assert.ok(verdictPasses(should, ["The player jumps a second time in mid-air", "Dust puffs on landing"]));
});

test("a met claim without valid evidence ids does not count", async () => {
  const judge = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: c.id === "C1" ? ["F9"] : ["F1"], reason: "trust me" })),
    look: { score: 0.8, gross: false, reason: "ok" },
  }));
  const v = await decide(input(), judge);
  assert.equal(v.pass, false);
  assert.match(v.reasons.join(" "), /evidence/i);
  // A criterion mapped to a demo expectation must cite that expectation, not just any frame.
  const judge2 = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: ["F2"], reason: "seen in random play" })),
    look: { score: 0.8, gross: false, reason: "ok" },
  }));
  assert.equal((await decide(input(), judge2)).pass, false);
});

test("a missing or invented criterion verdict fails closed", async () => {
  const judge = new MockJudge(() => ({ criteria: [{ id: "C1", met: true, evidence: ["D1"], reason: "ok" }, { id: "C7", met: true, evidence: ["F1"], reason: "?" }], look: { score: 0.8, gross: false, reason: "ok" } }));
  const v = await decide(input(), judge);
  assert.equal(v.pass, false);
  assert.match(v.reasons.join(" "), /no verdict/i);
});

test("the look is a score: low but not gross passes with a note; under the floor or gross fails", async () => {
  const low = await decide(input(), allMet(0.4));
  assert.equal(low.pass, true);
  assert.ok(low.notes.some((n) => /look/i.test(n)));
  assert.equal((await decide(input(), allMet(0.1))).pass, false);
  const gross = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: c.evidence.length ? c.evidence : ["F1"], reason: "seen" })),
    look: { score: 0.5, gross: true, reason: "everything is neon against a muted bible" },
  }));
  const g = await decide(input(), gross);
  assert.equal(g.pass, false);
  assert.match(g.reasons.join(" "), /neon/);
});

test("a font of another class is a note, never a reject", async () => {
  const judge = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: c.evidence.length ? c.evidence : ["F1"], reason: "seen" })),
    look: { score: 0.7, gross: false, reason: "ok" },
    font: { matches: false, reason: "smooth sans-serif HUD text, the bible asks for a pixel font" },
  }));
  const v = await decide(input(), judge);
  assert.equal(v.pass, true);
  assert.ok(v.notes.some((n) => /font/i.test(n)));
});

test("the reviewer prompt asks only what code can't decide", () => {
  const req = buildJudgeRequest(input(), buildRubric({ acceptance: input().acceptance, styleBible: BIBLE, evidence: collectEvidence(input()) }));
  const text = req.text;
  assert.match(text, /C1 \[must\]/);
  assert.match(text, /D1/);
  assert.match(text, /already checked by code/i);
  assert.doesNotMatch(req.system, /exact (hex|colou?r)/i);
});

test("evidence refs that match nothing fail by code, also when another ref matched", async () => {
  const cases: (string | { text: string; evidence: string[] })[][] = [
    [{ text: "The GUT door test passes", evidence: ["test:gut door test"] }],
    [{ text: "The door opens and stays open", evidence: ["demo:second jump rises", "demo:door stays open"] }],
  ];
  for (const acceptance of cases) {
    const judge = allMet();
    const v = await decide(input({ acceptance }), judge);
    assert.equal(v.pass, false, JSON.stringify(acceptance));
    assert.equal(judge.calls.length, 0);
    assert.match(v.reasons.join(" "), /does not exist/);
  }
  // A test: ref matches only findings that name it.
  const withFindings = collectEvidence(input({ findings: ["GUT gut door test: 3 passed", "GUT coin test: 1 passed"] }));
  assert.deepEqual(buildRubric({ acceptance: cases[0], evidence: withFindings }).criteria[0].evidence, ["T1"]);
  const r = buildRubric({ acceptance: cases[0], evidence: collectEvidence(input()) });
  assert.deepEqual(r.criteria[0].unmatched, ["test:gut door test"]);
});

test("unreadable or missing frames are a failed check, not a crash; sheet-only frames skip the blank check", async () => {
  const bad = join(dir, "bad.png");
  (await import("node:fs")).writeFileSync(bad, "not a png");
  const v = await decide(input({ frames: [{ path: bad, label: "broken", source: "play" }, { path: join(dir, "nope.png"), label: "gone", source: "play" }, { path: ON, label: "ok", source: "play" }] }), allMet());
  assert.equal(v.pass, false);
  assert.match(v.reasons.join(" "), /could not be read.*broken.*gone/);
  const sheets = await decide(input({ frames: [{ path: ON, label: "sheet", source: "sheet" }] }), allMet());
  assert.equal(sheets.checks.find((c) => c.kind === "blank")!.ok, true);
});

// T-54b fix: under demoEvidence a failing worker demo is a note, not a hard fact; the judge decides.
test("a failed worker demo marked notProof reaches the judge (should tier), and the judge still decides", async () => {
  const demo = { results: [{ label: "second jump rises", ok: false, detail: "y moved -60 (want < -100)" }], notProof: true };
  const j = allMet();
  const v = await decide(input({ demo }), j);
  assert.equal(v.decidedBy, "reviewer", "not rejected by code first");
  assert.equal(j.calls.length, 1);
  assert.ok(v.checks.some((c) => c.kind === "demo" && c.tier === "should" && !c.ok));
  const strict = await decide(input({ demo: { results: demo.results } }), allMet());
  assert.equal(strict.decidedBy, "code", "without notProof it is still a hard fact");
});

test("judge request under notProof: says the demo is not proof, marks D lines, and D ids alone can't meet a criterion", async () => {
  const demo = { results: [{ label: "second jump rises", ok: true, detail: "y moved -140 (want < -100)" }], notProof: true };
  const vin = input({ demo, mutant: { baseAllPass: true, handsOffSame: false } });
  const req = buildJudgeRequest(vin, buildRubric({ acceptance: vin.acceptance, styleBible: vin.styleBible, evidence: collectEvidence(vin), mutant: true }));
  assert.match(req.text, /input demo is NOT proof here/);
  assert.match(req.text, /D1 demo expectation "second jump rises": PASS.*\(worker-written, NOT proof\)/);
  // A judge citing only D1 for the demo-mapped criterion does not meet it.
  const onlyD = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: c.evidence.length ? c.evidence : ["F1"], reason: "seen" })),
    look: { score: 0.8, gross: false, reason: "ok" }, font: { matches: true, reason: "ok" },
  }));
  const v = await decide(vin, onlyD);
  assert.equal(v.pass, false);
  assert.match(v.reasons.join(" "), /without valid evidence ids/);
  // Citing a frame for it is judged on that frame.
  const withFrame = new MockJudge((r) => ({
    criteria: r.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: ["F1"], reason: "seen in the frame" })),
    look: { score: 0.8, gross: false, reason: "ok" }, font: { matches: true, reason: "ok" },
  }));
  assert.equal((await decide(vin, withFrame)).pass, true);
});
