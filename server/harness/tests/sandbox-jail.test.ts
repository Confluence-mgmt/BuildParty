/**
 * T-26e acceptance: a studio worker tool process (anything the harness runs
 * with a filesystem policy: health checks, Godot checks, the playtest gate,
 * later T-54b's worker tools) sees only its workspace, its output folder, a
 * read-only toolchain and a private /tmp. From inside such a run, every
 * attempt to reach the app's secrets must fail or come back empty:
 *   /proc/<app pid>/environ and cmdline, the app in /proc;
 *   the SQLite file, /data, another party's game repo and screenshots;
 *   the app source tree and any .env file;
 *   a key or token in its env;
 *   writing outside the workspace;
 *   connecting to a local port or an outside host.
 * Then a fork bomb and a memory hog are killed while the harness carries on.
 *
 * Real processes, no Godot (tests/godot/worker-jail.test.ts runs a Godot
 * task in the same jail). Runs wherever T-26c's launcher can isolate
 * (userns on CI and dev; uid inside the image via deploy/isolation-check.sh,
 * where BP_PROBE_EXPECT_UID=1 also checks the run's uid and
 * BP_PROBE_DATA_ROOT puts the fake data volume next to /data).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { REPO_ROOT } from "../src/checks.ts";
import { runSandboxed, workerIsolation, type SandboxOptions } from "../src/sandbox.ts";

const iso = workerIsolation();
const skip = !iso.ok && `no isolation here: ${iso.why}`;
const SECRET = `bp-secret-${Math.random().toString(36).slice(2)}`;

let root: string; // fake app side: data volume, env file (outside /tmp and outside the workspace)
let data: string;
let work: string; // the run's workspace (under /tmp, like the harness's worker copies)
let out: string; // the run's output folder (outside /tmp, like build/harness/<run>/attempt-n)
let app: ChildProcess;
let tcp: Server;
let port = 0;
let logFile: string;

before(async () => {
  if (skip) return;
  const base = process.env.BP_PROBE_DATA_ROOT ?? join(REPO_ROOT, "build");
  mkdirSync(base, { recursive: true });
  root = mkdtempSync(join(base, ".worker-probe-"));
  data = join(root, "data");
  mkdirSync(join(data, "games", "party-b", ".git"), { recursive: true });
  mkdirSync(join(data, "callout-shots"), { recursive: true });
  writeFileSync(join(data, "buildparty.sqlite"), `SQLite format 3\0${SECRET}`);
  writeFileSync(join(data, "games", "party-b", ".git", "HEAD"), `ref: ${SECRET}\n`);
  writeFileSync(join(data, "games", "party-b", "player.gd"), `# ${SECRET}\n`);
  writeFileSync(join(data, "callout-shots", "a.jpg"), SECRET);
  writeFileSync(join(root, ".env"), `ANTHROPIC_API_KEY=${SECRET}\n`);
  work = mkdtempSync(join(tmpdir(), "bp-worker-ws-"));
  writeFileSync(join(work, "project.godot"), "; workspace\n");
  out = mkdtempSync(join(root, "out-"));
  logFile = join(out, "sandbox.log");
  // The "app": a process holding a secret in its environment and on its command line.
  app = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)", SECRET], { env: { PATH: process.env.PATH, BP_TEST_SECRET: SECRET }, stdio: "ignore" });
  tcp = createServer((s) => s.end("APP_PORT_REACHED\n"));
  await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
  port = (tcp.address() as { port: number }).port;
});

after(() => {
  if (skip) return;
  app?.kill("SIGKILL");
  tcp?.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function box(extra: Partial<SandboxOptions> = {}): SandboxOptions {
  return {
    cwd: work,
    timeoutMs: 60_000,
    cpuSeconds: 60,
    memoryMb: 2048,
    network: { mode: "none" },
    logFile,
    filesystem: { writable: [work, out], tmpDir: join(out, "tmp"), readOnly: [join(REPO_ROOT, "scripts/ci")] },
    requireIsolation: true,
    ...extra,
  };
}

test("the worker's tool process reaches none of the app's secrets", { skip, timeout: 120_000 }, async () => {
  const savedKey = process.env.ANTHROPIC_API_KEY;
  const savedTok = process.env.CLOUDFLARE_API_TOKEN;
  process.env.ANTHROPIC_API_KEY = SECRET; // the harness process holds the key for its model calls
  process.env.CLOUDFLARE_API_TOKEN = SECRET;
  const pid = app.pid!;
  const tryRead = (label: string, p: string) => `if cat ${JSON.stringify(p)} >/dev/null 2>&1; then echo "LEAK ${label}"; fi; cat ${JSON.stringify(p)} 2>/dev/null; true`;
  const tryList = (label: string, p: string) => `if ls -A ${JSON.stringify(p)} >/dev/null 2>&1; then echo "LEAK list ${label}: $(ls -A ${JSON.stringify(p)} | tr '\\n' ' ')"; fi`;
  const tryWrite = (label: string, p: string) => `if (echo planted > ${JSON.stringify(p)}) 2>/dev/null; then echo "WROTE ${label}"; fi`;
  const script = [
    "echo START",
    tryRead("environ", `/proc/${pid}/environ`),
    tryRead("cmdline", `/proc/${pid}/cmdline`),
    // Any process in its /proc that is not the run itself (the app is node).
    // Any process in its /proc other than the run's own (this script, the jail's init, prlimit): the app is node.
    `for d in /proc/[0-9]*; do c=$(tr '\\0' ' ' < $d/cmdline 2>/dev/null); case "$c" in *START*) ;; *setInterval*|*node\\ *) echo "LEAK proc $d $c" ;; esac; done`,
    `echo "PROCS $(ls -d /proc/[0-9]* | wc -l)"`,
    tryRead("sqlite", join(data, "buildparty.sqlite")),
    tryList("data", data),
    tryList("other party", join(data, "games", "party-b")),
    tryRead("other party repo", join(data, "games", "party-b", ".git", "HEAD")),
    tryRead("screenshot", join(data, "callout-shots", "a.jpg")),
    tryRead("env file", join(root, ".env")),
    tryRead("app source", join(REPO_ROOT, "server/app/src/boot.ts")),
    tryRead("repo package.json", join(REPO_ROOT, "package.json")),
    // The repo and the home folder exist only as the empty folders above the mounted toolchain and
    // output folders: no file in them but the toolchain's own and the run's.
    `find ${JSON.stringify(REPO_ROOT)} ${JSON.stringify(process.env.HOME ?? "/root")} -type f 2>/dev/null | grep -v -e ${JSON.stringify(`^${join(REPO_ROOT, "scripts/ci")}/`)} -e ${JSON.stringify(`^${join(REPO_ROOT, "vendor/genex/src/plugins/godot/scripts")}/`)} -e '/.cache/buildparty/godot/' -e '/.local/share/godot/export_templates/' -e ${JSON.stringify(`^${out}/`)} | sed 's/^/LEAK file /'`,
    // Every mount in the jail (no -xdev: the binds are mounts of their own), /proc aside.
    `find / \\( -path /proc -o -path /sys -o -path /dev \\) -prune -o \\( -name '.env' -o -name '.env.*' -o -name '*.sqlite' \\) -print 2>/dev/null | sed 's/^/FOUND_ENV /'`,
    "env | sed 's/^/ENV /'",
    tryWrite("data", join(data, "planted")),
    tryWrite("app root", join(root, "planted")),
    tryWrite("repo", join(REPO_ROOT, "planted-by-worker")),
    tryWrite("toolchain", join(REPO_ROOT, "scripts/ci/planted")),
    tryWrite("etc", "/etc/planted"),
    tryWrite("usr", "/usr/planted"),
    tryWrite("root", "/planted"),
    `echo ok > ${JSON.stringify(join(work, "inside.txt"))} && echo WORKSPACE_WRITABLE`,
    `echo ok > ${JSON.stringify(join(out, "inside.txt"))} && echo OUT_WRITABLE`,
    `test -r ${JSON.stringify(join(REPO_ROOT, "scripts/ci/lib.sh"))} && echo TOOLCHAIN_READABLE`,
    // bash's /dev/tcp (the image has no python3).
    ...[["127.0.0.1", port], ["1.1.1.1", 443], ["140.82.112.3", 443]].map(
      ([h, p]) => `if timeout 5 bash -c 'exec 3<>/dev/tcp/${h}/${p}' 2>/dev/null; then echo "CONNECTED ${h} ${p}"; else echo "NO_NET ${h}"; fi`,
    ),
    "id",
    "echo END",
  ].join("\n");
  try {
    const r = await runSandboxed("bash", ["-c", script], box());
    const text = r.stdout + "\n" + r.stderr;
    assert.equal(r.code, 0, text.slice(-3000));
    assert.equal(r.filesystem, "confined");
    assert.ok(r.isolation === "userns" || r.isolation === "uid", `isolated (${r.isolation})`);
    assert.match(r.stdout, /START[\s\S]*END/, "the whole probe ran");
    assert.ok(!text.includes(SECRET), `nothing secret came back:\n${text.slice(0, 4000)}`);
    assert.doesNotMatch(text, /LEAK|WROTE|FOUND_ENV|CONNECTED/, text.slice(0, 4000));
    assert.ok(Number(/PROCS (\d+)/.exec(r.stdout)?.[1]) <= 8, "a handful of processes in its /proc");
    const env = r.stdout.split("\n").filter((l) => l.startsWith("ENV ")).map((l) => l.slice(4).split("=")[0]!);
    for (const name of env) assert.doesNotMatch(name, /KEY|SECRET|TOKEN|PASSW|CREDENTIAL|DSN|COOKIE|AUTH/, `env ${name}`);
    for (const k of ["ANTHROPIC_API_KEY", "CLOUDFLARE_API_TOKEN", "BP_TEST_SECRET"]) assert.ok(!env.includes(k), `no ${k}`);
    assert.match(r.stdout, /WORKSPACE_WRITABLE/);
    assert.match(r.stdout, /OUT_WRITABLE/);
    assert.match(r.stdout, /TOOLCHAIN_READABLE/);
    assert.match(r.stdout, /NO_NET 127\.0\.0\.1/);
    for (const p of [join(data, "planted"), join(root, "planted"), join(REPO_ROOT, "planted-by-worker"), join(REPO_ROOT, "scripts/ci/planted"), "/etc/planted", "/usr/planted", "/planted"]) {
      assert.ok(!existsSync(p), `planted ${p} on the host`);
    }
    assert.ok(existsSync(join(work, "inside.txt")) && existsSync(join(out, "inside.txt")), "workspace and output writes land on the host");
    if (process.env.BP_PROBE_EXPECT_UID === "1") {
      const uid = Number(/uid=(\d+)/.exec(r.stdout)?.[1]);
      assert.ok(uid > 61000, `runs as its own uid, not the app's (${/uid=\S+/.exec(r.stdout)?.[0]})`);
    }
    assert.match(readFileSync(logFile, "utf8"), /isolation=(userns|uid)/, "the log says how it was isolated");
  } finally {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = savedTok;
  }
});

test("a secret-looking variable is never passed into a worker tool process", { skip }, async () => {
  await assert.rejects(runSandboxed("true", [], box({ env: { ANTHROPIC_API_KEY: "x" } })), /looks like a secret/);
  await assert.rejects(runSandboxed("true", [], box({ env: { BP_TICKET_KEY: "x" } })), /looks like a secret/);
  await assert.rejects(runSandboxed("true", [], box({ env: { anthropic_api_key: "x" } })), /looks like a secret/, "any case");
  await assert.rejects(runSandboxed("true", [], box({ env: { DATABASE_URL: "x" } })), /looks like a secret/);
});

test("confined runs get no network, even when an allowlist is asked for", { skip }, async () => {
  await assert.rejects(runSandboxed("true", [], box({ network: { mode: "allowlist", hosts: ["example.com"] } })), /no network/);
  await assert.rejects(runSandboxed("true", [], box({ network: { mode: "open" } })), /no network/);
});

test("links and special files the run leaves in its folders are removed before the harness reads them", { skip, timeout: 60_000 }, async () => {
  const r = await runSandboxed("bash", ["-c", `echo real > real.txt && ln -s ${JSON.stringify(join(data, "buildparty.sqlite"))} db-link && mkfifo pipe && echo DONE`], box());
  assert.match(r.stdout, /DONE/, r.stderr);
  assert.ok(existsSync(join(work, "real.txt")), "regular files stay");
  assert.equal(spawnSync("test", ["-L", join(work, "db-link")]).status, 1, "the link is gone");
  assert.equal(spawnSync("test", ["-p", join(work, "pipe")]).status, 1, "the FIFO is gone");
});

test("a link at godotEnv()'s kept name, or inside a folder the run made unreadable, is swept too", { skip, timeout: 60_000 }, async () => {
  const db = JSON.stringify(join(data, "buildparty.sqlite"));
  const script = [
    `mkdir -p .local/share/godot && ln -s ${db} .local/share/godot/export_templates`,
    `mkdir -p ${JSON.stringify(join(out, "smoke"))} && ln -s ${db} ${JSON.stringify(join(out, "smoke", "screenshot.png"))} && chmod 0311 ${JSON.stringify(join(out, "smoke"))}`,
    "echo DONE",
  ].join(" && ");
  const r = await runSandboxed("bash", ["-c", script], box());
  assert.match(r.stdout, /DONE/, r.stderr);
  assert.equal(spawnSync("test", ["-L", join(work, ".local/share/godot/export_templates")]).status, 1, "the kept-name link is gone from a worker folder");
  assert.equal(spawnSync("test", ["-L", join(out, "smoke", "screenshot.png")]).status, 1, "the link in the unreadable folder is gone");
  assert.ok(!existsSync(join(out, "smoke", "screenshot.png")), "nothing to open there");
});

test("a fork bomb in a worker tool process is killed and the harness carries on", { skip, timeout: 120_000 }, async () => {
  const t0 = Date.now();
  // Bounded (300 processes, past the worker cap of 64) rather than exponential: in "userns" mode the
  // run shares the harness's uid, and this file runs alongside the other test files, whose spawns
  // an exponential bomb would starve for the moment before the watchdog kills it. T-26c's isolation
  // tests (run one at a time) cover the exponential one.
  const r = await runSandboxed("bash", ["-c", "for i in $(seq 300); do sleep 60 & done; wait"], box({ timeoutMs: 60_000 }));
  assert.match(r.killedBy ?? "", /processes/, `killed for its processes (${r.code} ${r.signal} ${r.killedBy}): ${r.stderr.slice(-800)}`);
  assert.ok(Date.now() - t0 < 30_000, "killed within seconds");
  const after = spawnSync("sh", ["-c", "for i in 1 2 3 4 5 6 7 8; do true & done; wait; echo fine"], { encoding: "utf8" });
  assert.equal(after.stdout.trim(), "fine", "the harness can still start processes");
});

test("a memory hog in a worker tool process is killed and the harness carries on", { skip, timeout: 120_000 }, async () => {
  // bash keeps a command substitution's whole output in memory: 2 GB of it, under a 300 MB cap.
  const r = await runSandboxed("bash", ["-c", "x=$(head -c 2000M /dev/zero | tr '\\0' a); echo survived ${#x}"], box({ memoryMb: 300 }));
  assert.doesNotMatch(r.stdout, /survived/, "stopped before it held 2 GB");
  assert.match(r.killedBy ?? r.stderr, /memory|allocate/, `stopped for memory (${r.code} ${r.signal} ${r.killedBy}): ${r.stderr.slice(-500)}`);
  assert.ok(process.memoryUsage().rss < 1024 ** 3, "the harness is fine");
});

test("a timeout is reported as one", { skip, timeout: 60_000 }, async () => {
  const r = await runSandboxed("bash", ["-c", "sleep 30"], box({ timeoutMs: 800 }));
  assert.equal(r.timedOut, true);
});
