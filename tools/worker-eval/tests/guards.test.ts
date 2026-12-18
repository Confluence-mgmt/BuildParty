// Spend cap input and sandbox rules for the sweep (dry, no Godot, no models).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isolationRequired } from "../src/godot.ts";
import { runSweep, usdCap } from "../src/run.ts";

test("dollar caps must be finite numbers above 0", () => {
  assert.equal(usdCap("15"), 15);
  assert.equal(usdCap(" 2.5 "), 2.5);
  assert.equal(usdCap(10), 10);
  for (const bad of ["$15", "", "abc", "-1", "0", NaN, Infinity, 0, -3]) assert.equal(usdCap(bad), undefined, String(bad));
});

test("a sweep with a cap that is not a number runs nothing", async () => {
  const before = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-not-a-key";
  try {
    assert.equal(await runSweep({ maxUsd: Number("$15") }), 2);
    assert.equal(await runSweep({ taskUsd: 0 }), 2);
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = before;
  }
});

test("the verifier requires namespaces whenever an API key is around", () => {
  assert.equal(isolationRequired({ ANTHROPIC_API_KEY: "x" }), true);
  assert.equal(isolationRequired({ BP_EVAL_REQUIRE_SANDBOX: "1" }), true);
  assert.equal(isolationRequired({}), false);
});
