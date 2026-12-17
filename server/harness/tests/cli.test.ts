import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { scratchGame } from "./helpers.ts";

const BIN = join(import.meta.dirname, "../bin/harness.mjs");
const run = (args: string[], env: Record<string, string | undefined> = {}) =>
  spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("harness run --fake prints a JSON result", () => {
  const g = scratchGame();
  const r = run(["run", "--game", g.game, "--task", "make the sprite red", "--fake", "--out", g.out]);
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(r.stdout);
  assert.equal(result.status, "passed");
  assert.equal(result.attempts.length, 1);
  assert.equal(result.merged, false, "fake runs never merge");
  for (const k of ["status", "attempts", "verdict", "cost", "artifacts"]) assert.ok(k in result, k);
});

test("usage errors exit 2", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["run", "--task", "x"]).status, 2);
  assert.equal(run(["run", "--game", "g", "--task", "x"], { ANTHROPIC_API_KEY: "" }).status, 2);
});
