// T-54c part 2: the gate pipeline with the code-first verdict (a recorded
// judge, no model call, $0). Hard facts reject before the judge runs; the
// evidence bundle is stored for re-judging whichever reviewer runs.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FakeChecks } from "../../harness/src/fake.ts";
import { codeFirstJudge, framesOf, verdictInputFor } from "../src/evidence.ts";
import { FakePlaytester, FakeReviewer } from "../src/fake.ts";
import { GatePipeline } from "../src/pipeline.ts";
import { findBundles, loadBundle, RecordedJudge } from "../src/rejudge.ts";
import type { PlaytestReport } from "../src/types.ts";
import type { JudgeOutput, JudgeRequest } from "../src/verdict.ts";
import { applyFixture, baseGame, FIXTURES } from "./fixtures.ts";
import { bands, writeFrame } from "./frames.ts";

const ON_PALETTE: [string, number][] = [["#1c2138", 0.8], ["#ff8c1a", 0.15], ["#e6e6e6", 0.05]];
const NEON: [string, number][] = [["#ff00cc", 0.7], ["#00ff66", 0.3]];

function report(out: string, opts: { colours?: [string, number][]; blank?: boolean; errors?: string[]; firstScreen?: boolean } = {}): PlaytestReport {
  mkdirSync(out, { recursive: true });
  const px = () => (opts.blank ? bands([["#000000", 1]]) : bands(opts.colours ?? ON_PALETTE));
  const shots = [writeFrame(join(out, "shot-1.png"), px()), writeFrame(join(out, "shot-2.png"), px())];
  const seq = writeFrame(join(out, "sequence.png"), px());
  return {
    ok: true, reason: "Played 10 s.", seconds: 10, frames: 300, errors: opts.errors ?? [], screenshots: shots, sequence: seq,
    firstScreen: opts.firstScreen, menuPresses: opts.firstScreen ? ["Play"] : undefined,
    probes: [{ name: "right", action: "ui_right", seconds: 1, moved: [120, 0], distance: 120 }],
    checks: [{ name: "no-crash", ok: true, detail: "Ran 10 s." }], logPath: join(out, "playtest.log"), logTail: "",
  };
}

const meetAll = (req: JudgeRequest): JudgeOutput => ({
  criteria: req.rubric.criteria.map((c) => ({ id: c.id, met: true, evidence: ["F1"], reason: "The frames show it." })),
  look: { score: 0.8, gross: false, reason: "Matches the bible." },
});

function setup(opts: Parameters<typeof report>[1] & { reply?: (r: JudgeRequest) => JudgeOutput } = {}) {
  const g = baseGame();
  const copy = applyFixture(g, FIXTURES[0], "change");
  const judge = new RecordedJudge(opts.reply ?? meetAll);
  const reviewer = new FakeReviewer();
  const pipeline = new GatePipeline({ build: new FakeChecks(), playtest: new FakePlaytester((_c, out) => report(out, opts)), reviewer, judge });
  const input = { task: "make it faster", acceptance: ["It is faster", "(should) a speed label shows"], gameDir: g.game, copyDir: copy, outDir: g.out, taskId: "P-01", mechanic: false };
  return { g, judge, reviewer, pipeline, input };
}

test("code-first: the judge decides what code can't, the classic reviewer never runs", async () => {
  const s = setup();
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, true, r.reason);
  assert.equal(s.judge.calls.length, 1);
  assert.equal(s.reviewer.calls.length, 0);
  assert.match(r.gates.find((x) => x.gate === "reviewer")!.reason, /code-first verdict/);
  assert.equal((r.verdict as { decidedBy?: string }).decidedBy, "reviewer");
  // The judge saw the style bible from the untouched game and the probe as evidence.
  assert.match(s.judge.calls[0].text, /night navy/);
  assert.ok(s.judge.calls[0].evidence.some((e) => e.kind === "probe" && /ui_right/.test(e.label)));
});

test("code-first: a gross palette violation is rejected by code, no model call", async () => {
  const s = setup({ colours: NEON });
  const r = await s.pipeline.run(s.input);
  assert.equal(r.accepted, false);
  assert.equal(r.failedGate, "reviewer");
  assert.equal(s.judge.calls.length, 0);
  assert.match(r.reason!, /^Rejected by measurement before the reviewer looked: Gross palette violation/);
  assert.match(r.feedback!, /Must fix:\n- palette:/);
  assert.equal(r.usage.costUsd, 0);
});

test("code-first: blank frames and error lines are rejected by code", async () => {
  for (const opts of [{ blank: true }, { errors: ["SCRIPT ERROR: Invalid call. Nonexistent function 'boost'"] }]) {
    const s = setup(opts);
    const r = await s.pipeline.run(s.input);
    assert.equal(r.accepted, false, JSON.stringify(opts));
    assert.equal(s.judge.calls.length, 0);
    assert.match(r.reason!, opts.blank ? /blank/ : /error line/);
  }
});

test("code-first: a missed should is a note, not a reject; a missed must rejects with the judge's reason", async () => {
  const s = setup({ reply: (req) => ({ ...meetAll(req), criteria: req.rubric.criteria.map((c) => ({ id: c.id, met: c.tier === "must", evidence: ["F1"], reason: c.tier === "must" ? "Shown." : "No label in any frame." })) }) });
  const ok = await s.pipeline.run(s.input);
  assert.equal(ok.accepted, true, ok.reason);
  assert.match(ok.gates.find((x) => x.gate === "reviewer")!.reason, /Notes \(not required\): Should \(not required\): a speed label shows: No label/);

  const m = setup({ reply: (req) => ({ ...meetAll(req), criteria: req.rubric.criteria.map((c) => ({ id: c.id, met: false, evidence: [], reason: "It is not faster in F2." })) }) });
  const bad = await m.pipeline.run(m.input);
  assert.equal(bad.accepted, false);
  assert.match(bad.reason!, /^The reviewer rejected it \(score [0-4](\.\d)?\/10\)\. It is faster: It is not faster in F2\./);
});

test("an evidence bundle is stored next to the gate report and re-loads (classic reviewer too)", async () => {
  const g = baseGame();
  const copy = applyFixture(g, FIXTURES[0], "change");
  const pipeline = new GatePipeline({ build: new FakeChecks(), playtest: new FakePlaytester((_c, out) => report(out, { firstScreen: true })), reviewer: new FakeReviewer() });
  const r = await pipeline.run({ task: "make it faster", acceptance: ["It is faster"], gameDir: g.game, copyDir: copy, outDir: g.out, taskId: "P-02", mechanic: false });
  assert.equal(r.accepted, true);
  assert.deepEqual(findBundles(g.out), [g.out]);
  const b = loadBundle(g.out);
  assert.equal(b.bundle.id, "P-02");
  assert.equal(b.bundle.label, undefined, "the sweep adds the verifier's label");
  assert.deepEqual(b.bundle.frames.map((f) => `${f.source}:${f.file}`), ["first-screen:playtest/shot-1.png", "play:playtest/shot-2.png", "sheet:playtest/sequence.png"]);
  assert.match(b.bundle.styleBible!, /night navy/);
  assert.ok(b.bundle.findings!.some((f) => /Start menu: the playtester pressed "Play"/.test(f)));
  assert.match(readFileSync(join(g.out, "bundle.json"), "utf8"), /"version": 1/);
});

test("a frame outside the gate folder is copied into the bundle, order kept", async () => {
  const { writeBundle } = await import("../src/evidence.ts");
  const g = baseGame();
  mkdirSync(g.out, { recursive: true });
  const inside = writeFrame(join(g.out, "a.png"), bands(ON_PALETTE));
  const outside = writeFrame(join(g.root, "elsewhere.png"), bands(ON_PALETTE));
  writeBundle(g.out, "x", { task: "t", acceptance: ["a"], errors: [], frames: [{ path: outside, label: "o", source: "play" }, { path: inside, label: "i", source: "play" }] });
  const b = loadBundle(g.out);
  assert.deepEqual(b.bundle.frames.map((f) => f.file), ["bundle-frames/1-elsewhere.png", "a.png"]);
});

test("framesOf labels demo shots, sheets and play shots", () => {
  const play = report(join(baseGame().out, "p"));
  const demo = { ...play, demo: { ok: true, file: "x", passed: 1, failed: 0, results: [{ index: 0, label: "jumps", ok: true, detail: "-120" }], durationMs: 1000, frames: 30, screenshots: ["/d/a.png", "/d/sheet.png"], sequence: "/d/sheet.png", inputs: "" } };
  const f = framesOf(["/d/a.png", "/d/sheet.png", play.screenshots[1], play.sequence!], demo, play);
  assert.deepEqual(f.map((x) => `${x.source}:${x.label}`), ["demo:input demo shot 1", "sheet:input demo frame sheet", "play:random play shot 2", "sheet:random play frame sheet"]);
  const v = verdictInputFor({ input: { task: "t", acceptance: ["a"], gameDir: "/g", copyDir: "/c", outDir: "/o" }, images: [], demo, play: { ...play, errors: ["E", "E"] } });
  assert.deepEqual(v.demo, { results: [{ label: "jumps", ok: true, detail: "-120" }] });
  assert.deepEqual(v.errors, ["E"]);
});

test("BP_REVIEWER picks the reviewer: code-first by default (unset, blank or code-first), classic only when asked, anything else is refused", () => {
  assert.equal(codeFirstJudge({ BP_REVIEWER: "classic" }), undefined);
  assert.equal(codeFirstJudge({ BP_REVIEWER: " classic " }), undefined);
  assert.throws(() => codeFirstJudge({ BP_REVIEWER: "strict" }), /use "code-first" or "classic"/);
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key-not-used";
  try {
    assert.equal(codeFirstJudge({ BP_REVIEWER: "code-first" })?.constructor.name, "ClaudeJudge");
    assert.equal(codeFirstJudge({})?.constructor.name, "ClaudeJudge", "unset: code-first is the product default");
    assert.equal(codeFirstJudge({ BP_REVIEWER: "" })?.constructor.name, "ClaudeJudge");
  } finally {
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = key;
  }
});
