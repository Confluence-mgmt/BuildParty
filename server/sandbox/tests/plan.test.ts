/** T-26c: which folders a run sees, and the plan checks the supervisor relies on. No Godot needed. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkPlan, DEFAULT_LIMITS, jailArgv, keepsTemplateLink, orderBinds, sweep, type JailPlan } from "../src/core.ts";
import { planRun } from "../src/run.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "bp-plan-")));
const dir = (n: string) => {
  const d = join(root, n);
  mkdirSync(d, { recursive: true });
  return d;
};
const game = dir("game");
const out = dir("out");
const home = dir("home");
const data = dir("data");
const load = dir("data/load");
writeFileSync(join(data, "patches.json"), "{}");

const rw = (p: JailPlan) => p.binds.filter((b) => b.rw).map((b) => b.path).sort();
const ro = (p: JailPlan) => p.binds.filter((b) => !b.rw).map((b) => b.path).sort();

test("export: the project and the output folder are writable, nothing else of the app's", () => {
  const p = planRun("export", "/bin/sh", ["--headless", "--path", game, "--export-release", "Web", join(out, "index.html")], { env: { PATH: "/usr/bin", HOME: home } });
  assert.deepEqual(rw(p), [game, home, out].sort());
  assert.ok(ro(p).includes(realpathSync("/bin/sh").replace(/\/[^/]+$/, "")), "the command's own folder, read-only");
  assert.equal(p.noNetwork, true);
  assert.equal(p.limits.timeoutMs, DEFAULT_LIMITS.export.timeoutMs);
});

test("server: the project is read-only; other paths in its arguments are read-only; only the given folders are writable", () => {
  const p = planRun("server", "/bin/sh", ["--headless", "--path", game, "--", "--server", `--world-load=${load}`, `--reload-patches=${join(data, "patches.json")}`, "--port=9100"], {
    env: { PATH: "/usr/bin", HOME: join(home) },
    write: [out],
  });
  assert.deepEqual(rw(p), [home, out].sort());
  for (const want of [game, load, join(data, "patches.json")]) assert.ok(ro(p).includes(want), `${want} read-only`);
  assert.ok(!ro(p).includes(data), "a file argument binds just the file, not its folder");
  assert.equal(p.noNetwork, false, "game servers serve players");
  assert.equal(p.limits.timeoutMs, 0);
});

test("a path given through a link is bound at its real place; missing paths are skipped", () => {
  symlinkSync(game, join(root, "game-link"));
  const p = planRun("import", "/bin/sh", ["--path", join(root, "game-link"), "--x=/no/such/place"], { env: { PATH: "/usr/bin" } });
  assert.ok(rw(p).includes(game));
  assert.ok(!p.binds.some((b) => b.path.startsWith("/no/")));
});

test("checkPlan refuses what the supervisor must never run", () => {
  const ok: JailPlan = { kind: "import", cmd: "/bin/true", args: [], cwd: "/tmp", binds: [{ path: game, rw: true }], noNetwork: true, limits: DEFAULT_LIMITS.import };
  checkPlan(ok);
  const bad: [string, Partial<JailPlan>][] = [
    ["kind", { kind: "root" as never }],
    ["relative cmd", { cmd: "godot" }],
    ["dotdot", { cmd: "/usr/../bin/sh" }],
    ["proc", { binds: [{ path: "/proc/1", rw: false }] }],
    ["dev", { binds: [{ path: "/dev", rw: true }] }],
    ["root", { binds: [{ path: "/", rw: false }] }],
    ["newline", { binds: [{ path: "/tmp/a\nrw:/data", rw: false }] }],
    ["limits", { limits: { ...DEFAULT_LIMITS.import, memoryMb: 0 } }],
    ["nice", { limits: { ...DEFAULT_LIMITS.import, nice: 40 } }],
  ];
  for (const [why, patch] of bad) assert.throws(() => checkPlan({ ...ok, ...patch }), Error, why);
});

test("binds: shallow first, duplicates merged (writable wins)", () => {
  const b = orderBinds([
    { path: "/a/b/c", rw: false },
    { path: "/a", rw: false },
    { path: "/a/b", rw: false },
    { path: "/a/b", rw: true },
    { path: "/a/x/f.json", rw: false },
    { path: "/a/b/c/d", rw: true },
  ]);
  // Nested binds stay only where they make a read-only folder writable.
  assert.deepEqual(b, [{ path: "/a", rw: false }, { path: "/a/b", rw: true }]);
  assert.deepEqual(orderBinds([{ path: "/w", rw: false }, { path: "/w/snap", rw: true }, { path: "/w/patches.json", rw: false }]), [
    { path: "/w", rw: false },
    { path: "/w/snap", rw: true },
  ]);
});

test("jailArgv: namespaces, the jail, caps, then the command; a network namespace only for editor runs", () => {
  const plan = planRun("export", "/bin/sh", ["--path", game], { env: { PATH: "/usr/bin" }, limits: { nice: 5 } });
  const argv = jailArgv(plan, { root: "/r", cred: "61001:61000", userns: false });
  assert.deepEqual(argv.slice(0, 2), ["unshare", "--mount"]);
  assert.ok(argv.includes("--net") && argv.includes("--pid") && !argv.includes("--user"));
  const cmdAt = argv.lastIndexOf(plan.cmd);
  assert.ok(cmdAt > argv.indexOf("prlimit") && argv.indexOf("prlimit") > argv.indexOf("61001:61000"));
  assert.deepEqual(argv.slice(argv.indexOf("nice"), argv.indexOf("nice") + 4), ["nice", "-n", "5", "--"]);
  const server = jailArgv(planRun("server", "/bin/sh", [], { env: { PATH: "/usr/bin" } }), { root: "/r", cred: "-", userns: true });
  assert.ok(!server.includes("--net") && server.includes("--user"));
});

test("sweep removes links and FIFOs, keeps files, folders and godotEnv's template link at a HOME's root", () => {
  const d = dir("sweep");
  const templates = dir("templates");
  mkdirSync(join(d, "sub"));
  writeFileSync(join(d, "sub", "save.json"), "{}");
  symlinkSync("/etc/passwd", join(d, "sub", "evil.json"));
  symlinkSync("/data", join(d, "dirlink"));
  mkdirSync(join(d, "home/.local/share/godot"), { recursive: true });
  symlinkSync(templates, join(d, "home/.local/share/godot/export_templates"));
  assert.deepEqual(sweep(join(d, "home"), { templates }), [], "godotEnv's link, at the HOME it made");
  assert.deepEqual(sweep(d, { templates }).sort(), ["dirlink", "home/.local/share/godot/export_templates", "sub/evil.json"]);
});

// T-26g, spot-check probe P3: a run planted a link under the kept name pointing at the data volume.
test("sweep: the template link is kept only when it points at the real templates folder, never for game servers", () => {
  const d = dir("sweep-p3");
  const templates = dir("templates-p3");
  mkdirSync(join(d, ".local/share/godot"), { recursive: true });
  symlinkSync("/data", join(d, ".local/share/godot/export_templates"));
  symlinkSync("/data", join(d, "other-link"));
  assert.deepEqual(sweep(d, { templates }).sort(), [".local/share/godot/export_templates", "other-link"], "a template link to /data is the run's own");
  symlinkSync(`${templates}/../templates-p3/.`, join(d, ".local/share/godot/export_templates"));
  assert.deepEqual(sweep(d, { templates }), [".local/share/godot/export_templates"], "only the exact path counts");
  assert.equal(keepsTemplateLink("server"), false);
  assert.equal(keepsTemplateLink("worker"), false);
  assert.equal(keepsTemplateLink("export"), true);
  assert.equal(keepsTemplateLink("import"), true);
});
