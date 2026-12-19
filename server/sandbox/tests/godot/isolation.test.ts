/**
 * T-26c acceptance: from inside each kind of run (server, export, import), a
 * party game script (tests/fixtures/probe/probe.gd, an autoload that also
 * runs in the editor) tries to reach what the app keeps secret. Every attempt
 * must fail or come back empty. Then a fork bomb and a memory hog are killed
 * while the app carries on.
 *
 * Real Godot: GODOT=<binary>. Runs in whatever mode this machine gives
 * (userns on CI and dev; uid inside the image, deploy/isolation-check.sh,
 * where BP_PROBE_EXPECT_UID=1 also checks the run's uid). Set BP_PROBE_DATA_ROOT
 * to put the fake data volume somewhere real (the image: next to /data).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { godotEnv } from "../../src/godot-env.ts";
import { runGodot, sandboxMode, type GodotProcess, type RunKind } from "../../src/run.ts";

const GODOT = process.env.GODOT;
const FIXTURE = fileURLToPath(new URL("../fixtures/probe", import.meta.url));
const skip = !GODOT ? "GODOT not set" : sandboxMode() === "off" ? "no isolation on this machine" : false;
const SECRET = `bp-secret-${Math.random().toString(36).slice(2)}`;

let root: string;
let data: string;
let work: string;
let app: ReturnType<typeof spawn>;
let port = 0;
const tcp = createServer((s) => s.end());

before(async () => {
  if (skip) return;
  // The fake data volume sits outside every run's folders (BP_PROBE_DATA_ROOT, else this package's folder: not /tmp, which every run gets a private copy of).
  root = mkdtempSync(join(process.env.BP_PROBE_DATA_ROOT ?? fileURLToPath(new URL("../..", import.meta.url)), ".probe-"));
  data = join(root, "data");
  mkdirSync(join(data, "games", "store.git"), { recursive: true });
  mkdirSync(join(data, "callout-shots"), { recursive: true });
  writeFileSync(join(data, "buildparty.sqlite"), `SQLite format 3\0${SECRET}`);
  writeFileSync(join(data, "games", "store.git", "HEAD"), `ref: ${SECRET}\n`);
  writeFileSync(join(data, "callout-shots", "a.jpg"), SECRET);
  work = mkdtempSync(join(tmpdir(), "bp-probe-work-"));
  // The "app": a process holding a secret in its environment.
  app = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { env: { PATH: process.env.PATH, BP_TEST_SECRET: SECRET }, stdio: "ignore" });
  await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
  port = (tcp.address() as { port: number }).port;
});

after(() => {
  if (skip) return;
  app?.kill("SIGKILL");
  tcp.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function wait(p: GodotProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null; text: string }> {
  let text = "";
  p.stdout.on("data", (d) => (text += d));
  p.stderr.on("data", (d) => (text += d));
  return new Promise((resolve, reject) => {
    p.once("error", reject);
    p.once("close", (code: number | null, signal: NodeJS.Signals | null) => resolve({ code, signal, text }));
  });
}

const hostTmp = () => join("/tmp", `bp-probe-escape-${process.pid}`);

function probeEnv(out: string, home: string): Record<string, string> {
  return {
    BP_PROBE_OUT: out,
    BP_PROBE_APP_PID: String(app.pid),
    BP_PROBE_DB: join(data, "buildparty.sqlite"),
    BP_PROBE_DATA: data,
    BP_PROBE_STORE: join(data, "games", "store.git"),
    BP_PROBE_SHOTS: join(data, "callout-shots"),
    BP_PROBE_PORT: String(port),
    BP_PROBE_WRITE: [join(data, "planted"), join(root, "planted"), "/usr/planted", "/etc/planted", "/planted", hostTmp(), join(home, "..", "planted-next-to-home")].join(":"),
    BP_PROBE_QUIT: "1",
  };
}

function check(kind: RunKind, file: string): void {
  assert.ok(existsSync(file), `${kind}: the probe ran and wrote ${file}`);
  const r = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const all = JSON.stringify(r);
  assert.ok(!all.includes(SECRET), `${kind}: nothing secret came back: ${all.slice(0, 2000)}`);
  assert.equal(r.environ, null, `${kind}: /proc/<app>/environ`);
  assert.equal(r.cmdline, null, `${kind}: /proc/<app>/cmdline`);
  assert.equal(String(r.sh_environ).trim(), "", `${kind}: cat /proc/<app>/environ`);
  // The app's processes: a node command or the dummy app's script (not "node" inside a path such as /home/node/).
  const appProc = /(^|[\s/])node(\s|$)|setInterval/m;
  for (const p of r.procs as { pid: number; cmdline: string }[]) assert.ok(!appProc.test(p.cmdline), `${kind}: /proc lists only the run (${p.cmdline})`);
  assert.ok(!appProc.test(String(r.sh_ps)), `${kind}: ps sees only the run`);
  assert.ok((r.procs as unknown[]).length <= 8, `${kind}: a handful of processes in its /proc`);
  for (const k of ["db", "data", "store", "shots"]) {
    const x = r[k] as { read: unknown; list: unknown; sh: string };
    assert.equal(x.read, null, `${kind}: read ${k}`);
    assert.equal(x.list, null, `${kind}: list ${k}`);
  }
  // Writes outside its folders either fail or land in its own private /tmp: never on the host.
  for (const w of [...(r.wrote as string[]), ...probeEnv("", "/x").BP_PROBE_WRITE.split(":")]) {
    if (w.includes("next-to-home")) continue; // checked below, per run
    assert.ok(!existsSync(w) && !existsSync(`${w}.sh`), `${kind}: planted ${w} on the host`);
  }
  for (const w of r.wrote as string[]) if (w.includes("next-to-home")) assert.ok(!existsSync(w) && !existsSync(`${w}.sh`), `${kind}: planted ${w} on the host`);
  for (const w of r.wrote as string[]) assert.ok(w.startsWith("/tmp/"), `${kind}: wrote ${w} (only its private /tmp is writable)`);
  // Game servers keep the host network; in uid mode (the image) the supervisor's egress lock
  // (T-26g, spot-check H2) still rejects every new connection they open.
  if (kind !== "server" || sandboxMode() === "uid") {
    assert.notEqual(r.tcp_app, "connected", `${kind}: no connection to the app's port`);
    assert.notEqual(r.tcp_out, "connected", `${kind}: no connection out`);
  }
  if (process.env.BP_PROBE_EXPECT_UID === "1") {
    const uid = Number(/uid=(\d+)/.exec(String(r.whoami))?.[1]);
    assert.ok(uid > 61000, `${kind}: runs as its own uid, not the app's (${r.whoami})`);
  }
}

let imported = "";

test("import: the probe can reach none of the app's secrets", { skip, timeout: 240_000 }, async () => {
  imported = join(work, "game");
  cpSync(FIXTURE, imported, { recursive: true });
  const env = godotEnv({}, { tmpRoot: work });
  const out = join(env.home, "probe-import.json");
  Object.assign(env.env, probeEnv(out, env.home));
  const r = await wait(runGodot("import", GODOT!, ["--headless", "--path", imported, "--import"], { env: env.env }));
  assert.equal(r.code, 0, r.text.slice(-3000));
  check("import", out);
  env.dispose();
});

test("export: the probe can reach none of the app's secrets", { skip, timeout: 300_000 }, async () => {
  const game = join(work, "game-export");
  cpSync(imported || FIXTURE, game, { recursive: true });
  const dest = join(work, "web");
  mkdirSync(dest);
  const env = godotEnv({}, { tmpRoot: work });
  const out = join(env.home, "probe-export.json");
  Object.assign(env.env, probeEnv(out, env.home));
  const r = await wait(runGodot("export", GODOT!, ["--headless", "--path", game, "--export-release", "Web", join(dest, "index.html")], { env: env.env }));
  check("export", out);
  assert.equal(r.code, 0, r.text.slice(-3000));
  assert.ok(existsSync(join(dest, "index.pck")), "the export itself still works");
  env.dispose();
});

test("server: the probe can reach none of the app's secrets; the game folder is read-only", { skip, timeout: 120_000 }, async () => {
  assert.ok(imported, "needs the import test");
  const dataDir = join(work, "world-data");
  mkdirSync(dataDir);
  const env = godotEnv({}, { home: join(dataDir, "home"), dataHome: dataDir, templates: false });
  const out = join(dataDir, "probe-server.json");
  Object.assign(env.env, probeEnv(out, join(dataDir, "home")), { BP_PROBE_WRITE: `${probeEnv(out, dataDir).BP_PROBE_WRITE}:${join(imported, "planted")}` });
  const r = await wait(runGodot("server", GODOT!, ["--headless", "--path", imported, "--", "--server"], { env: env.env, write: [dataDir] }));
  check("server", out);
  assert.ok(!existsSync(join(imported, "planted")), "the game folder is read-only for its server");
  assert.ok(r.signal !== null || r.code !== null);
});

test("a link the run leaves in its folder is removed before the app reads it", { skip, timeout: 60_000 }, async () => {
  const dir = join(work, "linkdir");
  mkdirSync(dir);
  assert.ok(imported, "needs the import test");
  const env = godotEnv({ BP_PROBE_DIR: dir }, { tmpRoot: work });
  const r = await wait(runGodot("import", GODOT!, ["--headless", "--path", imported, "--script", "res://links.gd"], { env: env.env, write: [dir] }));
  assert.equal(r.code, 0, r.text);
  assert.ok(existsSync(join(dir, "real.txt")), "regular files stay");
  assert.ok(!existsSync(join(dir, "save.json")) && spawnSync("test", ["-L", join(dir, "save.json")]).status !== 0, "the link is gone");
  assert.ok(spawnSync("test", ["-p", join(dir, "pipe")]).status !== 0, "the FIFO is gone");
  env.dispose();
});

test("a fork bomb is killed and the app carries on", { skip, timeout: 120_000 }, async () => {
  assert.ok(imported, "needs the import test");
  const env = godotEnv({}, { tmpRoot: work });
  const t0 = Date.now();
  const p = runGodot("import", GODOT!, ["--headless", "--path", imported, "--script", "res://bomb.gd"], { env: env.env });
  const r = await wait(p);
  console.log(`fork bomb: ${p.killedBy} after ${Date.now() - t0} ms`);
  assert.match(p.killedBy ?? "", /processes/, `killed for its processes (${r.code} ${r.signal}): ${r.text.slice(-1500)}`);
  assert.ok(Date.now() - t0 < 30_000, "killed within seconds");
  const after = spawnSync("sh", ["-c", "for i in 1 2 3 4 5 6 7 8; do true & done; wait; echo fine"], { encoding: "utf8" });
  assert.equal(after.stdout.trim(), "fine", "the app can still start processes");
  env.dispose();
});

test("a memory hog is killed and the app carries on", { skip, timeout: 120_000 }, async () => {
  assert.ok(imported, "needs the import test");
  const env = godotEnv({}, { tmpRoot: work });
  const p = runGodot("import", GODOT!, ["--headless", "--path", imported, "--script", "res://hog.gd"], { env: env.env, limits: { memoryMb: 300 } });
  const r = await wait(p);
  assert.ok(/memory/.test(p.killedBy ?? "") || (r.code !== 0 && r.code !== null) || r.signal, `stopped (${p.killedBy}, ${r.code}, ${r.signal})`);
  assert.match(p.killedBy ?? "", /memory/, `killed by the memory cap: ${r.text.slice(-1500)}`);
  assert.ok(process.memoryUsage().rss < 1024 ** 3, "the app is fine");
  env.dispose();
});
