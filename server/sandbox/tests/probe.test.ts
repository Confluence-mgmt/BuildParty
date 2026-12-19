/** T-47b: the user-namespace probe says why it failed, and one busy-machine failure is retried. No Godot needed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { probeUserns } from "../src/run.ts";

test("a failed probe returns the jail's own error text, so a refusal can say why", () => {
  const r = probeUserns(() => ({ status: 70, stderr: "jail.sh: tmpfs root\n" }), 1);
  assert.equal(r.ok, false);
  assert.match(r.detail, /probe exited 70: jail\.sh: tmpfs root/);
  assert.match(r.detail, /TMPDIR /);
});

test("a probe that cannot start unshare says so", () => {
  const r = probeUserns(() => ({ status: null, error: new Error("spawnSync unshare ENOENT") }), 1);
  assert.match(r.detail, /could not start unshare: spawnSync unshare ENOENT/);
});

test("one failed attempt is retried before giving up", () => {
  let n = 0;
  const r = probeUserns(() => ({ status: n++ === 0 ? 1 : 0, stderr: "" }), 2);
  assert.equal(r.ok, true);
  assert.equal(n, 2);
});

test("a silent failure is called out as having no output", () => {
  const r = probeUserns(() => ({ status: 1, stderr: "" }), 1);
  assert.match(r.detail, /probe exited 1 with no output/);
});
