// T-23 acceptance on real Godot: 4 lanes direct 12 changes into one live
// platformer world (T-19 kit) with 2 headless friends in it.
//   - The queue re-gates every candidate with the real gate pipeline: the
//     build gate parses each changed script with Godot (--check-only);
//     playtest and reviewer are fakes (models are mocked in CI).
//   - Merges go live through T-20's LiveReload and T-22's LocalGameHost.
//   - Ana's and Ben's lanes both change the hero's SPEED: the Director asks
//     both owners, Ana's 240 stays (seen as the running speed in every view).
//   - Cy's critter change does not parse: rejected at the build gate.
// After every merge, the server, Ana and Ben report the same version as
// LiveReload. Throughput goes to build/mergequeue/throughput.json; a rendered
// friend joins at the end for a screenshot (build/mergequeue/shots/).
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
import { LiveReload } from "../../../livereload/src/index.ts";
import { diffGames } from "../../../livereload/src/diff.ts";
import { GatePipeline } from "../../../gates/src/pipeline.ts";
import { FakePlaytester, FakeReviewer } from "../../../gates/src/fake.ts";
import { PNG_1PX } from "../../../harness/src/fake.ts";
import type { CheckResult, GateRunner } from "../../../harness/src/types.ts";
import { boardLines } from "../../src/board.ts";
import { DirectorResolver } from "../../src/director.ts";
import { MergeQueue } from "../../src/queue.ts";
import type { Change, LiveTarget, Outcome } from "../../src/types.ts";

const GODOT = process.env.GODOT;
const REPO = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const KIT = join(REPO, "games/_kits/platformer");
const DRIVER = join(REPO, "server/livereload/tests/godot/fixtures/test_driver.gd");
const PARTY = "p-lanes";
/** T-24d: the world takes signed world tickets (as the party server runs it); each friend has their own. */
const TICKET_KEY = randomBytes(32);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Seen {
  pid: number;
  version: { base: string; patches: string[] };
  overlay: string;
  players: Record<string, { pos: [number, number]; vel: [number, number]; coins: number }>;
}

const root = mkdtempSync(join(tmpdir(), "bp-mergequeue-"));
const out = join(REPO, "build/mergequeue");
const procs: ChildProcess[] = [];
const notices: string[] = [];
let host: LocalGameHost;
let lr: LiveReload;
let http: Server;
let httpPort = 0;
let token = "";
let cmdSeq = 0;
const liveDir = join(root, "games/live");

function godot(args: string[], log: string): ChildProcess {
  const fd = openSync(log, "a");
  const child = spawn(GODOT!, args, { stdio: ["ignore", fd, fd], env: { ...process.env, XDG_DATA_HOME: mkdtempSync(join(root, "xdg-")) } });
  procs.push(child);
  return child;
}

function seen(name: string): Seen | undefined {
  try {
    return JSON.parse(readFileSync(join(root, `out-${name}.json`), "utf8")) as Seen;
  } catch {
    return undefined;
  }
}

function command(name: string, cmd: Record<string, unknown>): void {
  const file = join(root, `cmd-${name}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...cmd, seq: ++cmdSeq }));
  renameSync(`${file}.tmp`, file);
}

function tail(): string {
  return ["server", "ana", "ben"].map((n) => {
    const f = join(root, `${n}.log`);
    return existsSync(f) ? `--- ${n}.log\n${readFileSync(f, "utf8").split("\n").slice(-20).join("\n")}` : "";
  }).join("\n");
}

async function until<T>(what: string, fn: () => T | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = fn();
      if (v) return v;
    } catch {
      /* retry */
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}\n${["server", "ana", "ben"].map((n) => `${n}: ${JSON.stringify(seen(n)?.version)}`).join("\n")}\n${tail()}`);
}

const VIEWS = ["server", "ana", "ben"];
/** Every view on LiveReload's current version, both heroes in, no overlay. */
function converged(): boolean {
  const want = JSON.stringify(lr.version(PARTY));
  return VIEWS.every((n) => {
    const s = seen(n);
    return s && JSON.stringify(s.version) === want && s.players.Ana && s.players.Ben && s.overlay === "";
  });
}

function startClient(name: string, render = false): void {
  const n = name.toLowerCase();
  godot(
    [...(render ? ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy", "--resolution", "960x540"] : ["--headless"]),
      "--path", join(root, "bases/v1"), "--", `--url=ws://127.0.0.1:${httpPort}/play/${PARTY}?ticket=${worldTicket(TICKET_KEY, PARTY, `m-${name.toLowerCase()}`, 6 * 3600)}`, `--token=${token}`, `--name=${name}`,
      "--reload-base=v1", `--reload-http=http://127.0.0.1:${httpPort}`, `--reload-bases=${join(root, "bases")}`,
      `--test-cmd=${join(root, `cmd-${n}.json`)}`, `--test-out=${join(root, `out-${n}.json`)}`,
      ...(render ? [`--test-shots=${join(out, "shots")}`] : [])],
    join(root, `${n}.log`),
  );
}

/** Ana runs right; returns her speed as the server, Ana and Ben see it. */
async function runSpeed(): Promise<number[]> {
  command("ana", { input: [1, 0] });
  const v = await until("Ana running", () => {
    const s = VIEWS.map((n) => seen(n)?.players.Ana?.vel[0] ?? 0);
    return s.every((x) => x > 1) && Math.abs(s[0]! - s[1]!) < 0.5 && Math.abs(s[0]! - s[2]!) < 0.5 ? s : false;
  });
  command("ana", { input: [0, 0] });
  await until("Ana stopped", () => VIEWS.every((n) => Math.abs(seen(n)?.players.Ana?.vel[0] ?? 1) < 0.01));
  return v;
}

/** Build gate: Godot parses every changed script (--check-only) in the candidate. */
const parseGate = {
  async run(copyDir: string, outDir: string): Promise<CheckResult> {
    const t0 = Date.now();
    mkdirSync(outDir, { recursive: true });
    const d = diffGames(liveDir, copyDir);
    const scripts = [...d.changed, ...d.added].filter((f) => f.endsWith(".gd"));
    let log = "";
    const steps = scripts.map((f) => {
      const r = spawnSync(GODOT!, ["--headless", "--path", copyDir, "--check-only", "--script", `res://${f}`], { encoding: "utf8", timeout: 60_000 });
      // --script mode loads no autoloads, so "Identifier not found: Sfx" is expected
      // noise; a parse error is not.
      const parse = `${r.stdout}${r.stderr}`.split("\n").filter((l) => /Parse Error/.test(l));
      log += `$ check-only ${f} -> ${r.status}\n${parse.join("\n")}\n`;
      return { name: `parse ${f}`, ok: parse.length === 0 };
    });
    const logPath = join(outDir, "build.log");
    writeFileSync(logPath, log);
    return { ok: steps.every((s) => s.ok), steps, logPath, logTail: log.slice(-3000), durationMs: Date.now() - t0 };
  },
};

const playtester = new FakePlaytester((_copy, outDir) => {
  mkdirSync(outDir, { recursive: true });
  const shot = join(outDir, "shot.png");
  writeFileSync(shot, Buffer.from(PNG_1PX, "base64"));
  return { ok: true, reason: "played 10 s (fake)", checks: [], seconds: 10, frames: 300, errors: [], screenshots: [shot], probes: [], logPath: shot, logTail: "" };
});
const pipeline = new GatePipeline({ build: parseGate, playtest: playtester, reviewer: new FakeReviewer() });
// Mechanic demos (T-08c) are covered by the gates' own tests; here every task is a tuning change.
const gates: GateRunner = { run: (i) => pipeline.run({ ...i, mechanic: false }) };

interface Task {
  id: string;
  title: string;
  file: string;
  from: string;
  to: string;
  kind?: "callout";
  waitFor?: string;
}

const LANES: Record<string, { owner: string; tasks: Task[] }> = {
  movement: { owner: "ana", tasks: [
    { id: "m1", title: "faster hero", file: "scripts/player.gd", from: "const SPEED := 200.0", to: "const SPEED := 240.0" },
    { id: "m2", title: "higher jump", file: "scripts/player.gd", from: "const JUMP_VELOCITY := -560.0", to: "const JUMP_VELOCITY := -600.0" },
    { id: "m3", title: "longer blink after a hit", file: "scripts/player.gd", from: "const IFRAME_TIME := 1.2", to: "const IFRAME_TIME := 1.5" },
  ] },
  coins: { owner: "ben", tasks: [
    { id: "c2", title: "hero a bit slower near coins", file: "scripts/player.gd", from: "const SPEED := 200.0", to: "const SPEED := 260.0", waitFor: "m1" },
    { id: "c1", title: "bigger coins", file: "scripts/coin.gd", from: "const DISPLAY := 26.0", to: "const DISPLAY := 30.0" },
    { id: "c3", title: "bigger hearts", file: "scripts/heart.gd", from: "const DISPLAY := 28.0", to: "const DISPLAY := 32.0" },
  ] },
  hazards: { owner: "cy", tasks: [
    { id: "h2", title: "critters hop", file: "scripts/critter.gd", from: "const SPEED := 55.0", to: "const SPEED := 55.0\nfunc hop(:\n" },
    { id: "h1", title: "faster critters", file: "scripts/critter.gd", from: "const SPEED := 55.0", to: "const SPEED := 70.0" },
    { id: "h3", title: "saws spin faster", file: "scripts/sawblade.gd", from: "const SPIN_SPEED := 9.0", to: "const SPIN_SPEED := 12.0" },
  ] },
  ui: { owner: "dee", tasks: [
    { id: "u1", title: "camera a bit closer", file: "scripts/level_loader.gd", from: "const ZOOM := 0.6", to: "const ZOOM := 0.65" },
    { id: "u2", title: "bounce pads too weak", kind: "callout", file: "scripts/bounce_pad.gd", from: "@export var strength: float = -820.0", to: "@export var strength: float = -900.0" },
    { id: "u3", title: "boss patrols faster", file: "scripts/boss.gd", from: "const PATROL_SPEED := 62.0", to: "const PATROL_SPEED := 80.0" },
  ] },
};

before(async () => {
  if (!GODOT) return;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const v1 = join(root, "games/v1");
  cpSync(KIT, v1, { recursive: true, filter: (s) => !/\/(\.godot|build|addons\/gut|addons\/buildparty_ci)$/.test(s) });
  const r = spawnSync("python3", [join(REPO, "scripts/game/sync_reload.py"), v1, "--register"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  mkdirSync(join(v1, "addons/bp_test"), { recursive: true });
  cpSync(DRIVER, join(v1, "addons/bp_test/test_driver.gd"));
  const pg = join(v1, "project.godot");
  writeFileSync(pg, readFileSync(pg, "utf8").replace(/^(Reload=.*)$/m, '$1\nTestDriver="*res://addons/bp_test/test_driver.gd"'));
  const imp = spawnSync(GODOT, ["--headless", "--path", v1, "--import"], { encoding: "utf8", timeout: 300_000 });
  assert.equal(imp.status, 0, `import failed:\n${imp.stdout}\n${imp.stderr}`);
  mkdirSync(join(root, "bases"), { recursive: true });
  cpSync(v1, join(root, "bases/v1"), { recursive: true });
  cpSync(v1, liveDir, { recursive: true });

  const patchDir = join(root, "patches");
  http = createServer((req, res) => {
    const m = /^\/patches\/([\w-]+)\/([\w-]+\.pck)$/.exec(req.url ?? "");
    const file = m ? join(patchDir, m[1]!, m[2]!) : "";
    if (!file || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
    createReadStream(file).pipe(res);
  });
  attachPlayProxy(http, { target: (id) => host.target(id) });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  httpPort = (http.address() as { port: number }).port;

  let from = 30000 + Math.floor(Math.random() * 20000);
  while (!(await portIsFree(from)) || !(await portIsFree(from + 1))) from += 2;
  lr = new LiveReload({
    godot: GODOT, workDir: join(root, "work"), patchDir,
    patchUrl: (party, file) => `/patches/${party}/${file}`,
    host: { start: (q) => host.start(q), status: (id) => host.status(id) },
    notice: (_p, text) => notices.push(text),
    failureLog: join(root, "reload-failures.jsonl"),
  });
  host = new LocalGameHost({
    ports: new PortPool(from, from + 1), dataRoot: join(root, "data"), reload: lr.hook(), worldVerifyKey: TEST_WORLD_VERIFY_KEY, worldTicketMaxLifeS: LONG_TEST_LIFE_S,
    readyTimeoutMs: 60_000, maxRestarts: 1, restartDelayMs: 200, memoryMb: 0, cpuPercent: 0,
    launch: (i) => i.projectDir ? {
      cmd: GODOT,
      args: ["--headless", "--path", i.projectDir, "--", "--server", `--port=${i.port}`, `--token=${i.token}`, `--max-players=${i.maxPlayers}`,
        `--test-cmd=${join(root, "cmd-server.json")}`, `--test-out=${join(root, "out-server.json")}`],
    } : undefined,
  });
  const logCopy = setInterval(() => {
    try {
      writeFileSync(join(root, "server.log"), host.logs(PARTY, 5000).map((l) => `[${l.stream}] ${l.line}`).join("\n"));
    } catch {
      /* gone */
    }
  }, 500);
  logCopy.unref();
  await lr.track(PARTY, { gameSlug: "platformer", dir: v1, version: "v1" });
  token = (await host.start({ partyId: PARTY, gameSlug: "platformer", version: "v1" })).token;
  await until("server running", () => host.status(PARTY)?.status === "running", 90_000);
  startClient("Ana");
  startClient("Ben");
  await until("both friends in the world", () => converged(), 60_000);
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
  await host?.close();
  http?.close();
  for (const f of ["server.log", "ana.log", "ben.log", "cy.log", "reload-failures.jsonl"]) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
  writeFileSync(join(out, "notices.txt"), notices.join("\n") + "\n");
  if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
});

test("4 lanes, 12 changes into a live platformer world: Director conflict, broken change rejected, every merge converges", { skip: !GODOT, timeout: 600_000 }, async () => {
  const asked: string[] = [];
  const director = new DirectorResolver({ ask: async (owner) => (asked.push(owner), owner === "ana" ? "mine" : "theirs") });
  const perMerge: { version: string; changes: string[]; liveMs: number; convergeMs: number; lagging?: number }[] = [];
  // The queue's live step: T-20 hot reload, then wait until every view is on the new version.
  const target: LiveTarget = {
    async apply(req) {
      const r = await lr.apply({ partyId: PARTY, gameDir: req.gameDir, version: req.version, who: req.who, task: req.task });
      if (!r.ok) return { ok: false, error: r.error };
      const t0 = Date.now();
      await until(`every view on ${req.version}`, () => converged(), 60_000);
      perMerge.push({ version: req.version, changes: req.changes.map((c) => c.id), liveMs: r.ms, convergeMs: Date.now() - t0, lagging: r.lagging });
      return { ok: true, ms: r.ms };
    },
  };
  const outcomes = new Map<string, Outcome>();
  const isLive = new Map<string, () => void>();
  const liveP = new Map<string, Promise<void>>();
  for (const l of Object.values(LANES)) for (const t of l.tasks) liveP.set(t.id, new Promise((r) => isLive.set(t.id, r)));
  const board: string[] = [];
  const queue = new MergeQueue({
    game: "platformer", liveDir, liveVersion: "v1", workDir: join(root, "queue"), gates, live: target, director,
    versionName: (n) => `v1-m${n}`, gateConcurrency: 2,
    onView: (v) => board.push(...boardLines(v).map((l) => `${l.agent}: ${l.text}`)),
    onOutcome: (c, o) => {
      outcomes.set(c.id, o);
      // A lane waiting on another change goes on whatever its outcome (no deadlock on a rejection).
      isLive.get(c.id)!();
    },
    log: (l) => console.log(l),
  });

  const t0 = Date.now();
  await Promise.all(Object.entries(LANES).map(async ([laneId, lane], k) => {
    for (const task of lane.tasks) {
      // The worker copies the live game, works a little, and finishes.
      const baseDir = join(root, "bases-work", task.id);
      const baseVersion = await queue.copyLive(baseDir);
      const before = readFileSync(join(baseDir, task.file));
      const after = before.toString("utf8").replace(task.from, task.to);
      assert.notEqual(after, before.toString("utf8"), `${task.id}: edit applies to its base`);
      await sleep(300 + 200 * k);
      if (task.waitFor) await liveP.get(task.waitFor);
      const c: Change = {
        id: task.id, laneId, ownerId: lane.owner, title: task.title, kind: task.kind ?? "feature", acceptance: [`${task.title} works`],
        baseVersion, files: new Map([[task.file, Buffer.from(after)]]), base: new Map([[task.file, before]]),
      };
      await queue.enqueue(c);
    }
  }));
  await queue.idle();
  const ms = Date.now() - t0;

  const status = Object.fromEntries(["m1", "m2", "m3", "c1", "c2", "c3", "h1", "h2", "h3", "u1", "u2", "u3"].map((id) => [id, outcomes.get(id)?.status]));
  assert.deepEqual(status, {
    m1: "merged", m2: "merged", m3: "merged", c1: "merged", c2: "conflict-lost", c3: "merged",
    h1: "merged", h2: "rejected", h3: "merged", u1: "merged", u2: "merged", u3: "merged",
  }, tail());
  assert.deepEqual(asked.sort(), ["ana", "ben"], "the Director asked both owners");
  assert.match((outcomes.get("c2") as Extract<Outcome, { status: "conflict-lost" }>).reason, /kept "faster hero"/);
  const h2 = outcomes.get("h2") as Extract<Outcome, { status: "rejected" }>;
  assert.equal(h2.gate, "build");

  // Every non-conflicting change is in the live folder and in the world.
  for (const lane of Object.values(LANES)) {
    for (const t of lane.tasks) {
      const text = readFileSync(join(liveDir, t.file), "utf8");
      if (t.id === "c2" || t.id === "h2") assert.ok(!text.includes(t.to), `${t.id} not merged`);
      else assert.ok(text.includes(t.to), `${t.id} merged: ${t.to}`);
    }
  }
  assert.deepEqual(perMerge.flatMap((m) => m.changes).sort(), ["c1", "c3", "h1", "h3", "m1", "m2", "m3", "u1", "u2", "u3"]);
  assert.ok(converged(), "everyone on the last version");
  const speeds = await runSpeed();
  assert.ok(speeds.every((v) => Math.abs(v - 240) < 0.5), `the running world uses Ana's speed 240: ${speeds}`);
  assert.ok(board.some((l) => /checking: (build|playtest|reviewer) gate/.test(l)), "the Board saw gates in progress");

  // A friend who joins now catches up on every patch (rendered: the PR's screenshot).
  if (process.env.DISPLAY) {
    startClient("Cy", true);
    await until("Cy caught up", () => JSON.stringify(seen("cy")?.version) === JSON.stringify(lr.version(PARTY)) && seen("server")?.players.Cy, 60_000);
    await until("a screenshot of the final world", () => existsSync(join(out, "shots")) && readdirSync(join(out, "shots")).some((f) => f.endsWith(".png")), 30_000);
  }

  const c = queue.counters;
  const perHour = Math.round((c.merged / ms) * 3_600_000);
  const report = {
    lanes: 4, changes: 12, merged: c.merged, notMerged: c.rejected, liveUpdates: perMerge.length, batches: c.batches,
    gateRuns: c.gateRuns, gateCacheHits: c.gateCacheHits, directorCases: c.conflicts, wallMs: ms,
    mergedPerHour: perHour,
    avgLiveMs: Math.round(perMerge.reduce((a, m) => a + m.liveMs, 0) / perMerge.length),
    maxConvergeMs: Math.max(...perMerge.map((m) => m.convergeMs)),
    perMerge,
  };
  writeFileSync(join(out, "throughput.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`THROUGHPUT ${c.merged} merged + ${c.rejected} not merged in ${(ms / 1000).toFixed(1)} s = ${perHour} merged changes/hour; ` +
    `${perMerge.length} live updates (${c.batches} batches), ${c.gateRuns} gate runs, avg live ${report.avgLiveMs} ms`);
});
