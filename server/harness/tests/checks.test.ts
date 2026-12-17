import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GodotChecks, REPO_ROOT, genexCheckOk, genexFailure, parseSteps, provideGut, quiet } from "../src/checks.ts";
import { listFiles } from "../src/workspace.ts";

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
    "ERROR: sandbox setup failed (exit 70), Godot never ran: confine.sh: read-only / (mount: permission denied)");
  assert.equal(genexFailure(70, null, false, 900, "with-display.sh: try 3 of 3 on :92: Xvfb exited: boom\nwith-display.sh: no virtual display after 3 tries"),
    "ERROR: sandbox setup failed (exit 70), Godot never ran: with-display.sh: no virtual display after 3 tries");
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

// A worker that adds tests/ needs GUT inside the no-network sandbox (studio
// batch 5: every such task failed the build gate before Godot imported).
function gutFixture() {
  const root = mkdtempSync(join(tmpdir(), "bp-gut-"));
  const repo = join(root, "repo");
  mkdirSync(join(repo, "scripts/ci"), { recursive: true });
  writeFileSync(join(repo, "scripts/ci/gut-version"), "9.6.1\n");
  writeFileSync(join(repo, "scripts/ci/install-gut.sh"), "#!/bin/sh\necho 'curl: (6) Could not resolve host: github.com' >&2\nexit 1\n", { mode: 0o755 });
  const cache = join(root, "cache");
  const copy = join(root, "copy");
  mkdirSync(copy, { recursive: true });
  writeFileSync(join(copy, "project.godot"), "config_version=5\n");
  const seed = () => {
    mkdirSync(join(cache, "9.6.1/addons/gut"), { recursive: true });
    writeFileSync(join(cache, "9.6.1/addons/gut/.bp-version"), "9.6.1\n");
    writeFileSync(join(cache, "9.6.1/addons/gut/gut.gd"), "extends Node\n");
  };
  return { root, repo, cache, copy, seed };
}

test("provideGut does nothing for a copy without tests/", () => {
  const f = gutFixture();
  try {
    f.seed();
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.equal(existsSync(join(f.copy, "addons")), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut copies the cached GUT into a copy that gained tests/", () => {
  const f = gutFixture();
  try {
    f.seed();
    mkdirSync(join(f.copy, "tests"));
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.equal(readFileSync(join(f.copy, "addons/gut/.bp-version"), "utf8").trim(), "9.6.1");
    assert.ok(existsSync(join(f.copy, "addons/gut/gut.gd")));
    // addons/gut is copy-only: never part of the worker's change.
    assert.ok(!listFiles(f.copy).some((p) => p.startsWith("addons/gut")));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut replaces a stale GUT and keeps a current one", () => {
  const f = gutFixture();
  try {
    f.seed();
    mkdirSync(join(f.copy, "tests"));
    mkdirSync(join(f.copy, "addons/gut"), { recursive: true });
    writeFileSync(join(f.copy, "addons/gut/.bp-version"), "9.0.0\n");
    writeFileSync(join(f.copy, "addons/gut/old.gd"), "x");
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.equal(existsSync(join(f.copy, "addons/gut/old.gd")), false);
    writeFileSync(join(f.copy, "addons/gut/mine.gd"), "x");
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.ok(existsSync(join(f.copy, "addons/gut/mine.gd")), "a current GUT is left alone");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut never follows a worker's symlinked addons or gut folder", () => {
  for (const which of ["addons", "addons/gut"]) {
    const f = gutFixture();
    try {
      f.seed();
      mkdirSync(join(f.copy, "tests"));
      const outside = join(f.root, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "keep.txt"), "keep");
      if (which === "addons/gut") mkdirSync(join(f.copy, "addons"));
      symlinkSync(outside, join(f.copy, which));
      assert.match(provideGut(f.copy, f.repo, f.cache), new RegExp(`GUT not installed: ${which} is a symlink`));
      assert.deepEqual(readdirSync(outside), ["keep.txt"], "nothing written or removed outside the copy");
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
});

test("provideGut says why when GUT can't be fetched", () => {
  const f = gutFixture();
  try {
    mkdirSync(join(f.copy, "tests"));
    assert.match(provideGut(f.copy, f.repo, f.cache), /^ERROR: GUT 9\.6\.1 could not be fetched .*Could not resolve host/);
    assert.equal(existsSync(join(f.copy, "addons/gut")), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut never throws on a malformed copy: it returns a note and the gate fails normally", () => {
  const cases: [string, (copy: string) => void, RegExp][] = [
    ["addons is a file", (c) => writeFileSync(join(c, "addons"), "x"), /addons is not a folder/],
    ["addons/gut is a file", (c) => { mkdirSync(join(c, "addons")); writeFileSync(join(c, "addons/gut"), "x"); }, /addons\/gut is not a folder/],
  ];
  for (const [name, make, want] of cases) {
    const f = gutFixture();
    try {
      f.seed();
      mkdirSync(join(f.copy, "tests"));
      make(f.copy);
      assert.match(provideGut(f.copy, f.repo, f.cache), want, name);
    } finally {
      rmSync(f.root, { recursive: true, force: true });
    }
  }
  // A stamp that is a folder is not a valid stamp: GUT is replaced.
  const f = gutFixture();
  try {
    f.seed();
    mkdirSync(join(f.copy, "tests"));
    mkdirSync(join(f.copy, "addons/gut/.bp-version"), { recursive: true });
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.equal(readFileSync(join(f.copy, "addons/gut/.bp-version"), "utf8").trim(), "9.6.1");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut fills the cache through a temp folder and leaves no temp folder behind", () => {
  const f = gutFixture();
  try {
    mkdirSync(join(f.copy, "tests"));
    // A fake install-gut.sh that installs a stamped addons/gut into its folder.
    writeFileSync(join(f.repo, "scripts/ci/install-gut.sh"), '#!/bin/sh\nmkdir -p "$1/addons/gut" && echo 9.6.1 > "$1/addons/gut/.bp-version"\n', { mode: 0o755 });
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.deepEqual(readdirSync(f.cache), ["9.6.1"], "only the finished version folder");
    assert.equal(readFileSync(join(f.copy, "addons/gut/.bp-version"), "utf8").trim(), "9.6.1");
    // A failed fetch leaves no temp folder either.
    rmSync(f.cache, { recursive: true, force: true });
    writeFileSync(join(f.repo, "scripts/ci/install-gut.sh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    rmSync(join(f.copy, "addons"), { recursive: true, force: true });
    assert.match(provideGut(f.copy, f.repo, f.cache), /could not be fetched/);
    assert.deepEqual(readdirSync(f.cache), []);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("provideGut replaces a cache folder left without a stamp and keeps a ready one", () => {
  const f = gutFixture();
  try {
    mkdirSync(join(f.copy, "tests"));
    writeFileSync(join(f.repo, "scripts/ci/install-gut.sh"), '#!/bin/sh\nmkdir -p "$1/addons/gut" && echo 9.6.1 > "$1/addons/gut/.bp-version"\n', { mode: 0o755 });
    mkdirSync(join(f.cache, "9.6.1/addons/gut"), { recursive: true });
    writeFileSync(join(f.cache, "9.6.1/addons/gut/half.gd"), "x");
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.deepEqual(readdirSync(f.cache), ["9.6.1"], "no temp or stale folders left");
    assert.equal(existsSync(join(f.cache, "9.6.1/addons/gut/half.gd")), false, "the unstamped leftover was replaced");
    // A ready cache is used as is, without running the installer.
    writeFileSync(join(f.repo, "scripts/ci/install-gut.sh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    rmSync(join(f.copy, "addons"), { recursive: true, force: true });
    assert.equal(provideGut(f.copy, f.repo, f.cache), "");
    assert.ok(existsSync(join(f.copy, "addons/gut/.bp-version")), "GUT copied from the ready cache");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

// with-display.sh (batch 6: a robot baseline died with exit 70 and no reason
// in the log): it retries Xvfb and prints why each try failed.
const WITH_DISPLAY = join(import.meta.dirname, "../../../scripts/ci/with-display.sh");

test("with-display.sh says why after every failed Xvfb try, then exits 70", () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-xvfb-"));
  try {
    const fake = join(dir, "Xvfb");
    writeFileSync(fake, "#!/bin/sh\necho 'Fatal server error: cannot open log' >&2\nexit 1\n", { mode: 0o755 });
    const r = spawnSync("bash", [WITH_DISPLAY, "true"], { encoding: "utf8", env: { ...process.env, BP_XVFB: fake, BP_XVFB_WAIT: "1" } });
    assert.equal(r.status, 70);
    assert.equal((r.stderr.match(/with-display\.sh: try \d of 3 on :\d+: Xvfb exited: Fatal server error/g) ?? []).length, 3, r.stderr);
    assert.match(r.stderr, /no virtual display after 3 tries, last: Xvfb exited: Fatal server error/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("with-display.sh runs the command once a later Xvfb try works, with its exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-xvfb-"));
  try {
    const fake = join(dir, "Xvfb");
    // First try: exits. Second try: opens the display socket and stays up.
    writeFileSync(fake, `#!/usr/bin/env python3
import os, signal, socket, sys, time
signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
mark = ${JSON.stringify(join(dir, "tried"))}
if not os.path.exists(mark):
    open(mark, "w").close(); sys.exit(1)
os.makedirs("/tmp/.X11-unix", exist_ok=True)
path = "/tmp/.X11-unix/X" + sys.argv[1][1:]
s = socket.socket(socket.AF_UNIX); s.bind(path)
try:
    time.sleep(30)
finally:
    os.unlink(path)
`, { mode: 0o755 });
    const r = spawnSync("bash", [WITH_DISPLAY, "sh", "-c", 'echo "display=$DISPLAY"; exit 3'], { encoding: "utf8", env: { ...process.env, BP_XVFB: fake, BP_XVFB_WAIT: "5" } });
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stdout, /display=:\d+/);
    assert.match(r.stderr, /try 1 of 3 .*Xvfb exited/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a sandbox setup failure (exit 70, no steps) skips the Genex load and says why, in both modes", async () => {
  for (const mode of ["import", "check"] as const) {
    // Outside /tmp: the sandbox gives the check a private /tmp.
    mkdirSync(join(REPO_ROOT, "build"), { recursive: true });
    const root = mkdtempSync(join(REPO_ROOT, "build", "bp-setup70-"));
    const display = process.env.DISPLAY;
    process.env.DISPLAY = ":0"; // no with-display.sh wrapper for the stub
    try {
      const repo = join(root, "repo");
      mkdirSync(join(repo, "scripts/ci"), { recursive: true });
      for (const name of ["import.sh", "check.sh"]) {
        writeFileSync(join(repo, "scripts/ci", name), "#!/bin/sh\necho 'with-display.sh: no virtual display after 3 tries, last: Xvfb exited: boom' >&2\nexit 70\n", { mode: 0o755 });
      }
      const called = join(root, "godot-called");
      const godot = join(root, "godot");
      writeFileSync(godot, `#!/bin/sh\ntouch ${called}\necho GENEX_CHECKED 1\n`, { mode: 0o755 });
      const copy = join(root, "game");
      mkdirSync(copy);
      writeFileSync(join(copy, "project.godot"), "config_version=5\n");
      const checks = new GodotChecks({ mode, repoRoot: repo, godot, allowUnisolated: true, timeoutMs: 30_000 });
      const r = await checks.run(copy, join(root, "out"));
      assert.equal(r.ok, false, mode);
      assert.deepEqual(r.steps, [{ name: "sandbox", ok: false }], mode);
      assert.equal(existsSync(called), false, `${mode}: Genex load skipped`);
      assert.match(r.logTail.trimEnd().split("\n").at(-1)!, /^ERROR: sandbox setup failed \(exit 70\), Godot never ran: with-display\.sh: .*boom/, mode);
    } finally {
      if (display === undefined) delete process.env.DISPLAY;
      else process.env.DISPLAY = display;
      rmSync(root, { recursive: true, force: true });
    }
  }
});
