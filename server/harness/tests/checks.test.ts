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
    "ERROR: genex-check failed: timed out after 120 s, did not finish loading, 0 error line(s)");
  assert.equal(genexFailure(1, null, false, 3000, "ERROR: x\n\x1b[31mSCRIPT ERROR: y\x1b[0m\n  at Parse Error: z\nGENEX_CHECKED 12"),
    "ERROR: genex-check failed: exit code 1 after 3 s, 12 files loaded, 3 error line(s)");
});

test("genexFailure names a sandbox that never started (confine.sh exit 70)", () => {
  assert.equal(genexFailure(70, null, false, 900, "find: ‘/x’: Permission denied\nconfine.sh: read-only / (mount: permission denied)"),
    "ERROR: sandbox setup failed (confine.sh exit 70), Godot never ran: confine.sh: read-only / (mount: permission denied)");
});

test("genexCheckOk and genexFailure agree on what counts as an error", () => {
  const out = "\x1b[31mSCRIPT ERROR: boom\x1b[0m\nGENEX_CHECKED 3";
  assert.equal(genexCheckOk(0, out), false);
  assert.match(genexFailure(0, null, false, 1000, out), /1 error line/);
});

test("quiet drops the sandbox socket-scan noise and keeps Godot's lines and fatal sandbox errors", () => {
  const log = "find: ‘/var/lib/mysql’: Permission denied\nconfine.sh: socket scan could not list 47 path(s); sockets there stay reachable:\nconfine.sh: read-only /\nERROR: res://a.gd parse\nPASS import.sh";
  assert.equal(quiet(log), "confine.sh: read-only /\nERROR: res://a.gd parse\nPASS import.sh");
});

test("Godot's exit leak report is not a load error", () => {
  const out = "GENEX_CHECKED 40\nERROR: 1 resources still in use at exit (run with --verbose for details).\nWARNING: ObjectDB instances leaked at exit";
  assert.equal(genexCheckOk(0, out), true);
  assert.equal(genexCheckOk(0, out + "\nSCRIPT ERROR: boom"), false);
  assert.match(genexFailure(0, null, false, 1000, out + "\nSCRIPT ERROR: boom"), /1 error line/);
  assert.equal(genexCheckOk(0, "GENEX_CHECKED 1\nSCRIPT ERROR: x (resources still in use at exit)"), false, "an error quoting the phrase still counts");
  assert.equal(genexCheckOk(0, "GENEX_CHECKED 1\nERROR: 1 resources still in use at exit; SCRIPT ERROR: boom"), false, "nothing may ride after the report");
});
