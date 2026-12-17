// The verifier's verdict from Godot's output (dry, no Godot).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRun, TAG } from "../src/verify.ts";

const ev = (e: Record<string, unknown>) => TAG + JSON.stringify(e);
const ok = [ev({ event: "start" }), ev({ event: "expect", label: "a", ok: true, detail: "" }), ev({ event: "expect", label: "b", ok: true, detail: "1" }), ev({ event: "done", passed: 2, failed: 0 })].join("\n");

test("passes when the check ends with every expectation true", () => {
  const r = parseRun(ok, 0, false);
  assert.equal(r.pass, true, r.reason);
  assert.equal(r.passed, 2);
});

test("fails on a false expectation, naming it and its measured value", () => {
  const r = parseRun(ok.replace('"label":"b","ok":true,"detail":"1"', '"label":"b","ok":false,"detail":"rose 129 px"'), 0, false);
  assert.equal(r.pass, false);
  assert.match(r.reason, /1 of 2 checks failed: b \(rose 129 px\)/);
});

test("fails when the check stops early (a script error on the base game)", () => {
  const out = [ev({ event: "start" }), "SCRIPT ERROR: Invalid access to property or key 'stomps' on a base object", ev({ event: "timeout", message: "the verifier did not finish in 60 s of game time" })].join("\n");
  const r = parseRun(out, 5, false);
  assert.equal(r.pass, false);
  assert.match(r.reason, /did not finish/);
  assert.equal(r.errors.length, 1);
});

test("fails when nothing was checked, on a non-zero exit, or on a timeout", () => {
  assert.equal(parseRun([ev({ event: "start" }), ev({ event: "done" })].join("\n"), 0, false).pass, false);
  assert.match(parseRun(ok, 1, false).reason, /exited 1/);
  assert.match(parseRun(ok, null, true).reason, /in time/);
});

test("game output that imitates the verifier fails the run", () => {
  assert.match(parseRun(ok + "\n" + ev({ event: "done" }), 0, false).reason, /stopped before its end|before/);
  assert.match(parseRun(ok + "\nhello " + ev({ event: "expect", label: "x", ok: true }), 0, false).reason, /imitate/);
  assert.match(parseRun(ok + "\n" + TAG + "{not json", 0, false).reason, /imitate/);
});
