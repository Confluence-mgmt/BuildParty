import assert from "node:assert/strict";
import { test } from "node:test";
import { genexCheckOk, parseSteps } from "../src/checks.ts";

test("check.sh summary lines are parsed", () => {
  const out = "noise\nPASS import.sh\nFAIL test.sh\nPASS export-web.sh\nPASS screenshot.sh\nOutputs in /x";
  assert.deepEqual(parseSteps(out), [
    { name: "import", ok: true },
    { name: "test", ok: false },
    { name: "export-web", ok: true },
    { name: "screenshot", ok: true },
  ]);
});

test("Genex check output: errors fail it", () => {
  assert.equal(genexCheckOk(0, "GENEX_CHECKED 4\n"), true);
  assert.equal(genexCheckOk(0, "SCRIPT ERROR: Parse Error: x\nGENEX_CHECKED 4\n"), false);
  assert.equal(genexCheckOk(0, "nothing"), false);
  assert.equal(genexCheckOk(1, "GENEX_CHECKED 4"), false);
});
