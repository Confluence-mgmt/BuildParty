/** T-26e: the "worker" kind (studio harness tool processes). No Godot needed. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkPlan, DEFAULT_LIMITS, jailArgv, keepsTemplateLink, sweep } from "../src/core.ts";
import { planRun } from "../src/run.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "bp-wplan-")));
const dir = (n: string) => {
  const d = join(root, n);
  mkdirSync(d, { recursive: true });
  return d;
};
const ws = dir("ws");
const out = dir("out");
const tools = dir("tools");
const data = dir("data");
const tmp = dir("out/tmp");

test("worker: only the named folders, never ones from its arguments or env; no network", () => {
  const p = planRun("worker", "/bin/sh", ["-c", "cat x", data, `--x=${data}`, "--path", data], {
    env: { PATH: "/usr/bin", HOME: data, TMPDIR: data, XDG_DATA_HOME: data },
    cwd: ws,
    write: [ws, out],
    read: [tools],
    tmp,
  });
  const paths = p.binds.map((b) => b.path);
  assert.ok(!paths.some((x) => x === data || x.startsWith(`${data}/`)), `no bind of ${data}: ${paths.join(", ")}`);
  assert.deepEqual(p.binds.filter((b) => b.rw).map((b) => b.path).sort(), [out, ws].sort());
  assert.ok(p.binds.some((b) => b.path === tools && !b.rw));
  assert.equal(p.noNetwork, true);
  assert.equal(p.cwd, ws);
  assert.equal(p.tmp, tmp);
  assert.equal(p.limits.maxProcs, DEFAULT_LIMITS.worker.maxProcs);
  checkPlan(p);
  const argv = jailArgv(p, { root: "/r", cred: "-", userns: true });
  assert.ok(argv.includes("--net"), "a network namespace with nothing in it");
  assert.ok(argv.includes(`tmp:${tmp}`), "the /tmp folder goes to jail.sh");
});

test("worker: a cwd outside its folders is refused", () => {
  assert.throws(() => planRun("worker", "/bin/sh", [], { env: {}, cwd: data, write: [ws] }), /not one of its folders/);
});

test("checkPlan refuses a worker with a network and a bad /tmp folder", () => {
  const p = planRun("worker", "/bin/sh", [], { env: {}, cwd: ws, write: [ws] });
  assert.throws(() => checkPlan({ ...p, noNetwork: false }), /never have a network/);
  assert.throws(() => checkPlan({ ...p, tmp: "/proc/self" }), /as \/tmp/);
  assert.throws(() => checkPlan({ ...p, tmp: "relative" }), /as \/tmp/);
});

test("other kinds are unchanged: no tmp unless asked", () => {
  const p = planRun("import", "/bin/sh", ["--path", ws], { env: { PATH: "/usr/bin" } });
  assert.equal(p.tmp, undefined);
  assert.ok(!jailArgv(p, { root: "/r", cred: "-", userns: true }).some((a) => a.startsWith("tmp:")));
});

test("sweep: godotEnv()'s template link survives only when asked, and never for worker runs", () => {
  const d = dir("sweep");
  const templates = dir("templates");
  mkdirSync(join(d, ".local/share/godot"), { recursive: true });
  symlinkSync(templates, join(d, ".local/share/godot/export_templates"));
  assert.deepEqual(sweep(d, { templates }), [], "kept for export and import runs (godotEnv made it)");
  assert.equal(keepsTemplateLink("worker"), false, "never kept for worker runs");
  assert.deepEqual(sweep(d), [".local/share/godot/export_templates"], "without the templates folder nothing is kept");
});

// Meaningful as non-root (the CI runner; root reads such folders anyway). Checked here as nobody too.
test("sweep: folders the run left without read or search permission are opened and swept", () => {
  const d = dir("sweep-shut");
  for (const [name, mode] of [["a", 0o311], ["b", 0o644], ["c", 0o000]] as const) {
    mkdirSync(join(d, name));
    writeFileSync(join(d, name, "real.txt"), "kept");
    symlinkSync("/etc/passwd", join(d, name, "shot.png"));
    chmodSync(join(d, name), mode);
  }
  assert.deepEqual(sweep(d).sort(), ["a/shot.png", "b/shot.png", "c/shot.png"]);
  for (const name of ["a", "b", "c"]) {
    assert.throws(() => lstatSync(join(d, name, "shot.png")), /ENOENT/, `${name}: link gone`);
    assert.ok(existsSync(join(d, name, "real.txt")), `${name}: real files stay`);
  }
});

test("sweep: a missing folder is nothing to do; it never deletes a folder", () => {
  assert.deepEqual(sweep(join(root, "no-such-folder")), []);
});
