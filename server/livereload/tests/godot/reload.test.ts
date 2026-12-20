// T-20 acceptance, with real Godot: the platformer kit (T-19) as a party world
// run by the real LocalGameHost (T-22), 2 headless clients, and all three
// reload paths. Times each path; writes build/livereload/timings.json.
//   1. live patch: the hero's speed doubles (scripts/player.gd) while both
//      players keep their place and coins; both clients run the new speed.
//   2. restart: an autoload changes (scripts/sfx.gd): snapshot, new process,
//      restore; clients show "world updating...", come back on the new build.
//   3. broken patch: kit/player.gd no longer parses: the server rolls back,
//      the world keeps running, clients never change, the failure is logged.
//   T-20b: a patch that adds a broken new script rolls back cleanly and the
//   folder is reverted (the next good change goes live); going back to an
//   older build (T-16 rollback) is a live patch everyone converges on.
// Needs GODOT (scripts/ci/install-godot.sh); skipped without it.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { attachPlayProxy, LocalGameHost, PortPool } from "../../../gamehost/src/index.ts";
import { LONG_TEST_LIFE_S, TEST_WORLD_VERIFY_KEY, worldTicket } from "../../../gamehost/tests/world-ticket.ts";
import { portIsFree } from "../../../gamehost/src/util.ts";
import { LiveReload, type ReloadResult } from "../../src/index.ts";

const GODOT = process.env.GODOT;
const REPO = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const KIT = join(REPO, "games/_kits/platformer");
const DRIVER = fileURLToPath(new URL("./fixtures/test_driver.gd", import.meta.url));
/** T-20c: an autoload that makes the world server exit about 1 s after it listens. */
const LISTENS_THEN_DIES = fileURLToPath(new URL("./fixtures/listens_then_dies.gd", import.meta.url));
const PARTY = "p-reload";
/** T-24d: the world takes signed world tickets (as the party server runs it); each friend has their own. */
const TICKET_KEY = randomBytes(32);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Seen {
  t: number;
  pid: number;
  mode: string;
  me: number;
  version: { base: string; patches: string[] };
  overlay: string;
  players: Record<string, { peer: string; pos: [number, number]; vel: [number, number]; coins: number; hearts: number; member?: string }>;
  /** T-20d: Net.status() of this peer. */
  net?: { phase: string; text: string; tries: number; reason: string };
}

const root = mkdtempSync(join(tmpdir(), "bp-livereload-"));
// T-26c: the game server is sandboxed and may write only folders it is given: its test control files live here.
const ctl = join(root, "ctl");
mkdirSync(ctl, { recursive: true });
/** Where a driver's control files are: the server's in ctl (given to it as writable), the clients' (not sandboxed) in root. */
const ctlDir = (name: string) => (name === "server" ? ctl : root);
const out = join(REPO, "build/livereload");
const procs: ChildProcess[] = [];
const notices: string[] = [];
const lines: string[] = [];
const failed: ReloadResult[] = [];
const updated: ReloadResult[] = [];
const timings: Record<string, number> = {};
let host: LocalGameHost;
let lr: LiveReload;
let http: Server;
let httpPort = 0;
let cmdSeq = 0;
let logCopy: NodeJS.Timeout | undefined;

function copyServerLog(): void {
  try {
    writeFileSync(join(root, "server.log"), host.logs(PARTY, 5000).map((l) => `[${l.stream}] ${l.line}`).join("\n"));
  } catch {
    /* the folder is gone (after) */
  }
}
let startedToken = "";
/** T-20c: byte ranges of each client log written during the "listens, then dies" test (its reconnect lines are allowed there only). */
const dyingWindow: Record<string, [number, number]> = {};
const logSize = (n: string) => (existsSync(join(root, `${n}.log`)) ? statSync(join(root, `${n}.log`)).size : 0);
/** Patch files whose first download gets a 503 (one client's failure). */
const failFirst = new Set<string>();
/** Patch files whose downloads wait until `holdUntil()` is true (a slow download). */
const held = new Set<string>();
let holdUntil: () => boolean = () => true;
let onHeld: () => void = () => {};

function godot(args: string[], log?: string): ChildProcess {
  const fd = log ? openSync(log, "a") : "ignore";
  const child = spawn(GODOT!, args, { stdio: ["ignore", fd, fd], env: { ...process.env, XDG_DATA_HOME: mkdtempSync(join(root, "xdg-")) } });
  procs.push(child);
  return child;
}

function importDir(dir: string): void {
  const r = spawnSync(GODOT!, ["--headless", "--path", dir, "--import"], { encoding: "utf8", timeout: 300_000 });
  assert.equal(r.status, 0, `import ${dir} failed:\n${r.stdout}\n${r.stderr}`);
}

/** A copy of the kit with the Reload addon and the test driver registered. */
function makeV1(dir: string): void {
  cpSync(KIT, dir, { recursive: true, filter: (s) => !/\/(\.godot|build|addons\/gut|addons\/buildparty_ci)$/.test(s) });
  const r = spawnSync("python3", [join(REPO, "scripts/game/sync_reload.py"), dir, "--register"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  mkdirSync(join(dir, "addons/bp_test"), { recursive: true });
  cpSync(DRIVER, join(dir, "addons/bp_test/test_driver.gd"));
  const pg = join(dir, "project.godot");
  writeFileSync(pg, readFileSync(pg, "utf8").replace(/^(Reload=.*)$/m, '$1\nTestDriver="*res://addons/bp_test/test_driver.gd"'));
}

/** The next build: a copy of `from` (with its import cache, like a merged game folder) plus one edit. */
function nextBuild(from: string, to: string, file: string, edit: (s: string) => string): void {
  cpSync(from, to, { recursive: true });
  const f = join(to, file);
  const before = readFileSync(f, "utf8");
  const after = edit(before);
  assert.notEqual(after, before, `edit of ${file} changed nothing`);
  writeFileSync(f, after);
}

function listPatches(): string[] {
  const dir = join(root, "patches", PARTY);
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".pck")) : [];
}

function seen(name: string): Seen | undefined {
  try {
    return JSON.parse(readFileSync(join(ctlDir(name), `out-${name}.json`), "utf8")) as Seen;
  } catch {
    return undefined;
  }
}

function command(name: string, cmd: Record<string, unknown>): void {
  // Atomic (tmp + rename): the driver polls this file and must never read it half-written.
  const file = join(ctlDir(name), `cmd-${name}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...cmd, seq: ++cmdSeq }));
  renameSync(`${file}.tmp`, file);
}

async function until<T>(what: string, fn: () => T | undefined | false, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(100);
  }
  const views = ["server", "ana", "ben", "cy", "dee"].map((n) => `${n}: ${JSON.stringify(seen(n))}`).join("\n");
  throw new Error(`timed out waiting for ${what}${last ? ` (${(last as Error).message})` : ""}\n${views}\n${tail()}`);
}

function tail(): string {
  return ["server", "ana", "ben", "cy", "dee"]
    .map((n) => {
      const f = join(root, `${n}.log`);
      return existsSync(f) ? `--- ${n}.log\n${readFileSync(f, "utf8").split("\n").slice(-25).join("\n")}` : "";
    })
    .join("\n");
}

let VIEWS = ["server", "ana", "ben"];
const near = (a: number[], b: number[], tol: number) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) <= tol;

/** The running world's own status (Reload's status.json in the newest launch's control folder). */
function worldStatus(): { current?: number; version?: { base: string; patches: string[] } } | undefined {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else if (e.name === "status.json") files.push(join(d, e.name));
    }
  };
  walk(join(root, "data"));
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  try {
    return files[0] ? JSON.parse(readFileSync(files[0], "utf8")) : undefined;
  } catch {
    return undefined;
  }
}

/** Every view (server, Ana, Ben) sees both heroes, on the given version. */
function allOn(version: { base: string; patches: number }, views = VIEWS): boolean {
  return views.every((n) => {
    const s = seen(n);
    return s && s.version.base === version.base && s.version.patches.length === version.patches && Object.keys(s.players).includes("Ana") && Object.keys(s.players).includes("Ben") && s.overlay === "";
  });
}

/** Ana runs right until the server sees her speed; returns it as seen by server, Ana and Ben. */
async function runSpeed(): Promise<number[]> {
  command("ana", { input: [1, 0] });
  const speeds = await until("Ana running", () => {
    const v = ["server", "ana", "ben"].map((n) => seen(n)?.players.Ana?.vel[0] ?? 0);
    return v.every((x) => x > 1) && Math.abs(v[0]! - v[1]!) < 0.5 && Math.abs(v[0]! - v[2]!) < 0.5 ? v : false;
  });
  command("ana", { input: [0, 0] });
  await until("Ana stopped", () => ["server", "ana", "ben"].every((n) => Math.abs(seen(n)?.players.Ana?.vel[0] ?? 1) < 0.01));
  await sleep(400);
  return speeds;
}

/** A friend's client on their own copy of v1 (headless; Cy renders when there is a display, for screenshots). */
function startClient(name: string, base = "v1"): void {
  const n = name.toLowerCase();
  const render = name === "Cy" && process.env.DISPLAY;
  godot(
    [...(render ? ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy", "--resolution", "960x540"] : ["--headless"]),
      "--path", join(root, `bases/${base}`), "--", `--url=ws://127.0.0.1:${httpPort}/play/${PARTY}?ticket=${worldTicket(TICKET_KEY, PARTY, `m-${n}`, 6 * 3600)}`, `--token=${startedToken}`, `--name=${name}`,
      `--reload-base=${base}`, `--reload-http=http://127.0.0.1:${httpPort}`, `--reload-bases=${join(root, "bases")}`,
      `--test-cmd=${join(root, `cmd-${n}.json`)}`, `--test-out=${join(root, `out-${n}.json`)}`,
      ...(render ? [`--test-shots=${join(out, "shots")}`] : [])],
    join(root, `${n}.log`),
  );
}

before(async () => {
  if (!GODOT) return;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const v1 = join(root, "games/v1");
  makeV1(v1);
  importDir(v1);
  // Clients run their own copy of each build (<bases>/<version>), like a web page would.
  mkdirSync(join(root, "bases"), { recursive: true });
  cpSync(v1, join(root, "bases/v1"), { recursive: true });

  const patchDir = join(root, "patches");
  http = createServer((req, res) => {
    const m = /^\/patches\/([\w-]+)\/([\w-]+\.pck)$/.exec(req.url ?? "");
    const file = m ? join(patchDir, m[1]!, m[2]!) : "";
    if (!file || !existsSync(file)) return void res.writeHead(404).end();
    if (failFirst.delete(m![2]!)) return void res.writeHead(503).end();
    const send = () => {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
      createReadStream(file).pipe(res);
    };
    if (!held.has(m![2]!)) return send();
    onHeld();
    const wait = setInterval(() => {
      if (holdUntil()) clearInterval(wait), send();
    }, 20);
  });
  // Clients join through T-22's /play proxy, as on the app's origin: its URL
  // stays the same when the restart path moves the world to a new port.
  attachPlayProxy(http, { target: (id) => host.target(id) });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  httpPort = (http.address() as { port: number }).port;

  let from = 30000 + Math.floor(Math.random() * 20000);
  while (!(await portIsFree(from)) || !(await portIsFree(from + 1))) from += 2;
  lr = new LiveReload({
    godot: GODOT,
    workDir: join(root, "work"),
    patchDir,
    patchUrl: (party, file) => `/patches/${party}/${file}`,
    host: { start: (r) => host.start(r), status: (id) => host.status(id) },
    notice: (_p, text) => notices.push(text),
    statusLine: (_p, line) => lines.push(line),
    failureLog: join(root, "reload-failures.jsonl"),
    onFailed: (_p, _req, r) => failed.push(r),
    onUpdated: (_p, _req, r) => updated.push(r),
  });
  host = new LocalGameHost({
    ports: new PortPool(from, from + 1),
    dataRoot: join(root, "data"),
    reload: lr.hook(),
    worldVerifyKey: TEST_WORLD_VERIFY_KEY, worldTicketMaxLifeS: LONG_TEST_LIFE_S,
    readyTimeoutMs: 60_000,
    maxRestarts: 1,
    restartDelayMs: 200,
    memoryMb: 0,
    cpuPercent: 0,
    launch: (i) => {
      if (!i.projectDir) return undefined;
      return {
        cmd: GODOT,
        args: ["--headless", "--path", i.projectDir, "--", "--server", `--port=${i.port}`, `--token=${i.token}`, `--max-players=${i.maxPlayers}`,
          `--test-cmd=${join(ctl, "cmd-server.json")}`, `--test-out=${join(ctl, "out-server.json")}`],
        write: [ctl],
      };
    },
  });
  // The host keeps the server's output in its log book; copy it to a file for failures.
  logCopy = setInterval(copyServerLog, 500);
  logCopy.unref();

  await lr.track(PARTY, { gameSlug: "platformer", dir: v1, version: "v1" });
  const started = await host.start({ partyId: PARTY, gameSlug: "platformer", version: "v1" });
  startedToken = started.token;
  await until("server running", () => host.status(PARTY)?.status === "running", 90_000);
  for (const name of ["Ana", "Ben"]) startClient(name);
  await until("both friends in the world", () => allOn({ base: "v1", patches: 0 }), 60_000);
});

after(async () => {
  if (logCopy) clearInterval(logCopy);
  if (host) copyServerLog();
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  // Restarted clients are new processes (Godot's restart-on-exit): stop them by their own pid.
  for (const n of ["ana", "ben", "cy", "dee"]) {
    const pid = seen(n)?.pid;
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
  }
  await host?.close();
  http?.close();
  if (Object.keys(timings).length) writeFileSync(join(out, "timings.json"), JSON.stringify(timings, null, 2) + "\n");
  for (const f of ["server.log", "ana.log", "ben.log", "cy.log", "dee.log", "reload-failures.jsonl"]) {
    if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
  }
  writeFileSync(join(out, "notices.txt"), notices.join("\n") + "\n");
  if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
});

test("live patch: the hero runs twice as fast; places and coins stay; every client converges", { skip: !GODOT, timeout: 180_000 }, async () => {
  const [old] = await runSpeed();
  assert.ok(Math.abs(old! - 200) < 0.5, `v1 speed is 200, saw ${old}`);
  command("server", { coins: { Ana: 7, Ben: 3 } });
  await until("coins everywhere", () => ["server", "ana", "ben"].every((n) => seen(n)?.players.Ana?.coins === 7 && seen(n)?.players.Ben?.coins === 3));
  const before = seen("server")!.players;

  const v2 = join(root, "games/v2");
  nextBuild(join(root, "games/v1"), v2, "scripts/player.gd", (s) => s.replace("const SPEED := 200.0", "const SPEED := 400.0"));
  const r = await lr.apply({ partyId: PARTY, gameDir: v2, version: "v2", who: "Ana", task: "make the hero twice as fast" });
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "live");
  assert.deepEqual(r.files, ["res://scripts/player.gd"]);
  assert.equal(r.lagging, 0, "both clients confirmed the swap");
  timings.live_ms = r.ms;
  timings.live_build_ms = r.buildMs;
  console.log(`TIMING live patch: ${r.ms} ms (patch build ${r.buildMs} ms)`);
  assert.ok(r.ms < 30_000, `live patch took ${r.ms} ms, over 30 s`);

  await until("everyone on v1 + 1 patch, places and coins back", () =>
    allOn({ base: "v1", patches: 1 }) &&
    ["server", "ana", "ben"].every((n) => {
      const p = seen(n)!.players;
      return ["Ana", "Ben"].every((who) => near(p[who]!.pos, before[who]!.pos, 2) && p[who]!.coins === before[who]!.coins);
    }),
  );
  const ids = ["server", "ana", "ben"].map((n) => seen(n)!.version.patches[0]);
  assert.ok(ids.every((id) => id === r.patch), `versions converge on ${r.patch}: ${ids}`);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `everyone sees the new speed 400: ${speeds}`);
  assert.match(notices.at(-1) ?? "", /^Live update in \d+\.\d s: scripts\/player\.gd \(asked by Ana: "make the hero twice as fast"\)\.$/);
  assert.match(lines.at(-1) ?? "", /^Live update: scripts\/player\.gd in /);
});

test("late joiner and a failed download: both catch up on the patches and converge", { skip: !GODOT, timeout: 180_000 }, async () => {
  startClient("Cy");
  VIEWS = ["server", "ana", "ben", "cy"];
  await until("Cy caught up on v1 + 1 patch", () => allOn({ base: "v1", patches: 1 }) && seen("cy")!.players.Cy && seen("server")!.players.Cy, 60_000);
  assert.match(readFileSync(join(root, "cy.log"), "utf8"), /Reload: caught up to/);
  assert.equal(seen("cy")!.version.patches[0], seen("server")!.version.patches[0]);

  // The next patch: the first client to fetch it gets an HTTP 503, so it is
  // not ready in time and does a full reconnect (leave, catch up, join).
  const v2b = join(root, "games/v2b");
  nextBuild(join(root, "games/v2"), v2b, "scripts/player.gd", (x) => x.replace("const JUMP_VELOCITY := -560.0", "const JUMP_VELOCITY := -600.0"));
  const before = seen("server")!.players;
  const old = new Set(listPatches());
  const watch = setInterval(() => {
    for (const f of listPatches()) if (!old.has(f)) old.add(f) && failFirst.add(f);
  }, 10);
  let r: ReloadResult;
  try {
    r = await lr.apply({ partyId: PARTY, gameDir: v2b, version: "v2b", who: "Cy", task: "higher jumps" });
  } finally {
    clearInterval(watch);
  }
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "live");
  assert.equal(r.lagging, 1, "one client missed the swap and reconnects");
  await until("all four views on v1 + 2 patches", () => allOn({ base: "v1", patches: 2 }) && ["Ana", "Ben", "Cy"].every((w) => seen("server")!.players[w]), 60_000);
  for (const who of ["Ana", "Ben"]) {
    await until(`${who} back in place`, () => near(seen("server")!.players[who]!.pos, before[who]!.pos, 2) && seen("server")!.players[who]!.coins === before[who]!.coins);
  }
  const logs = ["ana", "ben", "cy"].map((n) => readFileSync(join(root, `${n}.log`), "utf8")).join("\n");
  assert.match(logs, /download of p2-\w+ failed \(result 0, HTTP 503\)/);
  timings.live_with_reconnect_ms = r.ms;
  console.log(`TIMING live patch with one client reconnecting: ${r.ms} ms`);
});

test("crash restart: the server comes back with its live patches, once; clients rejoin on their own", { skip: !GODOT, timeout: 180_000 }, async () => {
  const pid = host.pid(PARTY)!;
  const want = seen("server")!.version;
  assert.equal(want.patches.length, 2);
  process.kill(pid, "SIGKILL");
  await until("a new server process running", () => host.status(PARTY)?.status === "running" && host.pid(PARTY) !== pid, 60_000);
  await until("server and every client back on the same base and patches", () =>
    allOn({ base: "v1", patches: 2 }) && JSON.stringify(seen("server")!.version) === JSON.stringify(want) && seen("server")!.players.Cy,
  60_000);
  // The last patch request is still in the control folder: it must not run again.
  await sleep(1500);
  assert.deepEqual(seen("server")!.version, want, "the old request.json was not replayed");
  assert.match(readFileSync(join(root, "server.log"), "utf8"), /Reload: loaded 2 live patch\(es\) on base v1/);
  assert.deepEqual(lr.version(PARTY), want);
  // T-20b: the patches are not only listed but run (they were mapped after the main scene loaded before).
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `the restarted server runs its live patches: ${speeds}`);
});

test("restart path: an autoload change restarts the world with its state; clients come back", { skip: !GODOT, timeout: 240_000 }, async () => {
  const before = seen("server")!.players;
  const oldPid = host.pid(PARTY);
  const v3 = join(root, "games/v3");
  nextBuild(join(root, "games/v2b"), v3, "scripts/sfx.gd", (s) => `${s}\n# T-20 test: an autoload change takes the restart path\n`);
  cpSync(v3, join(root, "bases/v3"), { recursive: true }); // the "web build" clients reload into
  const r = await lr.apply({ partyId: PARTY, gameDir: v3, version: "v3", who: "Ben", task: "quieter sounds" });
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "restart");
  assert.match(r.reasons.join(" "), /autoload Sfx/);
  assert.equal(r.lagging, undefined, "both clients came back on the new build");
  assert.notEqual(host.pid(PARTY), oldPid, "a new game server process");
  timings.restart_ms = r.ms;
  timings.restart_build_ms = r.buildMs;
  timings.restart_downtime_ms = r.ms - r.buildMs;
  console.log(`TIMING restart: ${r.ms} ms (copy and import ${r.buildMs} ms, snapshot to clients back ${r.ms - r.buildMs} ms)`);
  assert.ok(r.ms - r.buildMs < 15_000, `restart took ${r.ms - r.buildMs} ms from snapshot to clients back, over 15 s`);
  await until("everyone on v3, places and coins restored", () =>
    allOn({ base: "v3", patches: 0 }) &&
    ["server", "ana", "ben"].every((n) => {
      const p = seen(n)!.players;
      return ["Ana", "Ben"].every((who) => near(p[who]!.pos, before[who]!.pos, 2) && p[who]!.coins === before[who]!.coins);
    }),
  );
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `the live patch's speed survived the restart (it is in v3): ${speeds}`);
  assert.match(readFileSync(join(root, "ana.log"), "utf8"), /Reload: restarting on base v3/);
  assert.match(notices.at(-1) ?? "", /^World restarted on the new version in \d+\.\d s: autoload Sfx \(scripts\/sfx\.gd\) \(asked by Ben: "quieter sounds"\)\.$/);
});

test("broken patch: the server rolls back, the world keeps running, the failure is logged", { skip: !GODOT, timeout: 180_000 }, async () => {
  const before = seen("server")!;
  const pid = host.pid(PARTY);
  const v4 = join(root, "games/v4");
  nextBuild(join(root, "games/v3"), v4, "kit/player.gd", (s) => s.replace("func respawn() -> void:", "func respawn() -> void\n\tthis is not gdscript ("));
  const r = await lr.apply({ partyId: PARTY, gameDir: v4, version: "v4", who: "Ana", task: "broken on purpose" });
  assert.equal(r.ok, false);
  assert.equal(r.path, "live");
  assert.equal(r.rolledBack, true, r.error);
  assert.match(r.error ?? "", /kit\/player\.gd/);
  timings.rollback_ms = r.ms;
  console.log(`TIMING rollback: ${r.ms} ms`);
  assert.equal(host.pid(PARTY), pid, "same process: no restart");
  assert.equal(host.status(PARTY)?.status, "running");
  assert.deepEqual(lr.version(PARTY), { base: "v3", patches: [] });
  await sleep(1000);
  assert.ok(allOn({ base: "v3", patches: 0 }), "nobody moved off v3");
  const now = seen("server")!.players;
  for (const who of ["Ana", "Ben"]) assert.ok(near(now[who]!.pos, before.players[who]!.pos, 2), `${who} stayed put`);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `the world still plays on the old code: ${speeds}`);
  assert.equal(failed.length, 1);
  const log = readFileSync(join(root, "reload-failures.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(log.length, 1);
  assert.equal(log[0].stage, "hot-reload");
  assert.equal(log[0].task, "broken on purpose");
  assert.match(log[0].signature, /kit\/player\.gd/);
  assert.match(notices.at(-1) ?? "", /could not go live: .*kit\/player\.gd.*The world went back to the version before it; the task goes back to the queue\.$/);
});

test("restart to a build that does not start: the old build comes back from the snapshot, same token", { skip: !GODOT, timeout: 180_000 }, async () => {
  const before = seen("server")!.players;
  const token = host.status(PARTY)!.token;
  const v5 = join(root, "games/v5");
  // T-15d: the build dies in the autoload's _ready, before the main scene's
  // _ready (where the kit's world calls Net.start_server), so it never listens.
  // (get_tree().quit() only ends the process after the first frame, in which
  // the world's _ready ran: Net listened for a moment,
  // the host's probe could call it running, and a reconnecting client then got
  // a 502 from a world already exiting. That was main's CI flake.)
  nextBuild(join(root, "games/v3"), v5, "scripts/sfx.gd", (x) =>
    x.replace("func _ready() -> void:\n", 'func _ready() -> void:\n\tif OS.get_cmdline_user_args().has("--server"):\n\t\tOS.kill(OS.get_process_id())  # T-20 test: this build never starts\n'),
  );
  const v5Running: string[] = [];
  const stopWatching = host.onChange((info) => {
    if (info.version === "v5" && info.status === "running") v5Running.push(info.status);
  });
  const r = await lr.apply({ partyId: PARTY, gameDir: v5, version: "v5", who: "Ben", task: "a build that crashes" }).finally(stopWatching);
  assert.deepEqual(v5Running, [], "the crashing build never reports running (T-15d)");
  assert.equal(r.ok, false);
  assert.equal(r.path, "restart");
  assert.equal(r.rolledBack, true, r.error);
  timings.restart_fallback_ms = r.ms;
  console.log(`TIMING restart to a crashing build, then back on the old one: ${r.ms} ms`);
  assert.deepEqual(lr.version(PARTY), { base: "v3", patches: [] });
  await until("v3 running again", () => host.status(PARTY)?.status === "running" && host.status(PARTY)?.version === "v3", 60_000);
  assert.equal(host.status(PARTY)!.token, token, "the fallback keeps the party's token");
  await until("everyone back on v3 with places and coins", () =>
    allOn({ base: "v3", patches: 0 }) &&
    ["server", "ana", "ben"].every((n) => {
      const p = seen(n)!.players;
      return ["Ana", "Ben"].every((who) => near(p[who]!.pos, before[who]!.pos, 2) && p[who]!.coins === before[who]!.coins);
    }),
  60_000);
  assert.equal(failed.length, 2);
  assert.match(notices.at(-1) ?? "", /could not go live: .*The world went back to the version before it/);
});

test("T-20c: restart to a build that listens, then dies: not ok, rolled back, the queue would settle failed", { skip: !GODOT, timeout: 180_000 }, async () => {
  const before = seen("server")!.players;
  const token = host.status(PARTY)!.token;
  const failedBefore = failed.length;
  const updatedBefore = updated.length;
  // The old quit(3)-after-a-frame style, a second later: the world listens,
  // the host's port probe calls it running, and then it exits.
  const v5b = join(root, "games/v5b");
  cpSync(join(root, "games/v3"), v5b, { recursive: true });
  mkdirSync(join(v5b, "addons/bp_test"), { recursive: true });
  cpSync(LISTENS_THEN_DIES, join(v5b, "addons/bp_test/listens_then_dies.gd"));
  const pg = join(v5b, "project.godot");
  writeFileSync(pg, readFileSync(pg, "utf8").replace(/^(TestDriver=.*)$/m, '$1\nListensThenDies="*res://addons/bp_test/listens_then_dies.gd"'));
  // No client build of v5b (as for T-15d's v5): clients keep their v3 build.
  // T-20d: a client that reaches v5b while it runs is told the world runs a
  // build it has no copy of; it keeps reconnecting (Net) and follows the
  // world back to v3 after the rollback, with no manual rejoin.
  const pidsBefore = Object.fromEntries(["ana", "ben", "cy"].map((n) => [n, seen(n)?.pid]));
  // (By member id: a hero's display name can still read "Player N" until its name syncs.)
  const membersBefore = Object.values(seen("server")!.players).map((p) => p.member ?? "").sort();
  const v5bRunning: string[] = [];
  const stopWatching = host.onChange((info) => {
    if (info.version === "v5b" && info.status === "running") v5bRunning.push(info.status);
  });
  for (const n of ["ana", "ben", "cy", "dee"]) dyingWindow[n] = [logSize(n), Infinity];
  // Closed again in the finally at the end, so a failure here never leaves the allowance open.
  try {
    let r: ReloadResult;
    try {
      r = await lr.apply({ partyId: PARTY, gameDir: v5b, version: "v5b", who: "Ben", task: "a build that listens, then dies" });
    } finally {
      stopWatching();
    }
    assert.ok(v5bRunning.length > 0, "the build listened: the host called it running (the case T-20 used to commit)");
    assert.equal(r.ok, false, "a build that dies after it listens is not live");
    assert.equal(r.path, "restart");
    assert.equal(r.rolledBack, true, r.error);
    assert.match(r.error ?? "", /crashed|stopped|did not come back/);
    timings.restart_listens_then_dies_ms = r.ms;
    console.log(`TIMING restart to a build that listens then dies, then back on the old one: ${r.ms} ms (${r.error})`);
    assert.deepEqual(lr.version(PARTY), { base: "v3", patches: [] }, "v5b was never committed");
    assert.equal(updated.length, updatedBefore, "no onUpdated: nothing announces it live");
    assert.equal(failed.length, failedBefore + 1, "reported as failed once");
    await until("v3 running again", () => host.status(PARTY)?.status === "running" && host.status(PARTY)?.version === "v3", 60_000);
    assert.equal(host.status(PARTY)!.token, token, "the fallback keeps the party's token");
    // The world is back on v3 with the snapshot's state (the server's own view).
    await until("the server's world restored on v3", () => seen("server")?.version.base === "v3" && seen("server")!.pid !== 0, 60_000);
    // T-20d: every friend comes back on their own, on v3, within 15 s of the
    // rollback, in the same game process (no manual rejoin), as the same member,
    // with their place and coins.
    const backFrom = Date.now();
    // T-97: "everyone" includes Cy: the server's view must list all three members again and every
    // friend must say connected. allOn looks at Ana and Ben only, so Cy's reconnect could still be
    // on its way when the checks below ran (seen on busy runners: members [m-ana, m-ben]).
    const membersNow = () => Object.values(seen("server")?.players ?? {}).map((p) => p.member ?? "").sort();
    await until("everyone back on v3 with places and coins, on their own", () =>
      allOn({ base: "v3", patches: 0 }) &&
      ["server", "ana", "ben"].every((n) => {
        const p = seen(n)!.players;
        return ["Ana", "Ben"].every((who) => near(p[who]!.pos, before[who]!.pos, 2) && p[who]!.coins === before[who]!.coins);
      }) &&
      JSON.stringify(membersNow()) === JSON.stringify(membersBefore) &&
      ["ana", "ben", "cy"].every((n) => seen(n)?.net?.phase === "connected"),
    15_000);
    timings.restart_listens_then_dies_back_ms = Date.now() - backFrom;
    console.log(`TIMING rollback done to every friend back on v3: ${Date.now() - backFrom} ms`);
    for (const n of ["ana", "ben", "cy"]) {
      assert.equal(seen(n)?.pid, pidsBefore[n], `${n}: the same game process, nobody rejoined by hand`);
      assert.equal(seen(n)?.version.base, "v3");
    }
    // Same members: the restored world knows every friend by their ticket's member id, each once.
    const membersAfter = Object.values(seen("server")!.players).map((p) => p.member ?? "").sort();
    assert.deepEqual(membersAfter, membersBefore);
    assert.deepEqual(membersBefore, ["m-ana", "m-ben", "m-cy"]);
    for (const n of ["ana", "ben", "cy"]) assert.equal(seen(n)?.net?.phase, "connected", `${n}: ${JSON.stringify(seen(n)?.net)}`);
    const during = (n: string) => readFileSync(join(root, `${n}.log`), "utf8").slice(dyingWindow[n]![0]);
    for (const n of ["ana", "ben", "cy"]) assert.match(during(n), /Net: lost the world \(.+\); reconnecting/);
    // Who reached the dying build while it ran (the stranded case before T-20d) and followed the world back.
    const reached = ["ana", "ben", "cy"].filter((n) => /the world runs build v5b/.test(during(n)));
    console.log(`T-20d: reached v5b while it ran: ${reached.join(", ") || "nobody"}`);
    // The case this test exists for: a friend followed the dying build first, and still came back.
    assert.ok(reached.length >= 1, "nobody reached the dying build: the stranded case was not exercised");
    assert.match(notices.at(-1) ?? "", /could not go live: .*The world went back to the version before it/);
    // Stays rolled back: the host is not left crash-restarting v5b.
    await sleep(2000);
    assert.equal(host.status(PARTY)?.version, "v3");
    assert.equal(host.status(PARTY)?.status, "running");
  } finally {
    for (const n of ["ana", "ben", "cy", "dee"]) dyingWindow[n]![1] = logSize(n);
  }
});

test("a friend who joins on the current version while a patch is prepared still gets it", { skip: !GODOT, timeout: 180_000 }, async () => {
  // Everyone is on v3 (no patches). Dee starts on v3 too, so their hello
  // matches the server's version, but it arrives while the next patch's
  // downloads are held: Dee was never asked to prepare it and must not be
  // left on the old version.
  const updatesBefore = updated.length;
  const v6 = join(root, "games/v6");
  nextBuild(join(root, "games/v3"), v6, "scripts/player.gd", (x) => x.replace(/const JUMP_VELOCITY := -?[\d.]+/, "const JUMP_VELOCITY := -620.0"));
  const old = new Set(listPatches());
  let deeStarted = 0;
  let deeInAt = 0;
  // The first held download means the others were asked to prepare: Dee starts now.
  onHeld = () => {
    if (deeStarted) return;
    deeStarted = Date.now();
    startClient("Dee", "v3");
  };
  // Downloads wait until the server counts Dee as current (their hello matched).
  holdUntil = () => deeInAt > 0 || (deeStarted > 0 && Date.now() - deeStarted > 8000);
  const watch = setInterval(() => {
    for (const f of listPatches()) if (!old.has(f)) old.add(f) && held.add(f);
    if (deeStarted && !deeInAt && seen("server")?.players.Dee && (worldStatus()?.current ?? 0) >= 4 && worldStatus()?.version?.patches.length === 0) deeInAt = Date.now();
  }, 10);
  let r: ReloadResult;
  try {
    r = await lr.apply({ partyId: PARTY, gameDir: v6, version: "v6", who: "Dee", task: "even higher jumps" });
  } finally {
    clearInterval(watch);
    held.clear();
    holdUntil = () => true;
    onHeld = () => {};
  }
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "live");
  assert.ok(deeInAt > 0, "Dee was current before the patch went live (the race this test is for)");
  VIEWS = ["server", "ana", "ben", "cy", "dee"];
  await until("all five views on v3 + 1 patch", () => allOn({ base: "v3", patches: 1 }) && seen("server")!.players.Dee, 60_000);
  assert.equal(seen("dee")!.version.patches[0], seen("server")!.version.patches[0]);
  assert.equal(updated.length, updatesBefore + 1, "onUpdated fired once for the live patch");
});

test("T-20b: a patch that adds a broken NEW script rolls back cleanly, the folder is reverted, the next good change live-patches", { skip: !GODOT, timeout: 240_000 }, async () => {
  const before = seen("server")!;
  const pid = host.pid(PARTY);
  const live = lr.version(PARTY)!;
  // A changed file (so there is an undo pack) plus a new script that does not parse.
  const v7 = join(root, "games/v7");
  nextBuild(join(root, "games/v6"), v7, "scripts/player.gd", (x) => x.replace(/const SPEED := [\d.]+/, "const SPEED := 250.0"));
  writeFileSync(join(v7, "kit/new_enemy.gd"), "extends Node2D\nfunc _ready() -> void\n\tthis is not gdscript (\n");
  const r = await lr.apply({ partyId: PARTY, gameDir: v7, version: "v7", who: "Ana", task: "a new enemy, broken on purpose", revertOnFailure: true });
  assert.equal(r.ok, false);
  assert.equal(r.path, "live");
  assert.match(r.error ?? "", /kit\/new_enemy\.gd/);
  assert.equal(r.rolledBack, true, `undo must not trip over the added file: ${r.error}`);
  assert.equal(r.reverted, true);
  assert.equal(existsSync(join(v7, "kit/new_enemy.gd")), false, "the added file left the game folder");
  assert.match(readFileSync(join(v7, "scripts/player.gd"), "utf8"), /const SPEED := 400\.0/, "the changed file is back to the live version");
  assert.deepEqual(lr.version(PARTY), live, "nothing went live");
  assert.equal(host.pid(PARTY), pid);
  await sleep(800);
  assert.ok(allOn({ base: live.base, patches: live.patches.length }), "nobody moved");
  assert.ok(near(seen("server")!.players.Ana!.pos, before.players.Ana!.pos, 2));

  // The next good change: from the (reverted) folder, live, without the broken file.
  const v8 = join(root, "games/v8");
  nextBuild(v7, v8, "scripts/player.gd", (x) => x.replace(/const SPEED := [\d.]+/, "const SPEED := 300.0"));
  const good = await lr.apply({ partyId: PARTY, gameDir: v8, version: "v8", who: "Ben", task: "a bit slower", revertOnFailure: true });
  assert.equal(good.ok, true, `${good.error}\n${tail()}`);
  assert.equal(good.path, "live", "not forced to restart: the world's version is known");
  assert.deepEqual(good.files, ["res://scripts/player.gd"]);
  await until("everyone on the good patch", () => allOn({ base: live.base, patches: live.patches.length + 1 }), 60_000);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 300) < 0.5), `everyone runs the good change: ${speeds}`);
});

test("T-20b (T-16 rollback): going back to an older build after a live patch: clients converge on it and keep their state", { skip: !GODOT, timeout: 180_000 }, async () => {
  command("server", { coins: { Ana: 4, Ben: 9 } });
  await until("coins everywhere", () => ["server", "ana", "ben"].every((n) => seen(n)?.players.Ana?.coins === 4 && seen(n)?.players.Ben?.coins === 9));
  const before = seen("server")!.players;
  const live = lr.version(PARTY)!;
  // v6 is the version before the good patch (speed 400): T-16's rollback hands its folder to apply().
  const r = await lr.apply({ partyId: PARTY, gameDir: join(root, "games/v6"), version: "v6", who: "Ana", task: "roll back to the version before" });
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "live");
  assert.deepEqual(r.files, ["res://scripts/player.gd"]);
  await until("everyone back on the old code, places and coins kept", () =>
    allOn({ base: live.base, patches: live.patches.length + 1 }) &&
    ["server", "ana", "ben"].every((n) => {
      const p = seen(n)!.players;
      return ["Ana", "Ben"].every((who) => near(p[who]!.pos, before[who]!.pos, 2) && p[who]!.coins === before[who]!.coins);
    }),
  60_000);
  const ids = VIEWS.map((n) => seen(n)!.version.patches.at(-1));
  assert.ok(ids.every((id) => id === r.patch), `every view converged on ${r.patch}: ${ids}`);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `everyone runs the older build's speed again: ${speeds}`);
});

test("T-54e: a friend the server lost track of (a late swap ack) still gets the next patch", { skip: !GODOT, timeout: 180_000 }, async () => {
  // Live test 2 (Dec 19): Ben's swap ack came after SWAP_ACK_TIMEOUT, so the
  // server never counted Ben as current again; the next two patches went to
  // everyone else and Ben stayed behind for good. The driver makes the server
  // forget Ben the same way.
  const live = lr.version(PARTY)!;
  command("server", { forget: "Ben" });
  await until("the server no longer counts Ben as current", () => (worldStatus()?.current ?? 99) < VIEWS.length - 1);
  const v8 = join(root, "games/v8");
  nextBuild(join(root, "games/v6"), v8, "scripts/player.gd", (x) => x.replace(/const JUMP_VELOCITY := -?[\d.]+/, "const JUMP_VELOCITY := -640.0"));
  const r = await lr.apply({ partyId: PARTY, gameDir: v8, version: "v8", who: "Ana", task: "jumps a bit higher" });
  assert.equal(r.ok, true, `${r.error}\n${tail()}`);
  assert.equal(r.path, "live");
  await until("every view, Ben included, on the new patch", () => allOn({ base: live.base, patches: live.patches.length + 1 }), 60_000);
  const ids = VIEWS.map((n) => seen(n)!.version.patches.at(-1));
  assert.ok(ids.every((id) => id === r.patch), `every view converged on ${r.patch}: ${ids}`);
});

test("no unexpected errors in any log (only the broken patch's own parse error on the server)", { skip: !GODOT }, () => {
  /** Error lines of a log; `window` is a byte range of it where `windowAllowed` lines are allowed too. */
  const bad = (f: string, allowed: RegExp[], window?: [number, number], windowAllowed: RegExp[] = []) => {
    const text = readFileSync(join(root, f), "utf8");
    const out: string[] = [];
    let at = 0;
    for (const l of text.split("\n")) {
      const from = at;
      at += Buffer.byteLength(l) + 1;
      if (!/\b(ERROR|SCRIPT ERROR)\b/.test(l) || /resources still in use at exit/.test(l)) continue;
      if (allowed.some((a) => a.test(l))) continue;
      if (window && from >= window[0] && from < window[1] && windowAllowed.some((a) => a.test(l))) continue;
      out.push(l);
    }
    return out;
  };
  // Godot's WebSocketMultiplayerPeer logs the STATE_OPEN line when the server
  // still sends sync/spawn data to a peer whose close is already in flight.
  // Catch-ups and restarts close connections on purpose, so this is plain
  // disconnect noise. The swap-time cause is fixed: not-ready peers get
  // _resync and leave before the world swaps.
  const closing = /ERROR: Condition "ready_state != STATE_OPEN" is true\. Returning: FAILED$/;
  // The parse errors of the two broken patches (kit/player.gd, then the new kit/new_enemy.gd) are expected.
  assert.deepEqual(bad("server.log", [/Parse Error: .*/, /Failed to load script "res:\/\/kit\/(player|new_enemy)\.gd" with error "Parse error"/, closing]), []);
  // T-20c: closing-peer lines are budgeted per ended connection, not a fixed
  // count. Each connection-end event allows PER_DROP of them (one per sync or
  // RPC frame until SceneMultiplayer forgets the peer; docs/decisions/0020c):
  // "Net: ... dropped" and "refused peer" (the server closes it: the lines
  // come after) and "Net: player N left" (the client closed it: the lines come
  // just before, from the sends that notice the close). A closing-peer line
  // with no such event within NEAR lines before or after it still fails:
  // that is a peer stuck open.
  const PER_DROP = 10;
  const NEAR = 40;
  const ended = /^\[stdout\] Net: (member .* joined again as peer \d+; peer \d+ dropped|refused peer \d+: |player \d+ left$)/;
  const serverLines = readFileSync(join(root, "server.log"), "utf8").split("\n");
  let credit = 0;
  let creditUntil = -1;
  let events = 0;
  let closes = 0;
  let unpaid: number[] = [];
  serverLines.forEach((l, i) => {
    if (ended.test(l)) {
      events++;
      // Pays for the closing lines just before it, then for the ones after.
      const due = unpaid.filter((n) => n >= i - NEAR);
      const paid = due.slice(-PER_DROP);
      unpaid = unpaid.filter((n) => !paid.includes(n));
      credit = PER_DROP - paid.length;
      creditUntil = i + NEAR;
    } else if (closing.test(l)) {
      closes++;
      if (credit > 0 && i <= creditUntil) credit--;
      else unpaid.push(i);
    }
  });
  const orphans = unpaid.map((n) => n + 1);
  console.log(`closing-peer lines: ${closes} for ${events} ended connection(s) (budget ${PER_DROP} each)`);
  const context = orphans.slice(0, 3).map((n) => serverLines.slice(Math.max(0, n - 12), n + 3).join("\n")).join("\n---\n");
  assert.deepEqual(orphans, [], `${closes} sends to closing peers for ${events} ended connection(s): lines ${orphans.join(", ")} of server.log have no dropped, refused or left peer near them, or are over the budget:\n${context}`);
  // While a world restarts, a client's reconnect can reach the /play proxy
  // before the new server listens: the proxy answers 503 to the handshake.
  const handshake = [/^ERROR: Invalid status code\. Got: '503', expected '101'\.$/, /^ERROR: Invalid response headers\.$/];
  // T-20c: only while the "listens, then dies" build runs and goes: a 502
  // from the proxy (the world exits under a connecting client), sends to its
  // closing connection, and a hero's first RPC that the dying server never confirms.
  const dying = [/^ERROR: Invalid status code\. Got: '502', expected '101'\.$/, closing, /^ERROR: Condition "err != OK" is true\. Returning: err$/];
  for (const n of ["ana", "ben", "cy", "dee"]) assert.deepEqual(bad(`${n}.log`, handshake, dyingWindow[n], dying), [], `${n}.log`);
});
