import assert from "node:assert/strict";
import { test } from "node:test";
import { genexCheckOk, genexFailure, parseSteps, quiet } from "../src/checks.ts";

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

test("genexFailure says why the whole-project load failed, in a line errorText picks up", () => {
  assert.equal(genexFailure(null, "SIGKILL", true, 120_400, "loading..."),
    "ERROR: genex-check failed: timed out after 120 s, did not finish loading, 0 error line(s), 120 s");
  assert.equal(genexFailure(1, null, false, 3000, "ERROR: x\nSCRIPT ERROR: y\nGENEX_CHECKED 12"),
    "ERROR: genex-check failed: exit code 1, 12 files loaded, 2 error line(s), 3 s");
});

test("quiet drops the sandbox socket-scan noise and keeps Godot's lines", () => {
  const log = "find: ‘/var/lib/mysql’: Permission denied\nconfine.sh: read-only /\nconfine.sh: socket scan could not list 47 path(s); sockets there stay reachable:\nERROR: res://a.gd parse\nPASS import.sh";
  assert.equal(quiet(log), "ERROR: res://a.gd parse\nPASS import.sh");
});
