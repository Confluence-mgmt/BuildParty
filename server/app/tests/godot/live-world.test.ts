// T-20b acceptance, with real Godot, through the real party server: the
// platformer kit (T-19) as the party's own game, run by the real local game
// host (T-22) behind the app's /play proxy, 2 headless friends whose patch
// downloads go through the app's members-only /patches route, the real
// agents (fake models, $0) with a scripted harness that "merges" a change
// into the party's game folder, and the real call-out router (T-21).
//   1. a merged change reaches both friends live, without a disconnect;
//      world.reloading then world.reloaded; the Board's World status line;
//   2. a call-out's "Fixed, take a look!" comes only after world.reloaded of
//      the version that holds its fix;
//   3. a broken fix: rolled back, world.reload_failed, the call-out is not
//      fixed (the buddy says it is still being worked on), the folder is put
//      back, and the next change goes live;
//   4. a late joiner gets the patched version;
//   5. an autoload change takes the restart path; the friends come back on
//      their own;
//   6. with the world off a change is queued, no error; the next start runs it.
// T-26: this is T-20b's direct path (`mergeQueue: false`: the run merges into the
// folder, LiveWorlds.merged() puts it live); the merge queue path is covered by
// tests/queue.test.ts and the three-browser world e2e (make world-e2e).
// Needs GODOT (scripts/ci/install-godot.sh); skipped without it.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { BoardState, WorldReload } from "@buildparty/protocol";
import { GameManager, LocalGameHost, PortPool } from "../../../gamehost/src/index.ts";
import { portIsFree } from "../../../gamehost/src/util.ts";
import type { HarnessCall, HarnessOutcome } from "../../../agents/producer/src/adapter.ts";
import { PartyAgents } from "../../src/agents.ts";
import { LiveWorlds } from "../../src/live.ts";
import { createPartyServer, type PartyServer } from "../../src/server.ts";
import { Friend, postJson, testConfig } from "../helpers.ts";

const GODOT = process.env.GODOT;
const REPO = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const KIT = join(REPO, "games/_kits/platformer");
const DRIVER = join(REPO, "server/livereload/tests/godot/fixtures/test_driver.gd");
const SLUG = "platformer";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Seen {
  pid: number;
  version: { base: string; patches: string[] };
  overlay: string;
  players: Record<string, { pos: [number, number]; vel: [number, number]; coins: number }>;
}

const root = mkdtempSync(join(tmpdir(), "bp-live-world-"));
// T-26c: the game server is sandboxed and may write only folders it is given: its test control files live here.
const ctl = join(root, "ctl");
mkdirSync(ctl, { recursive: true });
/** Where a driver's control files are: the server's in ctl (given to it as writable), the clients' (not sandboxed) in root. */
const ctlDir = (name: string) => (name === "server" ? ctl : root);
const out = join(REPO, "build/live-world");
const gamesDir = join(root, "games");
const gameDir = join(gamesDir, SLUG);
const procs: ChildProcess[] = [];
let app: PartyServer;
let games: GameManager;
let host: LocalGameHost;
let live: LiveWorlds;
let agents: PartyAgents | undefined;
let ana: Friend;
let partyId = "";
let memberToken = "";
let port = 0;
let token = "";
/** T-32a: the /play path with a member's signed ticket (from the party's `game` message). */
let playPath = "";
/**
 * T-24d: each friend's own /play path (their own member, their own ticket):
 * worlds take the member from the ticket and keep one connection per member,
 * so friends can no longer share Ana's link.
 */
const friends: Record<string, Friend> = {};
const paths: Record<string, string> = {};
async function refreshPaths(): Promise<void> {
  for (const [n, f] of Object.entries(friends)) {
    await until(`${n}'s world link`, () => f.game?.status === "running" && !!f.game.url, 30_000);
    paths[n] = f.game!.url;
  }
}
let cmdSeq = 0;
/** Labels LiveWorlds gives builds: v1 on the first start, then one per merge. */
let nextLabel = 1;
/** What the scripted harness does to the game folder next. */
let nextEdit: ((dir: string) => void) | undefined;
const calls: HarnessCall[] = [];
/** Buddy lines to Ana, with the reload events she had seen by then. */
const heard: { text: string; worldSoFar: WorldReload[] }[] = [];

function edit(file: string, fn: (s: string) => string): (dir: string) => void {
  return (dir) => {
    const f = join(dir, file);
    const before = readFileSync(f, "utf8");
    const after = fn(before);
    assert.notEqual(after, before, `edit of ${file} changed nothing`);
    writeFileSync(f, after);
  };
}

/** The scripted lane agent: applies `nextEdit` to the party's game folder (the merge) and passes. */
async function harness(call: HarnessCall): Promise<HarnessOutcome> {
  calls.push(call);
  const e = nextEdit;
  nextEdit = undefined;
  if (!e) return { status: "failed", error: "no edit scripted" };
  e(call.gameDir);
  return { status: "passed" };
}

/** Clients restart into <bases>/<version> (a page reload would get the party's new web build). */
function snapshotBase(): string {
  const label = `v${++nextLabel}`;
  cpSync(gameDir, join(root, "bases", label), { recursive: true });
  return label;
}

function seen(name: string): Seen | undefined {
  try {
    return JSON.parse(readFileSync(join(ctlDir(name), `out-${name}.json`), "utf8")) as Seen;
  } catch {
    return undefined;
  }
}

function command(name: string, cmd: Record<string, unknown>): void {
  const file = join(ctlDir(name), `cmd-${name}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...cmd, seq: ++cmdSeq }));
  renameSync(`${file}.tmp`, file);
}

function tail(): string {
  return ["server", "ana", "ben", "cy"]
    .map((n) => {
      const f = join(root, `${n}.log`);
      return existsSync(f) ? `--- ${n}.log\n${readFileSync(f, "utf8").split("\n").slice(-20).join("\n")}` : "";
    })
    .join("\n");
}

async function until<T>(what: string, fn: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = fn();
      if (v) return v;
    } catch {
      /* not yet */
    }
    await sleep(100);
  }
  const views = ["server", "ana", "ben", "cy"].map((n) => `${n}: ${JSON.stringify(seen(n))}`).join("\n");
  throw new Error(`timed out waiting for ${what}\n${views}\n${tail()}\nworld events: ${JSON.stringify(ana?.world)}`);
}

let VIEWS = ["server", "ana", "ben"];
const near = (a: number[], b: number[], tol: number) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) <= tol;

function allOn(base: string, patches: number, views = VIEWS): boolean {
  return views.every((n) => {
    const s = seen(n);
    return s && s.version.base === base && s.version.patches.length === patches && s.players.Ana && s.players.Ben && s.overlay === "";
  });
}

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

function startClient(name: string, base = "v1"): ChildProcess {
  const n = name.toLowerCase();
  const fd = openSync(join(root, `${n}.log`), "a");
  // Cy renders when there is a display (CI: xvfb), for the PR's screenshots.
  const render = name === "Cy" && process.env.DISPLAY;
  const child = spawn(
    GODOT!,
    [...(render ? ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy", "--resolution", "960x540"] : ["--headless"]),
      "--path", join(root, "bases", base), "--", `--url=ws://127.0.0.1:${port}${paths[name] ?? playPath}`, `--token=${token}`, `--name=${name}`,
      `--reload-base=${base}`, `--reload-http=http://127.0.0.1:${port}`, `--reload-bases=${join(root, "bases")}`,
      `--test-cmd=${join(root, `cmd-${n}.json`)}`, `--test-out=${join(root, `out-${n}.json`)}`,
      ...(render ? [`--test-shots=${join(out, "shots")}`] : [])],
    { stdio: ["ignore", fd, fd], env: { ...process.env, XDG_DATA_HOME: mkdtempSync(join(root, "xdg-")) } },
  );
  procs.push(child);
  return child;
}

const board = (): BoardState => ana.board!;
const eventsFor = (taskId: string) => ana.world.filter((e) => e.taskId === taskId).map((e) => e.event);
/** World messages reach Ana over her own connection, a moment after the run returns. */
const reloadedFor = (taskId: string) =>
  until(`world.reloaded for ${taskId}`, () => ana.world.find((e) => e.event === "world.reloaded" && e.taskId === taskId) as Extract<WorldReload, { event: "world.reloaded" }> | undefined);

before(async () => {
  if (!GODOT) return;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // The party's own game: a kit copy with the Reload addon and the test driver, imported.
  cpSync(KIT, gameDir, { recursive: true, filter: (s) => !/\/(\.godot|build|addons\/gut|addons\/buildparty_ci)$/.test(s) });
  const r = spawnSync("python3", [join(REPO, "scripts/game/sync_reload.py"), gameDir, "--register"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  mkdirSync(join(gameDir, "addons/bp_test"), { recursive: true });
  cpSync(DRIVER, join(gameDir, "addons/bp_test/test_driver.gd"));
  const pg = join(gameDir, "project.godot");
  writeFileSync(pg, readFileSync(pg, "utf8").replace(/^(Reload=.*)$/m, '$1\nTestDriver="*res://addons/bp_test/test_driver.gd"'));
  const imp = spawnSync(GODOT, ["--headless", "--path", gameDir, "--import"], { encoding: "utf8", timeout: 300_000 });
  assert.equal(imp.status, 0, `import failed:\n${imp.stdout}\n${imp.stderr}`);
  cpSync(gameDir, join(root, "bases/v1"), { recursive: true });

  const config = await testConfig({ gamesDir, playDir: join(root, "play"), models: "fake" });
  port = config.port;
  live = new LiveWorlds({ godot: GODOT, gamesDir, workDir: join(root, "work"), patchDir: join(root, "patches"), failureLog: join(root, "reload-failures.jsonl"), log: () => undefined });
  let from = 30000 + Math.floor(Math.random() * 20000);
  while (!(await portIsFree(from)) || !(await portIsFree(from + 1))) from += 2;
  host = new LocalGameHost({
    ports: new PortPool(from, from + 1),
    dataRoot: join(root, "data"),
    reload: live.hook(),
    readyTimeoutMs: 60_000,
    maxRestarts: 1,
    restartDelayMs: 200,
    memoryMb: 0,
    cpuPercent: 0,
    launch: (i) =>
      i.projectDir
        ? {
            cmd: GODOT,
            args: ["--headless", "--path", i.projectDir, "--", "--server", `--port=${i.port}`, `--token=${i.token}`, `--max-players=${i.maxPlayers}`,
              `--test-cmd=${join(ctl, "cmd-server.json")}`, `--test-out=${join(ctl, "out-server.json")}`],
            write: [ctl],
          }
        : undefined,
  });
  games = new GameManager(host, { idleMs: 0 });
  app = createPartyServer(config, {
    games,
    live,
    chatRate: { perSecond: 100, burst: 100 },
    agents: (store) => (id) => (agents = new PartyAgents(id, { config, store, live, harness, publicUrl: `http://127.0.0.1:${port}`, log: () => undefined, mergeQueue: false })),
  });
  await app.listen();

  const created = await postJson(`http://127.0.0.1:${port}`, "/parties", { hostName: "Ana", budgetUsd: 5 });
  partyId = created.json.partyId;
  ana = await (await Friend.join(`ws://127.0.0.1:${port}`, partyId, { name: "Ana", hostToken: created.json.hostToken })).ready();
  memberToken = ana.welcome!.memberToken;
  ana.room.onMessage("buddy-say", (m: { text: string }) => heard.push({ text: m.text, worldSoFar: [...ana.world] }));
  // The party's game and an approved plan (what realize leaves behind), so call-outs can run.
  const link = (agents as unknown as { link: { act(a: string, i: unknown): { ok: boolean } } }).link;
  const me = ana.welcome!.memberId;
  for (const [a, i] of [
    ["setGameSlug", { slug: SLUG }],
    ["proposeTasks", { lanes: [{ id: "movement", name: "Movement" }], tasks: [{ id: "P-01", laneId: "movement", title: "Run", acceptance: ["the hero runs"], agent: "worker" }] }],
    ["claimLane", { laneId: "movement", memberId: me }],
    ["approvePlan", { actorId: me }],
  ] as const) assert.equal(link.act(a, i).ok, true, a);

  // Ana's party page asks for the world: it starts on the party's own game (tracked as v1).
  ana.send({ type: "join-world" });
  await until("the world running", () => ana.game?.status === "running" && ana.game.token, 90_000);
  token = ana.game!.token;
  playPath = ana.game!.url;
  assert.equal(ana.game!.version, "v1", "the party's own build, not the image's");
  friends.Ana = ana;
  for (const n of ["Ben", "Cy"]) friends[n] = await (await Friend.join(`ws://127.0.0.1:${port}`, partyId, { name: n, inviteToken: created.json.inviteToken })).ready();
  await refreshPaths();
  for (const n of ["Ana", "Ben"]) startClient(n);
  await until("both friends in the world", () => allOn("v1", 0), 60_000);
});

after(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  for (const n of ["ana", "ben", "cy"]) {
    const pid = seen(n)?.pid;
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
  }
  try {
    writeFileSync(join(root, "server.log"), host?.logs(partyId, 5000).map((l) => `[${l.stream}] ${l.line}`).join("\n") ?? "");
  } catch {
    /* no host */
  }
  await ana?.room.leave().catch(() => undefined);
  await app?.close();
  await host?.close();
  if (existsSync(root)) {
    for (const f of ["server.log", "ana.log", "ben.log", "cy.log", "reload-failures.jsonl"]) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
    if (ana) writeFileSync(join(out, "world-events.json"), JSON.stringify(ana.world, null, 2) + "\n");
  }
  if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
});

/** The scripted harness through the agents (a plan task's run), with its live step. */
function runTask(taskId: string, task: string): Promise<HarnessOutcome> {
  const run = (agents as unknown as { harness: (c: HarnessCall) => Promise<HarnessOutcome> }).harness;
  return run({ gameDir, task, acceptance: ["it works"], out: join(root, "runs", taskId), taskId, laneId: "movement" });
}

/** A call-out from Ana's sheet, confirmed in chat; resolves with its Board task id. */
async function callout(text: string): Promise<string> {
  const asked = heard.filter((h) => /\?$/.test(h.text)).length;
  const r = await postJson(`http://127.0.0.1:${port}`, `/parties/${partyId}/callouts`, { text, chips: ["too-fast"], objectId: "hero", scene: "res://kit/player.tscn" }, { authorization: `Bearer ${memberToken}` });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  const id = r.json.callout.id as string;
  await until("the confirm line", () => heard.filter((h) => /\?$/.test(h.text)).length > asked, 10_000);
  ana.send({ type: "chat-to-buddy", text: "yes" });
  return `t-${id}`;
}

test("a merged change reaches both friends live, without a disconnect; world.reloading then world.reloaded; the World status line", { skip: !GODOT, timeout: 180_000 }, async () => {
  const [old] = await runSpeed();
  assert.ok(Math.abs(old! - 200) < 0.5, `v1 speed is 200, saw ${old}`);
  command("server", { coins: { Ana: 7, Ben: 3 } });
  await until("coins everywhere", () => ["server", "ana", "ben"].every((n) => seen(n)?.players.Ana?.coins === 7 && seen(n)?.players.Ben?.coins === 3));
  const before = seen("server")!.players;
  const pids = ["ana", "ben"].map((n) => seen(n)!.pid);

  nextEdit = edit("scripts/player.gd", (s) => s.replace("const SPEED := 200.0", "const SPEED := 400.0"));
  nextLabel++;
  const r = await runTask("P-01", "Run: twice as fast");
  assert.equal(r.status, "passed", r.error);
  const done = await reloadedFor("P-01");
  assert.deepEqual(eventsFor("P-01"), ["world.reloading", "world.reloaded"]);
  assert.equal(done.path, "live");
  assert.equal(done.what, "scripts/player.gd");
  assert.equal(done.who, "Ana", "the lane's owner asked for it");
  assert.equal(done.version, "v1+1");
  await until("everyone on v1 + 1 patch, places and coins kept", () =>
    allOn("v1", 1) && ["server", "ana", "ben"].every((n) => ["Ana", "Ben"].every((w) => near(seen(n)!.players[w]!.pos, before[w]!.pos, 2) && seen(n)!.players[w]!.coins === before[w]!.coins)),
  );
  assert.deepEqual(["ana", "ben"].map((n) => seen(n)!.pid), pids, "same client processes: nobody was disconnected or restarted");
  assert.ok(!/Reload: catching up|reconnect/i.test(readFileSync(join(root, "ana.log"), "utf8")), "Ana never reconnected");
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 400) < 0.5), `everyone runs the new speed: ${speeds}`);
  const line = await until("the World status line", () => board().status.find((s) => s.agent === "World" && /^Live update/.test(s.text)));
  assert.match(line.text, /^Live update: scripts\/player\.gd in \d+\.\d s$/);
  await until("the Live update notice", () => ana.notices.some((n) => n.code === "world-updated" && /^Live update in/.test(n.text)));
  assert.deepEqual(ana.invalid, [], "every server message fits the protocol");
});

test("a call-out's \"Fixed, take a look!\" comes only after world.reloaded of the version with its fix", { skip: !GODOT, timeout: 180_000 }, async () => {
  nextEdit = edit("scripts/player.gd", (s) => s.replace("const JUMP_VELOCITY := -560.0", "const JUMP_VELOCITY := -600.0"));
  nextLabel++;
  const taskId = await callout("the hero jumps too low");
  const fixed = await until("Fixed, take a look!", () => heard.find((h) => h.text.startsWith("Fixed, take a look!")), 90_000);
  const events = fixed.worldSoFar.filter((e) => e.taskId === taskId).map((e) => e.event);
  assert.deepEqual(events, ["world.reloading", "world.reloaded"], "the world had the fix before Ana heard it was fixed");
  assert.equal(calls.at(-1)!.taskId, taskId);
  await until("everyone on v1 + 2 patches", () => allOn("v1", 2), 60_000);
});

test("a broken fix rolls back: world.reload_failed, the call-out is not fixed, the folder is put back, the next change goes live", { skip: !GODOT, timeout: 240_000 }, async () => {
  const pid = host.pid(partyId);
  const good = readFileSync(join(gameDir, "kit/player.gd"), "utf8");
  nextEdit = edit("kit/player.gd", (s) => s.replace("func respawn() -> void:", "func respawn() -> void\n\tthis is not gdscript ("));
  nextLabel++;
  const fixedBefore = heard.filter((h) => h.text.startsWith("Fixed")).length;
  const taskId = await callout("the hero should respawn faster");
  const failed = await until("world.reload_failed", () => ana.world.find((e) => e.event === "world.reload_failed" && e.taskId === taskId) as Extract<WorldReload, { event: "world.reload_failed" }> | undefined, 90_000);
  assert.match(failed.reason, /kit\/player\.gd/);
  assert.equal(failed.rollbackVersion, "v1+2");
  const said = await until("the buddy says it is still being worked on", () => heard.find((h) => /couldn't go live in the world yet .*still being worked on/.test(h.text)), 20_000);
  assert.match(said.text, /kit\/player\.gd/);
  await sleep(1000);
  assert.equal(heard.filter((h) => h.text.startsWith("Fixed")).length, fixedBefore, "not marked fixed");
  assert.equal(board().tasks.find((t) => t.id === taskId)?.status, "failed");
  assert.equal(readFileSync(join(gameDir, "kit/player.gd"), "utf8"), good, "the broken change left the game folder");
  assert.equal(host.pid(partyId), pid, "same world process");
  assert.ok(allOn("v1", 2), "nobody moved");
  await until("the failure notice", () => ana.notices.some((n) => n.code === "world-update-failed"));

  // The next good change goes live (not forced to restart, no broken file resent).
  nextEdit = edit("scripts/player.gd", (s) => s.replace("const SPEED := 400.0", "const SPEED := 300.0"));
  nextLabel++;
  const r = await runTask("P-02", "Run: a bit slower");
  assert.equal(r.status, "passed", r.error);
  const done = await reloadedFor("P-02");
  assert.equal(done.path, "live");
  assert.equal(done.what, "scripts/player.gd");
  await until("everyone on v1 + 3 patches", () => allOn("v1", 3), 60_000);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 300) < 0.5), `the good change is live: ${speeds}`);
});

test("a late joiner gets the patched version", { skip: !GODOT, timeout: 120_000 }, async () => {
  startClient("Cy", "v1");
  VIEWS = ["server", "ana", "ben", "cy"];
  await until("Cy caught up on v1 + 3 patches", () => allOn("v1", 3) && seen("cy")!.players.Cy && seen("server")!.players.Cy, 60_000);
  assert.deepEqual(seen("cy")!.version, seen("server")!.version);
  assert.match(readFileSync(join(root, "cy.log"), "utf8"), /Reload: caught up to/);
  // Cy's downloads went through the members-only route with the party's game token.
  assert.doesNotMatch(readFileSync(join(root, "cy.log"), "utf8"), /HTTP 403/);
  // Visual proof (rendered Cy, with a display): the late joiner in the patched world.
  if (process.env.DISPLAY) await until("Cy's screenshot on v1 + 3 patches", () => existsSync(join(out, "shots")) && readdirSync(join(out, "shots")).some((f) => /-v1-3\.png$/.test(f)), 20_000);
});

test("an autoload change takes the restart path; the friends come back on their own", { skip: !GODOT, timeout: 240_000 }, async () => {
  const before = seen("server")!.players;
  const oldPid = host.pid(partyId);
  nextEdit = edit("scripts/sfx.gd", (s) => `${s}\n# T-20b test: an autoload change takes the restart path\n`);
  // The new build clients restart into (the party's web build in production).
  const pending = nextEdit;
  nextEdit = (dir) => {
    pending(dir);
    snapshotBase();
  };
  const r = await runTask("P-03", "Sounds: quieter");
  assert.equal(r.status, "passed", r.error);
  const label = `v${nextLabel}`;
  const done = await reloadedFor("P-03");
  assert.equal(done.path, "restart");
  assert.equal(done.version, label);
  assert.notEqual(host.pid(partyId), oldPid, "a new game server process");
  await until(`everyone back on ${label} with places and coins`, () =>
    allOn(label, 0) && ["server", "ana", "ben", "cy"].every((n) => ["Ana", "Ben"].every((w) => near(seen(n)!.players[w]!.pos, before[w]!.pos, 2) && seen(n)!.players[w]!.coins === before[w]!.coins)),
  60_000);
  assert.match(readFileSync(join(root, "ben.log"), "utf8"), new RegExp(`Reload: restarting on base ${label}`));
  assert.equal(ana.game?.version, label);
});

test("with the world off a change is queued without an error, and the next start runs it", { skip: !GODOT, timeout: 180_000 }, async () => {
  const label = `v${nextLabel}`;
  await games.stop(partyId, "test: world off");
  await until("the world stopped", () => ana.game?.status === "stopped");
  const events = ana.world.length;
  nextEdit = edit("scripts/player.gd", (s) => s.replace("const SPEED := 300.0", "const SPEED := 350.0"));
  nextLabel++;
  const r = await runTask("P-04", "Run: a little faster");
  assert.equal(r.status, "passed", r.error);
  await until("the queued notice", () => ana.notices.some((n) => /the world is off, so it starts with it next time/.test(n.text)));
  assert.deepEqual(ana.world.slice(events).map((e) => e.event), ["world.reloading"], "no reloaded or failed while the world is off");

  ana.send({ type: "join-world" });
  await until("the world running again", () => ana.game?.status === "running", 90_000);
  assert.equal(ana.game?.version, label, "same base build, with the queued patch on top");
  // A stopped world's players lose it (a new start has a new token, so they
  // join again from the party); a friend who does gets the new token and
  // catches up on the change that waited.
  for (const n of ["ana", "ben", "cy"]) {
    try {
      process.kill(seen(n)!.pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  for (const n of ["ana", "ben"]) rmSync(join(root, `out-${n}.json`), { force: true });
  token = ana.game!.token;
  playPath = ana.game!.url;
  await refreshPaths();
  VIEWS = ["server", "ana", "ben"];
  for (const n of ["Ana", "Ben"]) startClient(n, label);
  await until("the friends back on the queued change", () => allOn(label, 1), 90_000);
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 350) < 0.5), `the change that waited is live: ${speeds}`);
});
