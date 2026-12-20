// T-26 acceptance (M3 done): three friends build live, end to end. Real
// party server (the `npm start` wiring in server/app/src/boot.ts) with the
// real agents on fake models ($0), the real game store, local game host,
// merge queue and hot reload; real Godot for the game servers, the parties'
// web builds and every live patch. The lane agent is scripted (no model):
// it makes the change a task asks for (server/app/tests/world-e2e/server.ts).
//
//   1. Ana (desktop host), Ben (phone) and Cy (desktop) make a party, pitch,
//      vote, realize and approve a plan on the multiplayer platformer kit;
//      Cy owns the lane that looks after the critters.
//   2. "Join world": all three play in the party's own live world (its own
//      web build, not the image's).
//   3. Ben asks his buddy to "make jumps higher": harness, merge queue, live
//      patch; all three worlds jump higher without anyone leaving.
//   4. Cy calls out a critter in the world (C, then click it): it routes to
//      Cy's lane, the fix goes live, and Cy's buddy says "Fixed".
//   5. Two lanes at once (Ana's request, Cy's second call-out): both land.
//   6. A playtest round: feedback becomes next-sprint tasks.
//   7. The server restarts: the world comes back with every change, and
//      everyone rejoins where they stood.
// Videos, screenshots and timings in test-results/world-e2e/.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { partyRunMarker, roleModels } from "./party-run-marker";
import { builtInAskBack, effectOk, hueShare, pitchKept, type Expect, type Measure } from "./strict-bar";
import { CLICK_MARGIN_PX, critterTarget, disagreeing, everyInstanceAgrees, type ProbeCritters } from "./probe-check";

/** Realize votes: most questions are the "Group vote"; the art style is UI-3's hidden style vote ("Pick a look"). */
const REALIZE_VOTE = /^(Group vote|Pick a look)$/;
const REALIZE_PICK_A = /^(Vote a|Pick style a): /;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const OUT = resolve("test-results/world-e2e");
const SHOTS = join(OUT, "screens");
const VIDEOS = join(OUT, "videos");
const PORT = Number(process.env.BP_WORLD_PORT ?? 2587);
const BASE = `http://127.0.0.1:${PORT}`;
const GODOT = process.env.GODOT;
/**
 * `make live-world-live` (manual, Mike-funded): real Claude workers make the
 * asked changes, so the test checks the direction of each change, not the
 * scripted lane agent's exact numbers.
 */
const LIVE = process.env.BP_WORLD_LIVE === "1";
/** Real worker progress and outcome lines from the party server (src/workers.ts, tests/world-e2e/server.ts). */
const WORKER_LINE = /^\[workers\]|^\[world-e2e harness\]/;
type Tuning = { jump_velocity?: number; player_speed?: number; critter_speed?: number };
let critterAfterFirst = 27.5;
const want = {
  jump: (t: Tuning) => (LIVE ? (t.jump_velocity ?? 0) < -560 : t.jump_velocity === -700),
  critter1: (t: Tuning) => (LIVE ? (t.critter_speed ?? 99) < 55 : t.critter_speed === 27.5),
  critter2: (t: Tuning) => (LIVE ? (t.critter_speed ?? 99) < critterAfterFirst : t.critter_speed === 13.8),
  run: (t: Tuning) => (LIVE ? (t.player_speed ?? 0) > 200 : t.player_speed === 260),
};
/**
 * T-94: a varied party run (tests/world-e2e/party-runs.json): BP_PARTY_RUN=<n>
 * (1-based), or, for `make live-world-live`, party-run.txt next to this file.
 * It replaces the main test: its own kit, pitches and requests, and (live,
 * realBuild) the first version built by real workers.
 */
interface PartyRun {
  kit: string;
  pitches: [string, string, string];
  /** T-96 (strict set): `expect` is what the world must measurably show after the request. */
  requests: { who: "Ana" | "Ben" | "Cy"; text: string; kind: string; expect?: Expect }[];
  /** Both requests at once (two friends, one moment). */
  together?: boolean;
  /** How many friends open the world (default 3; the 3D kit runs with 2 on the shared CI runner). */
  inWorld?: number;
  realBuild?: boolean;
}
// T-96: `<n> live-models` in the marker runs the party's real role models (live variant only).
const MARKER = partyRunMarker(process.env.BP_PARTY_RUN || (process.env.BP_WORLD_LIVE === "1" && existsSync(resolve("tests/world-e2e/party-run.txt")) ? readFileSync(resolve("tests/world-e2e/party-run.txt"), "utf8") : ""));
const RUN_N = MARKER.n;
const MODELS = roleModels({ live: LIVE, marker: MARKER.models });
// T-96: `s<n>` is the stricter set (party-runs-strict.json); T-94's ten stay as a regression set.
const RUNS_FILE = MARKER.set === "strict" ? "party-runs-strict.json" : "party-runs.json";
const STRICT = MARKER.set === "strict";
/** BP_STRICT_RECORD=1: measure and record every strict check but fail none (a $0 dry check of the bar itself). */
const STRICT_RECORD = process.env.BP_STRICT_RECORD === "1";
const RUN: PartyRun | undefined = RUN_N
  ? { realBuild: true, ...(JSON.parse(readFileSync(resolve(`tests/world-e2e/${RUNS_FILE}`), "utf8")) as { runs: PartyRun[] }).runs[RUN_N - 1]! }
  : undefined;
if (RUN_N && !RUN?.kit) throw new Error(`no party run ${RUN_N} in ${RUNS_FILE}`);
const SERVER_DIR = resolve("../../server/app");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const data = mkdtempSync(join(tmpdir(), "bp-world-e2e-"));
const e2eDir = join(data, "e2e");
const log: string[] = [];
/** T-94: each friend's own game lines (Net, Reload, errors), repeats folded, printed when a party run ends. */
const gameLines: Record<string, string[]> = {};
let server: ChildProcess | undefined;

// ------------------------------------------------------------------ server

async function startServer(): Promise<void> {
  // node itself (not npx), so the SIGTERM in stopServer() reaches the app and it saves every world.
  const child = spawn(process.execPath, ["--import", "tsx", "tests/world-e2e/server.ts"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      PUBLIC_URL: BASE,
      DATABASE_PATH: join(data, "party.sqlite"),
      GAMES_DIR: join(data, "games"),
      PLAY_DIR: join(data, "play"),
      WORLDS_DIR: join(data, "worlds"),
      WEB_DIR: resolve("dist"),
      // T-96: "live" (party-run marker `<n> live-models`) runs the real Director, Producer, flow, call-out and buddy models.
      BUILDPARTY_MODELS: MODELS,
      // Only the live variant spends: real workers for the asked changes (the party chat stays scripted unless MODELS is live).
      ANTHROPIC_API_KEY: LIVE ? (process.env.ANTHROPIC_API_KEY ?? "") : "",
      BP_WORLD_LIVE: LIVE ? "1" : "",
      // T-94: the party run's first version goes to the real workers too (live only).
      BP_WORLD_REAL_BUILD: LIVE && RUN?.realBuild ? "1" : "",
      BP_PARTY_RUN: RUN ? String(RUN_N) : "",
      // T-96: strict runs; the dry scripted worker then makes the real edit for tweaks it knows (a $0 check of the bar's pass path).
      BP_PARTY_SET: RUN ? MARKER.set : "",
      // T-94: the first version is playable once its first tasks are in. T-96: 2 (kit, core loop): the strict bar now
      // checks playability itself (each friend moves and scores), and in live-model run 3 a big third task (an upgrade
      // screen) hit the worker wall and held back a core loop that already played.
      FIRST_PLAYABLE_TASKS: RUN ? (STRICT ? "2" : "3") : "",
      // T-94 (from series 2 run 4): the code-first reviewer. On T-95's labelled set it rejected fewer correct
      // changes than the classic one (9 vs 11 of 15) and accepted no wrong one; the classic reviewer rejected
      // correct first-version work in 3 live runs (style nits, a demo's own number).
      BP_REVIEWER: process.env.BP_REVIEWER ?? (RUN ? "code-first" : ""),
      BP_GAME_HOST: "local",
      BP_GAME_PORTS: process.env.BP_WORLD_GAME_PORTS ?? "9300-9319",
      BP_GAME_DATA_DIR: join(data, "game-data"),
      BP_GAME_MEMORY_MB: "0",
      BP_GAME_CPU_PERCENT: "0",
      BP_E2E_DIR: e2eDir,
      BP_GAME_PROBE_OUT: join(e2eDir, "probe"),
      GODOT: GODOT!,
      PITCH_WAIT_MS: "120000",
      VOTE_WAIT_MS: "120000",
      REVIEW_WAIT_MS: "120000",
      QUESTION_WAIT_MS: "90000",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const keep = (d: Buffer) => {
    for (const line of d.toString().split("\n")) {
      if (!line.trim()) continue;
      log.push(line);
      // T-47: the live variant's worker lines go straight to the job log.
      if (LIVE && WORKER_LINE.test(line)) console.log(line);
      // T-96: proof the plan contracts ran (the worker child's "[contract] written/none" lines).
      else if (RUN && /^\[contract(-writer)?\]/.test(line)) console.log(line.slice(0, 400));
      // T-94: what the party did with a request or the build, in the job log too (the artifact can be hard to reach).
      else if (RUN && ((/call-out|change request|realize|build|park|paused|usage|sprint|startPhase|mergequeue|rejected|refused|conflict|crash|signal|SCRIPT ERROR|ERROR:|livereload|reload/i.test(line) && !/"route":/.test(line)) || /"route":"\/patches\//.test(line) || /"stream":"stderr"/.test(line))) console.log(`[server] ${line.slice(0, 400)}`);
    }
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  server = child;
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`the party server exited (${child.exitCode}):\n${log.slice(-40).join("\n")}`);
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`the party server did not come up:\n${log.slice(-40).join("\n")}`);
}

/** SIGTERM, as a deploy would: the app saves every world and stops its game servers. */
async function stopServer(): Promise<void> {
  const child = server;
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await Promise.race([gone, new Promise((r) => setTimeout(r, 30_000))]);
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      /* gone */
    }
  }
}

test.beforeAll(async () => {
  test.skip(!GODOT, "needs GODOT (scripts/ci/install-godot.sh --templates)");
  await startServer();
});

test.afterAll(async () => {
  await stopServer();
  try {
    process.kill(-server!.pid!, "SIGKILL");
  } catch {
    /* gone */
  }
  writeFileSync(join(OUT, "server.log"), log.join("\n") + "\n");
  for (const f of ["harness.jsonl", "kit.txt"]) if (existsSync(join(e2eDir, f))) writeFileSync(join(OUT, f), readFileSync(join(e2eDir, f)));
  // A real worker's child can still be writing in the data folder for a moment
  // after the server stops (series 3 run 2 failed here, ENOTEMPTY, after the
  // party run itself passed): retry, and never fail the run on temp cleanup.
  if (!process.env.KEEP) {
    try {
      rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (e) {
      console.log(`[world-e2e] could not remove ${data}: ${(e as Error).message}`);
    }
  }
});

// ------------------------------------------------------------------ people

interface Person {
  name: string;
  phone: boolean;
  ctx: BrowserContext;
  /** The party page. */
  page: Page;
  /** The game world tab. */
  game?: Page;
  /** T-96: the world tab's page loads after the hero first showed up (the product's restart reload moves it to a new base). */
  moves?: string[];
  /** The base build the world tab first loaded. */
  joinBase?: string;
}

async function person(browser: Browser, name: string, phone: boolean): Promise<Person> {
  const ctx = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    // T-94 party runs: no video. Three software-rendered clients plus their
    // video encoders starved the real workers on the 4-core runner (series 3
    // run 3: open-world tasks took ~5 min before the friends joined, then two
    // ran out of their 12-min wall). Screenshots and game logs stay.
    ...(RUN ? {} : { recordVideo: { dir: VIDEOS, size: phone ? PHONE : DESKTOP } }),
  });
  return { name, phone, ctx, page: await ctx.newPage() };
}

const shot = (p: Person, step: string, page: Page = p.page) =>
  page.screenshot({ path: join(SHOTS, `${step}-${p.name.toLowerCase()}-${p.phone ? "phone" : "desktop"}.png`) });

// UI-1: phone tabs are Buddy, Stage and Party, found by test id.
const SHELL_TAB = { "Buddy chat": "tab-buddy", Board: "tab-stage", Party: "tab-party" } as const;

async function tab(p: Person, name: "Buddy chat" | "Board" | "Party") {
  if (p.phone) await p.page.getByTestId(SHELL_TAB[name]).click();
}

const chatLog = (p: Person) => p.page.getByRole("log", { name: /Chat with/ });
const lastSent = new Map<string, number>();

/** One chat line to the buddy, paced like a person (the server allows one every 2 s, burst 3). */
async function say(p: Person, text: string): Promise<number> {
  await tab(p, "Buddy chat");
  const wait = 2_100 - (Date.now() - (lastSent.get(p.name) ?? 0));
  if (wait > 0) await p.page.waitForTimeout(wait);
  await p.page.getByPlaceholder(/^Message /).fill(text);
  await p.page.getByRole("button", { name: "Send", exact: true }).click();
  const at = Date.now();
  lastSent.set(p.name, at);
  return at;
}

async function heard(p: Person, text: RegExp | string, timeout = 30_000) {
  await tab(p, "Buddy chat");
  await expect(chatLog(p).getByTestId("chat-msg").filter({ hasText: text }).last()).toBeVisible({ timeout });
}

/** Talk to the buddy until this person's pitch is on the Board (T-15's script). */
async function pitch(p: Person, idea: string) {
  await tab(p, "Buddy chat");
  const script = ["I like games we play together", idea, "ok", "ok", "ok", "ok", "ok", "ok"];
  for (let i = 0; i < 20; i++) {
    const texts = await chatLog(p).getByTestId("chat-msg").allInnerTexts();
    const last = texts.filter((t) => t.trim()).at(-1) ?? "";
    if (/posted|on the Board/i.test(last) && i > 2) break;
    const line = /May I post/i.test(last) ? "yes" : (script.shift() ?? "ok");
    const before = texts.length;
    await say(p, line);
    await expect.poll(async () => (await chatLog(p).getByTestId("chat-msg").count()) > before + 1, { timeout: 20_000 }).toBe(true);
    if (line === "yes") break;
  }
}

// ------------------------------------------------------------------ the world

interface Probe {
  version: { base?: string; patches?: string[] };
  overlay: string;
  players: Record<string, { pos: [number, number]; vel: [number, number]; coins: number; member: string; score?: number; size?: number }>;
  /** T-96: nodes in the world by name/script token, and the moving non-hero bodies. */
  census?: Record<string, number>;
  others?: { count: number; mean: number };
  tuning: { player_speed?: number; jump_velocity?: number; critter_speed?: number };
  /** T-26b: each hero's and critter's own tuning; `tuning` is set only where they all agree. */
  instances?: { player_speed?: number[]; jump_velocity?: number[]; critter_speed?: number[] };
  /** T-15f: every live critter's click point in window pixels, on or off screen. */
  critters_at?: [number, number, string][];
  window?: [number, number];
  callout?: { active?: boolean; sent?: number };
}

/** What a friend's game tab runs right now (the WorldProbe autoload). */
async function probe(p: Person): Promise<Probe | undefined> {
  const raw = await p.game!.evaluate(() => (window as unknown as { __bpProbe?: string }).__bpProbe).catch(() => undefined);
  return raw ? (JSON.parse(raw) as Probe) : undefined;
}

/** What the party's game server runs right now. */
function serverProbe(): Probe | undefined {
  try {
    return JSON.parse(readFileSync(join(e2eDir, "probe", "server.json"), "utf8")) as Probe;
  } catch {
    return undefined;
  }
}

async function everyone(people: Person[], what: string, ok: (p: Probe) => boolean, timeout = LIVE ? 900_000 : 120_000): Promise<Record<string, number>> {
  const seenAt: Record<string, number> = {};
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = serverProbe();
    // T-26b: every hero and critter instance, not just the last one the probe read.
    if (s && everyInstanceAgrees(s) && ok(s) && seenAt.server === undefined) seenAt.server = Date.now();
    for (const p of people) {
      if (seenAt[p.name] !== undefined) continue;
      const v = await probe(p);
      if (v && everyInstanceAgrees(v) && ok(v)) seenAt[p.name] = Date.now();
    }
    if (Object.keys(seenAt).length === people.length + 1) return seenAt;
    await new Promise((r) => setTimeout(r, 150));
  }
  const views = await Promise.all(
    people.map(async (p) => {
      const v = await probe(p);
      const off = v ? disagreeing(v) : [];
      return `${p.name}: ${JSON.stringify(v)}${off.length ? `\n  instances that differ: ${off.join("; ")}` : ""}`;
    }),
  );
  const sp = serverProbe();
  const spOff = sp ? disagreeing(sp) : [];
  throw new Error(`timed out waiting for ${what}\nserver: ${JSON.stringify(sp)}${spOff.length ? `\n  instances that differ: ${spOff.join("; ")}` : ""}\n${views.join("\n")}\n${log.filter((l) => WORKER_LINE.test(l)).slice(-10).join("\n")}\n${log.filter((l) => !/"route":"\/parties\/:id\/budget"/.test(l)).slice(-30).join("\n")}`);
}

/** Opens "Join world" (a new tab with the party's own web build) and waits for this friend's hero in it. */
async function joinWorld(p: Person): Promise<void> {
  await tab(p, "Party");
  const link = p.page.getByRole("link", { name: "Join world" });
  await expect(link).toBeVisible({ timeout: 120_000 });
  expect(await link.getAttribute("href"), "the party's own web build").toMatch(/^\/party-worlds\/p_\w+\/[0-9a-f]{32}\/[\w.+-]+\/index\.html#.*base=/);
  const [game] = await Promise.all([p.ctx.waitForEvent("page"), link.click()]);
  p.game = game;
  game.on("console", (m) => {
    // T-94: Net's own lines say why a join failed (refused, unreachable, an auth timeout).
    const important = /Reload:|SCRIPT ERROR|ERROR|^Net:|^Kit:/.test(m.text());
    if (important) log.push(`[${p.name} game] ${m.text()}`);
    if (important || (RUN && m.text().trim())) {
      const mine = (gameLines[p.name] ??= []);
      if (!mine.at(-1)?.endsWith(m.text())) mine.push(`${new Date().toISOString().slice(11, 19)} ${m.text()}`);
      if (mine.length > 200) mine.splice(0, mine.length - 200);
    }
  });
  // T-94: on the shared CI runner a 3D world's web client (software WebGL, next to the other friends'
  // tabs, the world server and a busy worker) took about two minutes to boot: live runs wait 4.
  const t0 = Date.now();
  const end = t0 + (LIVE ? 240_000 : 120_000);
  while ((await probe(p))?.players[p.name] === undefined) {
    if (Date.now() > end) {
      // Everything that says why, for a CI run nobody watched.
      const title = await game.title().catch(() => "?");
      throw new Error(`${p.name}'s hero never showed up in the world\npage: ${game.url()} (${title})\n${p.name} sees: ${JSON.stringify(await probe(p))}\nserver: ${JSON.stringify(serverProbe())}\n${log.filter((l) => !/"route":"\/(parties\/:id\/(budget|code)|party-worlds\/)/.test(l)).slice(-40).join("\n")}`);
    }
    await game.waitForTimeout(500);
  }
  if (RUN) console.log(`[world-e2e] ${p.name}'s hero is in the world after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // A mark that only survives while the page is not reloaded: "without leaving".
  await game.evaluate(() => ((window as unknown as { __bpStayed?: boolean }).__bpStayed = true));
  p.moves = [];
  p.joinBase = baseOf(game.url());
  game.on("framenavigated", (f) => {
    if (f === game.mainFrame()) p.moves!.push(f.url());
  });
}

/** The base in a party web build's path (/party-worlds/<party>/<key>/<base>/index.html). */
const baseOf = (url: string) => /\/party-worlds\/[^/]+\/[^/]+\/([^/]+)\/index\.html/.exec(new URL(url).pathname)?.[1];

/**
 * The friend never left the world: the page was never reloaded, or (T-96) every load was the
 * product's own restart reload onto a new base build, and the page now runs the server's base.
 */
async function stayed(p: Person): Promise<boolean> {
  if (await p.game!.evaluate(() => (window as unknown as { __bpStayed?: boolean }).__bpStayed === true)) return true;
  const moves = p.moves ?? [];
  let prev = p.joinBase;
  let each = true;
  for (const u of moves) {
    const b = baseOf(u);
    // A new base's page may load twice: the "getting the world ready" page retries until its export is there.
    if (!b || b === p.joinBase || (b !== prev && moves.slice(0, moves.indexOf(u)).some((v) => baseOf(v) === b))) each = false;
    prev = b;
  }
  const ok = each && moves.length > 0 && (await probe(p))?.version.base === serverProbe()?.version.base && prev === serverProbe()?.version.base;
  if (ok) console.log(`[world-e2e] ${p.name}'s page moved to the new base build ${prev} on its own (a restart), and stayed in the world`);
  else console.log(`[world-e2e] ${p.name} left the world? joined on ${p.joinBase}, page loads ${JSON.stringify(moves.map((u) => baseOf(u) ?? u.slice(0, 120)))}, runs ${(await probe(p))?.version.base}, server ${serverProbe()?.version.base}`);
  return ok;
}

async function hold(p: Person, input: [number, number] | null) {
  await p.game!.evaluate((i) => ((window as unknown as { __bpInput?: unknown }).__bpInput = i), input);
}

/**
 * T-97: every hero still on the server for a whole second, by position. Zero velocity is not
 * enough: a hero riding a moving platform has none of its own and still moves, and platforms
 * start again from their origin after a restart (seen on CI: Cy on the vertical platform at
 * y 253 before the restart, on the floor at y 320 after). A hero that moves steps off: a short
 * walk right, then left, until it stands still.
 */
async function standingOnGround(people: Person[]): Promise<void> {
  const at = () => serverProbe()?.players ?? {};
  let moving: string[] = [];
  for (let round = 0; round < 8; round++) {
    const a = at();
    await new Promise((r) => setTimeout(r, 1000));
    const b = at();
    moving = people.map((p) => p.name).filter((n) => !a[n] || !b[n] || Math.hypot(b[n]!.pos[0] - a[n]!.pos[0], b[n]!.pos[1] - a[n]!.pos[1]) > 0.5);
    if (!moving.length) return;
    for (const p of people.filter((x) => moving.includes(x.name))) await hold(p, [round % 2 ? -1 : 1, 0]);
    await new Promise((r) => setTimeout(r, 300));
    for (const p of people.filter((x) => moving.includes(x.name))) await hold(p, null);
  }
  throw new Error(`still moving after 8 tries: ${moving.join(", ")} (${JSON.stringify(at())})`);
}

const timings: { change: string; askedBy: string; ms: Record<string, number> }[] = [];
function timed(change: string, askedBy: string, t0: number, seenAt: Record<string, number>) {
  const ms = Object.fromEntries(Object.entries(seenAt).map(([k, t]) => [k, t - t0]));
  timings.push({ change, askedBy, ms });
  writeFileSync(join(OUT, "timings.json"), JSON.stringify(timings, null, 2) + "\n");
}

function harnessRuns(): { taskId: string; laneId: string; task: string; files?: string[]; start?: number; end?: number }[] {
  const f = join(e2eDir, "harness.jsonl");
  return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

/**
 * Cy points at a critter in the world: C, then a click on it; the party tab's
 * sheet opens. Critters walk, so like a person Cy tries again (Cancel) when
 * the click lands on the spike or block next to it.
 *
 * T-15f: every step waits on the game's own state, never on a retry. Cy
 * clicks only a critter inside the game window (critterTarget; a click
 * outside it never reaches the picker and blurs the canvas, which lost the
 * retry's Escape too: the CI flake), the picker must enter call-out mode
 * before the click and take the click after it, and only then does the
 * party tab have to open the sheet. A click the picker did not take, or a
 * call-out it sent that opened no sheet, fails at once with what it saw.
 */
async function calloutCritter(p: Person, chip: string) {
  const sheet = p.page.getByRole("dialog").filter({ hasText: /What's wrong with the/ });
  const picker = async () => (await probe(p))?.callout ?? {};
  for (let attempt = 1; ; attempt++) {
    await p.game!.bringToFront();
    await p.game!.locator("canvas").first().focus();
    await p.game!.keyboard.press("c");
    await expect.poll(async () => (await picker()).active, { message: `${p.name}'s game entered call-out mode (C)`, timeout: 10_000 }).toBe(true);
    const sentBefore = (await picker()).sent ?? 0;
    let at: [number, number, string] | null = null;
    for (let i = 0; i < 10 && !at; i++) at = await clickCritter(p, (await aimAtCritter(p))[2]);
    expect(at, `${p.name} clicked a critter inside the game window`).not.toBeNull();
    const box = await p.game!.locator("canvas").first().boundingBox();
    expect(box, "the game canvas").not.toBeNull();
    const inCanvas = at![0] > box!.x && at![0] < box!.x + box!.width && at![1] > box!.y && at![1] < box!.y + box!.height;
    expect(inCanvas, `the click (${at![0]}, ${at![1]}) is on the game canvas ${JSON.stringify(box)}`).toBe(true);
    // The picker took the click: it left call-out mode and sent one call-out.
    const took = await expect
      .poll(async () => {
        const c = await picker();
        return !c.active && (c.sent ?? 0) > sentBefore;
      }, { timeout: 10_000 })
      .toBe(true)
      .then(() => true, () => false);
    if (!took) {
      throw new Error(`${p.name}'s click at (${at![0]}, ${at![1]}) on ${at![2]} never reached the game's picker\nprobe: ${JSON.stringify(await probe(p))}\ncanvas: ${JSON.stringify(box)}\n${log.slice(-30).join("\n")}`);
    }
    await p.page.bringToFront();
    // T-26b: the picker sent it and no sheet opened = the product lost a friend's call-out: a failure, not a retry.
    const opened = await sheet.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false);
    if (!opened) {
      const drops = await calloutDrops(p);
      throw new Error(`${p.name}'s call-out was sent by the game but the party tab opened no sheet (lost)\nprobe: ${JSON.stringify(await probe(p))}\ndrops: ${JSON.stringify(drops)}\n${log.slice(-30).join("\n")}`);
    }
    if (/critter/i.test(await sheet.getByRole("heading").innerText())) break;
    console.log(`[world-e2e] call-out try ${attempt}: the click on ${at![2]} picked "${await sheet.getByRole("heading").innerText()}"`);
    expect(attempt, "Cy picked a critter within 6 tries").toBeLessThan(6);
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toHaveCount(0);
  }
  await sheet.getByRole("button", { name: chip }).click();
  await shot(p, `callout-sheet-${chip.toLowerCase().replace(/\W+/g, "-")}`);
  await sheet.getByRole("button", { name: "Send call-out" }).click();
  await expect(sheet).toHaveCount(0);
  await expectNoCalloutDrops([p]);
}

/** T-15f: where the critters are on this friend's screen, as of the game's last frame. */
async function critters(p: Person): Promise<ProbeCritters> {
  const raw = await p.game!.evaluate(() => (window as unknown as { __bpCritters?: string }).__bpCritters).catch(() => undefined);
  return raw ? (JSON.parse(raw) as ProbeCritters) : {};
}

/**
 * T-15f: clicks critter `id` where the game's last frame drew it, in one step
 * inside the page (read and click with no round trip between them: a
 * critter walks about 66 window px a second, and under CPU load the round
 * trips alone took over a second, so the click picked the block beside it).
 * Mouse down on the canvas and up on the window, as Godot's web input
 * listens. Returns the page point it clicked, or null when the critter is no
 * longer well inside the window (aim again).
 */
async function clickCritter(p: Person, id: string): Promise<[number, number, string] | null> {
  return p.game!.evaluate(
    ([id, margin]) => {
      const raw = (window as unknown as { __bpCritters?: string }).__bpCritters;
      const aim = raw ? (JSON.parse(raw) as { window?: [number, number]; critters_at?: [number, number, string][] }) : {};
      const [w, h] = aim.window ?? [0, 0];
      const c = (aim.critters_at ?? []).find((a) => a[2] === id);
      const canvas = document.querySelector("canvas");
      if (!c || !canvas || c[0] < margin || c[0] > w - margin || c[1] < margin || c[1] > h - margin) return null;
      const r = canvas.getBoundingClientRect();
      const x = r.left + (c[0] * r.width) / canvas.width;
      const y = r.top + (c[1] * r.height) / canvas.height;
      const init = { clientX: x, clientY: y, screenX: x, screenY: y, button: 0, bubbles: true, cancelable: true, view: window };
      canvas.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
      window.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
      return [x, y, id] as [number, number, string];
    },
    [id, CLICK_MARGIN_PX] as [string, number],
  );
}

/**
 * T-15f: walks this friend's hero toward the nearest live critter until one
 * is well inside the game window, stops, and returns where to click it
 * (window pixels = page pixels: the canvas fills the page), read from the
 * game's last frame.
 */
async function aimAtCritter(p: Person): Promise<[number, number, string]> {
  let last: ProbeCritters = {};
  let walked = false;
  for (let i = 0; i < 80; i++) {
    last = await critters(p);
    const t = critterTarget(last);
    if ("at" in t && !walked) return t.at;
    if ("at" in t) {
      // Stand still before aiming: the camera follows the hero.
      await hold(p, null);
      await p.game!.waitForTimeout(400);
      walked = false;
      continue;
    }
    walked = t.walk !== 0;
    await hold(p, t.walk === 0 ? null : [t.walk, 0]);
    await p.game!.waitForTimeout(250);
  }
  await hold(p, null);
  // T-97: seen once on CI with no live critter at all; the full views say whether it was stomped, hidden or never there.
  throw new Error(`no live critter came well inside ${p.name}'s game window in 20 s\nlast: ${JSON.stringify(last)}\nserver: ${JSON.stringify(serverProbe())}\n${p.name}: ${JSON.stringify(await probe(p))}\n${log.slice(-20).join("\n")}`);
}

/** T-26b: call-outs the party tab dropped as "another world's" (src/lib/callout.ts noteCalloutDrop). */
async function calloutDrops(p: Person): Promise<{ count: number; last?: unknown }> {
  return (await p.page.evaluate(() => (window as unknown as { __bpCalloutDrops?: { count: number; last?: unknown } }).__bpCalloutDrops).catch(() => undefined)) ?? { count: 0 };
}

/** Every drop here is unexpected: each friend's party tab only ever sees its own party's world. */
async function expectNoCalloutDrops(people: Person[]): Promise<void> {
  for (const q of people) {
    const d = await calloutDrops(q);
    expect(d.count, `${q.name}'s party tab dropped ${d.count} call-out(s) as another world's: ${JSON.stringify(d.last)}`).toBe(0);
  }
}

/** test.step, plus a timestamped line in the CI log (a run that hits the job limit still says where it was). */
const t0 = Date.now();
function step<T>(name: string, body: () => Promise<T>): Promise<T> {
  console.log(`[world-e2e +${Math.round((Date.now() - t0) / 1000)} s] ${name}`);
  return test.step(name, body);
}

// ------------------------------------------------------------------ the test

test("three friends build live: request, call-out, two lanes at once, playtest, restart", async ({ browser }) => {
  test.skip(!!RUN, "a T-94 party run replaces the main test");
  const ana = await person(browser, "Ana", false);
  const ben = await person(browser, "Ben", true);
  const cy = await person(browser, "Cy", false);
  const all = [ana, ben, cy];
  // T-26b: the base build friends joined on (set in "Join world"); live changes keep it.
  let joinedBase: string | undefined;
  const stillOnJoinedBase = async () => {
    expect(serverProbe()?.version.base, "the base friends joined on is unchanged: a live patch, not a silent restart").toBe(joinedBase);
    await everyone(all, "still on the base they joined (live patches only)", (v) => v.version.base === joinedBase);
  };

  await step("a party: start, join, pitch, vote, realize, a lane for Cy, approve, build", async () => {
    await ana.page.goto(BASE + "/");
    // T-43: "Start a party" opens the start sheet; the decide mode is folded under "How will you decide?".
    await ana.page.getByRole("button", { name: "Start a party" }).click();
    await ana.page.getByLabel("Your name").fill("Ana");
    await ana.page.getByText(/How will you decide\?/).click();
    await ana.page.getByRole("radio", { name: /Everyone pitches/ }).check();
    await ana.page.getByRole("button", { name: "Open my lobby" }).click();
    await expect(ana.page).toHaveURL(/\/party\/p_\w+$/);
    const invite = await ana.page.getByLabel("Invite link").inputValue();
    for (const f of [ben, cy]) {
      await f.page.goto(invite);
      await f.page.getByLabel("Your name").fill(f.name);
      await f.page.getByRole("button", { name: "Join" }).click();
      await expect(f.page.getByRole("log", { name: /Chat with/ }).or(f.page.getByRole("tablist")).first()).toBeVisible();
    }
    await expect(ana.page.getByTestId("seat-filled")).toHaveCount(3);

    await ana.page.getByTestId("start-phase").click();
    await pitch(ana, "A co-op platformer where we jump across glowing mushroom caves and stomp critters");
    await pitch(ben, "A platformer race where we jump over spikes and collect coins together");
    await pitch(cy, "A side-scrolling platformer where friends stomp little critters and grab coins");

    await expect(ana.page.getByTestId("phase-banner")).toContainText("Vote for the game", { timeout: 60_000 });
    const mergedId = await ana.page.locator('[data-testid="card"][data-kind="merged"]').first().getAttribute("data-card-id");
    for (const p of all) {
      await tab(p, "Board");
      await p.page.locator(`[data-card-id="${mergedId}"]`).getByTestId("vote-up").click();
    }
    for (const p of all) await expect(p.page.getByTestId("phase-banner")).toContainText("Realize together", { timeout: 60_000 });

    for (let i = 0; i < 12; i++) {
      const vote = ana.page.getByRole("region", { name: REALIZE_VOTE });
      const approve = ana.page.getByRole("region", { name: /Lock in the plan/ });
      await expect(vote.or(approve)).toBeVisible({ timeout: 60_000 });
      if (await approve.isVisible()) break;
      const question = (await vote.locator(".question").innerText()).trim();
      for (const p of all) {
        await tab(p, "Board");
        // Wait for this friend's page to reach the same question: the host's page can be one patch ahead.
        const v = p.page.getByRole("region", { name: REALIZE_VOTE }).filter({ has: p.page.locator(".question", { hasText: question }) });
        if (!(await v.waitFor({ timeout: 15_000 }).then(() => true, () => false))) continue;
        await v.getByRole("button", { name: REALIZE_PICK_A }).click();
      }
      await expect(ana.page.getByRole("region", { name: REALIZE_VOTE }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 30_000 });
    }

    // Cy takes a lane; its agent looks after the critters (the scripted worker touches their script).
    await tab(cy, "Board");
    const claim = cy.page.getByRole("button", { name: /^Claim / }).first();
    await expect(claim).toBeVisible();
    const laneId = await claim.locator("xpath=ancestor::li[@data-lane-id]").getAttribute("data-lane-id");
    expect(laneId).toBeTruthy();
    writeFileSync(join(e2eDir, "critter-lane.txt"), `${laneId}\n`);
    await claim.click();
    await expect(cy.page.locator(`li[data-lane-id="${laneId}"]`).getByRole("button", { name: /^Release / })).toBeVisible();
    await shot(ana, "01-plan");

    // UI-4 ready-check: Ben and Cy are in, Ana locks it in.
    for (const p of [ben, cy]) {
      await tab(p, "Board");
      await p.page.getByTestId("plan-view").getByTestId("im-in").click();
    }
    await tab(ana, "Board");
    await expect(ana.page.getByTestId("lock-in")).toBeEnabled({ timeout: 15_000 });
    await ana.page.getByTestId("lock-in").click();
    for (const p of all) await expect(p.page.getByRole("link", { name: "Play the game" })).toBeVisible({ timeout: 300_000 });
    expect(readFileSync(join(e2eDir, "kit.txt"), "utf8").trim(), "the party's game starts from the multiplayer platformer kit").toBe("mp-platformer");
    const critterRun = harnessRuns().find((r) => r.laneId === laneId && r.files?.includes("kit/critter.gd"));
    expect(critterRun, "Cy's lane worked on the critters during the build").toBeTruthy();
    await shot(ana, "02-built");
  });

  await step("Join world: all three in the party's own live world", async () => {
    await tab(ana, "Party");
    await ana.page.getByRole("button", { name: "Join world" }).click();
    for (const p of all) await joinWorld(p);
    await everyone(all, "all three heroes everywhere", (v) => ["Ana", "Ben", "Cy"].every((n) => v.players[n]));
    const s = serverProbe()!;
    expect(s.tuning.jump_velocity).toBe(-560);
    expect(s.tuning.critter_speed).toBe(55);
    // T-26b: the base build everyone joined on; a live change must keep it (a restart would not).
    joinedBase = s.version.base;
    expect(joinedBase, "the world reports its base build").toBeTruthy();
    await everyone(all, "everyone on the base they joined", (v) => v.version.base === joinedBase);
    for (const p of all) await shot(p, "03-in-world", p.game);
  });

  let patches = 0;
  await step("Ben's buddy request: \"make jumps higher\" goes live for everyone", async () => {
    await say(ben, "make jumps higher");
    await heard(ben, /Send "make jumps higher" to the studio\?/);
    const t0 = await say(ben, "yes");
    const seenAt = await everyone(all, "higher jumps everywhere", (v) => want.jump(v.tuning));
    timed("make jumps higher (buddy request)", "Ben", t0, seenAt);
    for (const p of all) expect(await stayed(p), `${p.name} never left the world`).toBe(true);
    // Every hero keeps its name across the swap (the world re-instances the heroes and sets their state back).
    await expect.poll(() => Object.keys(serverProbe()?.players ?? {}).sort(), { timeout: 15_000 }).toEqual(["Ana", "Ben", "Cy"]);
    const s = serverProbe()!;
    patches = s.version.patches?.length ?? 0;
    expect(patches, "a live patch, not a restart").toBeGreaterThanOrEqual(1);
    expect(s.version.base, "the base friends joined on is unchanged: a live patch, not a silent restart").toBe(joinedBase);
    await everyone(all, "same version everywhere, on the base they joined", (v) => (v.version.patches?.length ?? 0) === patches && v.version.base === joinedBase);
    await tab(ana, "Board");
    await expect(ana.page.getByText(/Live update/).first()).toBeVisible({ timeout: 20_000 });
    for (const p of all) await shot(p, "04-jumps-higher", p.game);
    await shot(ana, "04-board");
  });

  await step("Cy calls out a critter: routed to Cy's lane, fixed live, \"Fixed\"", async () => {
    await calloutCritter(cy, "Too fast");
    await heard(cy, /Make the critter slower\?/);
    const t0 = await say(cy, "yes");
    const seenAt = await everyone(all, "slower critters everywhere", (v) => want.critter1(v.tuning));
    critterAfterFirst = serverProbe()!.tuning.critter_speed ?? critterAfterFirst;
    timed("critter too fast (call-out)", "Cy", t0, seenAt);
    await stillOnJoinedBase();
    await heard(cy, /Fixed, take a look!/, 60_000);
    const lane = readFileSync(join(e2eDir, "critter-lane.txt"), "utf8").trim();
    const run = harnessRuns().find((r) => /critter/i.test(r.task) && r.taskId.startsWith("t-"));
    expect(run?.laneId, "the call-out went to the lane that owns the critters").toBe(lane);
    for (const p of all) expect(await stayed(p)).toBe(true);
    await shot(cy, "05-fixed");
    for (const p of all) await shot(p, "05-critter-slower", p.game);
  });

  await step("two lanes at once: Ana's request and Cy's second call-out both land", async () => {
    await calloutCritter(cy, "Too fast");
    await heard(cy, /Make the critter slower\?/);
    await say(ana, "make the hero run faster");
    await heard(ana, /Send "make the hero run faster" to the studio\?/);
    const [ta, tc] = await Promise.all([say(ana, "yes"), say(cy, "yes")]);
    const t0 = Math.min(ta, tc);
    const seenAt = await everyone(all, "both changes everywhere", (v) => want.run(v.tuning) && want.critter2(v.tuning), LIVE ? 900_000 : 180_000);
    timed("run faster + critter slower again (two lanes at once)", "Ana, Cy", t0, seenAt);
    await stillOnJoinedBase();
    const runs = harnessRuns();
    const a = runs.find((r) => /run faster/.test(r.task))!;
    const c = runs.filter((r) => /critter/i.test(r.task) && r.taskId.startsWith("t-")).at(-1)!;
    expect(a.laneId).not.toBe(c.laneId);
    expect(a.start! < c.end! && c.start! < a.end!, `the two lanes' agents worked at the same time: ${JSON.stringify([a, c])}`).toBe(true);
    for (const p of all) expect(await stayed(p)).toBe(true);
    for (const p of all) await shot(p, "06-two-lanes", p.game);
  });

  await step("a playtest round: feedback becomes next-sprint tasks", async () => {
    await tab(ana, "Board");
    await ana.page.getByLabel("Play for").selectOption("1");
    await ana.page.getByTestId("playtest-start").click();
    // UI-5: the play-first stage: a big Play for the frozen version.
    await expect(ana.page.getByTestId("play-big")).toHaveText("Play version 1", { timeout: 30_000 });
    await ana.page.getByRole("button", { name: "End playtest" }).click();
    await heard(ana, "Fun 1 to 5");
    await say(ana, "4");
    await heard(ana, "One thing to change");
    await say(ana, "the critters should drop coins when we stomp them");
    await heard(ana, "OK to share");
    await say(ana, "yes");
    for (const [p, fun, note] of [[ben, 3, "I want coins from stomping critters"], [cy, 5, "more caves with glowing mushrooms"]] as const) {
      await tab(p, "Board");
      // Like a person would: clear the live-update notices off the top of the screen first.
      const dismiss = p.page.getByRole("status").getByRole("button", { name: "Dismiss" });
      for (let i = 0; i < 10 && (await dismiss.count()) > 0; i++) await dismiss.first().click();
      const form = p.page.getByRole("form", { name: "Your feedback" });
      await expect(form).toBeVisible({ timeout: 20_000 });
      await form.getByRole("button", { name: `Fun ${fun} of 5` }).click();
      await form.getByLabel("One thing to change?").fill(note);
      await form.getByRole("button", { name: "Send feedback" }).click();
    }
    await tab(ana, "Board");
    await expect(ana.page.getByRole("list", { name: "Because" }).first()).toBeVisible({ timeout: 60_000 });
    await expect(ana.page.getByRole("list", { name: "Because" }).filter({ hasText: "drop coins" }).first()).toBeVisible();
    await shot(ana, "07-next-sprint");
  });

  await step("the server restarts: the world comes back with every change, everyone where they stood", async () => {
    // Everyone moves a little first, then stands still.
    for (const [p, dir] of [[ana, 1], [ben, -1]] as const) await hold(p, [dir, 0]);
    await ana.game!.waitForTimeout(700);
    for (const p of [ana, ben]) await hold(p, null);
    await everyone(all, "everyone standing still", (v) => ["Ana", "Ben", "Cy"].every((n) => Math.abs(v.players[n]?.vel[0] ?? 1) < 0.01 && Math.abs(v.players[n]?.vel[1] ?? 1) < 0.01));
    await standingOnGround(all);
    await new Promise((r) => setTimeout(r, 2500)); // past one autosave
    const before = serverProbe()!.players;
    const tuned = serverProbe()!.tuning;

    await stopServer();
    rmSync(join(e2eDir, "probe", "server.json"), { force: true });
    for (const p of all) await p.game!.close();
    await startServer();
    for (const p of all) await p.page.reload();
    await tab(ana, "Party");
    await ana.page.getByRole("button", { name: "Join world" }).click();
    for (const p of all) await joinWorld(p);
    await everyone(all, `all three back, where they stood (${JSON.stringify(before)}), with every change`, (v) =>
      ["Ana", "Ben", "Cy"].every((n) => {
        const h = v.players[n];
        const b = before[n]!;
        return !!h && Math.hypot(h.pos[0] - b.pos[0], h.pos[1] - b.pos[1]) <= 4;
      }) && JSON.stringify(v.tuning) === JSON.stringify(tuned),
    );
    for (const p of all) await shot(p, "08-after-restart", p.game);
  });

  const all_ms = timings.flatMap((t) => Object.entries(t.ms).filter(([k]) => k !== "server").map(([, v]) => v)).sort((a, b) => a - b);
  const median = all_ms[Math.floor(all_ms.length / 2)];
  writeFileSync(join(OUT, "timings.json"), JSON.stringify({ changes: timings, requestToVisibleMs: { median, worst: all_ms.at(-1), samples: all_ms.length } }, null, 2) + "\n");
  await expectNoCalloutDrops(all);
  for (const p of all) await p.ctx.close();
});

// ------------------------------------------------------------------ T-94 party runs

interface RequestResult {
  who: string;
  text: string;
  kind: string;
  status?: string;
  failedGate?: string;
  usd?: number;
  attempts?: number;
  /** Request ("yes") to the change live in the last friend's world. */
  liveMs?: number;
  why?: string;
  /** T-96: the measured effect against the request's `expect`. */
  effect?: { expect: Expect; ok: boolean; saw: string };
}

/** The harness line of an asked change, found by its words. */
const runFor = (text: string) => harnessRuns().find((r) => r.taskId.startsWith("t-") && r.task.includes(text)) as (ReturnType<typeof harnessRuns>[number] & { status?: string; failedGate?: string; usd?: number; attempts?: number; why?: string }) | undefined;

const samePatches = (v: Probe, atLeast: number) => {
  const s = serverProbe();
  const mine = v.version.patches ?? [];
  return !!s && mine.length >= atLeast && mine.join() === (s.version.patches ?? []).join() && v.version.base === s.version.base && v.overlay === "";
};

// ------------------------------------------------------------------ T-96 stricter bar

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Holds `input` on p's hero for `ms`, sampling the server's view of that hero every 100 ms. */
async function drive(p: Person, input: [number, number], ms: number): Promise<{ pos: [number, number]; vel: [number, number]; score: number }[]> {
  const out: { pos: [number, number]; vel: [number, number]; score: number }[] = [];
  await hold(p, input);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const h = serverProbe()?.players[p.name];
    if (h) out.push({ pos: h.pos, vel: h.vel, score: h.score ?? h.coins ?? 0 });
    await sleep(100);
  }
  await hold(p, null);
  return out;
}

/** One client's screen as hue shares (the probe hands over a 48x27 RGB copy when asked). */
async function screenHues(p: Person): Promise<Record<string, number>> {
  const ask = Date.now();
  await p.game!.evaluate((a) => ((window as unknown as { __bpPixelAsk?: number }).__bpPixelAsk = a), ask);
  for (let i = 0; i < 50; i++) {
    // The probe assigns an object literal (JSON text evaluated as JS).
    const px = await p.game!.evaluate(() => (window as unknown as { __bpPixels?: { ask: number; rgb: number[] } }).__bpPixels).catch(() => undefined);
    if (px?.ask === ask) {
      const rgb: [number, number, number][] = [];
      for (let k = 0; k + 2 < px.rgb.length; k += 3) rgb.push([px.rgb[k]!, px.rgb[k + 1]!, px.rgb[k + 2]!]);
      return hueShare(rgb);
    }
    await sleep(200);
  }
  return {};
}

/** What the stricter bar compares before and after a request: Ana's hero, the other bodies, the world, her screen. */
async function measure(p: Person, kit: string): Promise<Measure> {
  const speedOf = (v: [number, number]) => Math.hypot(v[0], v[1]);
  const right = await drive(p, [1, 0], 2500);
  await drive(p, [-1, 0], 2500);
  const heroSpeed = Math.max(0, ...right.map((x) => (kit === "mp-platformer" ? Math.abs(x.vel[0]) : speedOf(x.vel))));
  let heroJump = 0;
  if (kit === "mp-platformer") {
    await sleep(800);
    const up = await drive(p, [0, -1], 1200);
    heroJump = Math.max(0, ...up.map((x) => -x.vel[1]));
    await sleep(1200);
  }
  const others: number[] = [];
  for (let i = 0; i < 15; i++) {
    const o = serverProbe()?.others;
    if (o?.count) others.push(o.mean);
    await sleep(200);
  }
  const sp = serverProbe();
  return {
    heroSpeed,
    heroJump,
    othersSpeed: others.length ? others.reduce((a, b) => a + b, 0) / others.length : 0,
    heroSize: sp?.players[p.name]?.size ?? 0,
    census: sp?.census ?? {},
    hues: await screenHues(p),
  };
}

/** "Playable" means each friend moves and scores once, not only that a hero appeared. */
async function movesAndScores(p: Person, kit: string): Promise<{ moved: number; scored: boolean; s: number }> {
  const t0 = Date.now();
  const start = serverProbe()?.players[p.name];
  const s0 = start?.score ?? start?.coins ?? 0;
  const walk = await drive(p, [1, 0], 1500);
  const moved = start && walk.length ? Math.hypot(walk.at(-1)!.pos[0] - start.pos[0], walk.at(-1)!.pos[1] - start.pos[1]) : 0;
  const pattern: [number, number][][] = kit === "mp-platformer" ? [[[1, -1], [1, 0]], [[-1, -1], [-1, 0]]] : [[[1, 0], [0, 1], [-1, 0], [0, -1]]];
  for (let round = 0; Date.now() - t0 < 75_000; round++) {
    const steps = kit === "mp-platformer" ? pattern[Math.floor((Date.now() - t0) / 30_000) % 2]! : pattern[0]!;
    for (const step of steps) {
      const got = await drive(p, step, kit === "mp-platformer" ? (step[1] < 0 ? 350 : 650) : 900);
      if (got.some((x) => x.score > s0)) return { moved: Math.round(moved), scored: true, s: Math.round((Date.now() - t0) / 1000) };
    }
  }
  return { moved: Math.round(moved), scored: false, s: Math.round((Date.now() - t0) / 1000) };
}

/** The game the party built: name and pitch from its GameSoul. */
function builtSoul(): { name: string; pitch: string } | undefined {
  const games = join(data, "games");
  for (const d of existsSync(games) ? readdirSync(games) : []) {
    const f = join(games, d, ".buildparty", "GameSoul.md");
    if (!existsSync(f)) continue;
    const t = readFileSync(f, "utf8");
    return { name: /^# (.+)$/m.exec(t)?.[1]?.trim() ?? "", pitch: /\*\*Pitch:\*\*\s*(.+)$/m.exec(t)?.[1]?.trim() ?? "" };
  }
  return undefined;
}

test(`T-94 party run ${RUN_N || "(none)"}: idea to a live game, then the friends' requests`, async ({ browser }) => {
  test.skip(!RUN, "set BP_PARTY_RUN=<n> or tests/world-e2e/party-run.txt");
  test.setTimeout(57 * 60_000);
  const run = RUN!;
  const realBuild = LIVE && run.realBuild !== false;
  // T-94: each friend on their own machine: in one browser every tab shares one GPU process, and a 3D world's
  // second client waited 2.5 min for its WebGL context behind the first one's frames (software GL on the CI
  // runner). A browser each gives each friend their own GPU process, as separate machines do.
  const own = await Promise.all([0, 1, 2].map(() => browser.browserType().launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })));
  const ana = await person(own[0]!, "Ana", false);
  const ben = await person(own[1]!, "Ben", true);
  const cy = await person(own[2]!, "Cy", false);
  const all = [ana, ben, cy];
  // T-94: the friends with a game tab. A 3D world runs with two on the shared CI runner (each friend has their
  // own machine in real play; three software-WebGL 3D clients next to the studio lost a friend at join 3 times).
  const players = all.slice(0, RUN?.inWorld ?? 3);
  const by = { Ana: ana, Ben: ben, Cy: cy };
  const result: Record<string, unknown> & { requests: RequestResult[] } = { run: RUN_N, kit: run.kit, realBuild, models: MODELS, stage: "party", requests: [] };
  const started = Date.now();
  // T-96: the party's own meter (the host page polls it): what each role spent, role models included.
  let meter: { spentUsd?: number; perAgent?: { agent: string; usd: number }[] } | undefined;
  ana.page.on("response", (r) => {
    if (r.request().method() !== "GET" || !/\/parties\/[^/]+\/budget$/.test(new URL(r.url()).pathname) || !r.ok()) return;
    r.json().then((j: typeof meter) => (meter = j), () => undefined);
  });
  const usd = () => harnessRuns().reduce((a, r) => a + ((r as { usd?: number }).usd ?? 0), 0);
  // T-96: a strict check that fails is recorded in the result line, then fails the run (unless BP_STRICT_RECORD).
  const misses: string[] = [];
  const strict = (ok: boolean, what: string) => {
    if (ok) return;
    misses.push(what.slice(0, 300));
    result.misses = misses;
    console.log(`[world-e2e] STRICT MISS: ${what.slice(0, 300)}`);
    if (!STRICT_RECORD) throw new Error(`strict bar: ${what}`);
  };
  // T-96: with live models the party estimates a task at $1, so the plan is a "big job" that waits for the host's
  // go-ahead on the usage card (Party panel, "Yes, go ahead"), as a real host would answer it. Ana says yes to each.
  let answering = MODELS === "live";
  const goAheads: string[] = [];
  const answerer = (async () => {
    while (answering) {
      const yes = ana.page.getByRole("list", { name: "Waiting for your go-ahead" }).getByRole("button", { name: "Yes, go ahead" }).first();
      if (await yes.isVisible().catch(() => false)) {
        const what = (await yes.locator("xpath=ancestor::li[1]").getAttribute("aria-label").catch(() => null)) ?? "?";
        if (await yes.click({ timeout: 5_000 }).then(() => true, () => false)) {
          goAheads.push(`${what} at ${((Date.now() - started) / 60_000).toFixed(1)} min`);
          console.log(`[world-e2e] Ana said yes to "${what}"`);
        }
      }
      await new Promise((r) => setTimeout(r, 3_000));
    }
  })();
  try {
    await step(`run ${RUN_N}: a party pitches, votes, realizes and locks in a ${run.kit} game`, async () => {
      await ana.page.goto(BASE + "/");
      await ana.page.getByRole("button", { name: "Start a party" }).click();
      await ana.page.getByLabel("Your name").fill("Ana");
      await ana.page.getByText(/How will you decide\?/).click();
      await ana.page.getByRole("radio", { name: /Everyone pitches/ }).check();
      await ana.page.getByRole("button", { name: "Open my lobby" }).click();
      await expect(ana.page).toHaveURL(/\/party\/p_\w+$/);
      const invite = await ana.page.getByLabel("Invite link").inputValue();
      for (const f of [ben, cy]) {
        await f.page.goto(invite);
        await f.page.getByLabel("Your name").fill(f.name);
        await f.page.getByRole("button", { name: "Join" }).click();
        await expect(f.page.getByRole("log", { name: /Chat with/ }).or(f.page.getByRole("tablist")).first()).toBeVisible();
      }
      await expect(ana.page.getByTestId("seat-filled")).toHaveCount(3);
      await ana.page.getByTestId("start-phase").click();
      for (const [i, p] of all.entries()) await pitch(p, run.pitches[i]!);
      await expect(ana.page.getByTestId("phase-banner")).toContainText("Vote for the game", { timeout: 60_000 });
      const mergedId = await ana.page.locator("article.card-merged").first().getAttribute("data-card-id");
      for (const p of all) {
        await tab(p, "Board");
        await p.page.locator(`article[data-card-id="${mergedId}"]`).getByRole("button", { name: /^Vote up / }).click();
      }
      for (const p of all) await expect(p.page.getByTestId("phase-banner")).toContainText("Realize together", { timeout: 60_000 });
      for (let i = 0; i < 12; i++) {
        const vote = ana.page.getByRole("region", { name: REALIZE_VOTE });
        const approve = ana.page.getByRole("region", { name: /Lock in the plan/ });
        await expect(vote.or(approve)).toBeVisible({ timeout: 60_000 });
        if (await approve.isVisible()) break;
        const question = (await vote.locator(".question").innerText()).trim();
        // T-96: friends take the recommended answer (the buddies recommend from the pitch), as a group that agrees
        // would; option a was only right while the scripted flow listed the recommended answer first.
        const options = await vote.getByRole("button", { name: /^(Vote|Pick style) [a-z]: / }).evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? ""));
        const pick = options.find((o) => / \(recommended\)$/.test(o)) ?? options[0] ?? "";
        const letter = /^(?:Vote|Pick style) ([a-z]):/.exec(pick)?.[1] ?? "a";
        if (RUN) console.log(`[world-e2e] realize: ${question.slice(0, 120)} -> ${pick.slice(0, 120)}`);
        for (const p of all) {
          await tab(p, "Board");
          // Wait for this friend's page to reach the same question: the host's page can be one patch ahead.
          const v = p.page.getByRole("region", { name: REALIZE_VOTE }).filter({ has: p.page.locator(".question", { hasText: question }) });
          if (!(await v.waitFor({ timeout: 15_000 }).then(() => true, () => false))) continue;
          await v.getByRole("button", { name: new RegExp(`^(Vote|Pick style) ${letter}: `) }).click();
        }
        await expect(ana.page.getByRole("region", { name: REALIZE_VOTE }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 30_000 });
      }
      await shot(ana, "01-plan");
      for (const p of [ben, cy]) {
        await tab(p, "Board");
        await p.page.getByTestId("plan-view").getByTestId("im-in").click();
      }
      await tab(ana, "Board");
      await expect(ana.page.getByTestId("lock-in")).toBeEnabled({ timeout: 15_000 });
      await ana.page.getByTestId("lock-in").click();
      result.stage = "build";
      const t0 = Date.now();
      for (const p of all) await expect(p.page.getByRole("link", { name: "Play the game" })).toBeVisible({ timeout: realBuild ? 25 * 60_000 : 300_000 });
      const build = harnessRuns().filter((r) => !r.taskId.startsWith("t-")) as { status?: string; error?: string; usd?: number; taskId: string; task: string; why?: string }[];
      const failed = build.filter((r) => (r.status ? r.status !== "passed" : !!r.error));
      // A task can pass its own gates and still be refused at the party's merge queue (the rebase check).
      const refused = log.map((l) => /\[mergequeue [^\]]+\] (P-\d+): rejected \((.*)/.exec(l)).filter((m): m is RegExpExecArray => !!m);
      for (const m of refused) failed.push({ taskId: m[1]!, task: `${m[1]} at the merge queue`, why: m[2]!.slice(0, 300) });
      result.build = { tasks: build.length, passed: build.length - failed.length, usd: build.reduce((a, r) => a + (r.usd ?? 0), 0), min: (Date.now() - t0) / 60_000, failed: failed.map((r) => `${r.task.slice(0, 80)}: ${(r.why ?? r.error ?? r.status ?? "").slice(0, 200)}`) };
      result.kitUsed = readFileSync(join(e2eDir, "kit.txt"), "utf8").trim();
      expect(result.kitUsed, "the pitches picked the run's kit").toBe(run.kit);
      expect(failed, "every task of the first version passed its gates").toEqual([]);
      // T-96: the game must be the friends' game, not a canned title and plan.
      const soul = builtSoul();
      const kept = pitchKept(soul ?? { name: "", pitch: "" }, run.pitches);
      result.soul = { name: soul?.name, shared: kept.shared, ...(kept.canned ? { canned: kept.canned } : {}) };
      if (STRICT) strict(kept.ok, `the game must keep the friends' pitch, got "${soul?.name}": ${soul?.pitch} (a canned title and plan)`);
      await shot(ana, "02-built");
    });

    await step(`run ${RUN_N}: ${players.length === 3 ? "all three play" : `${players.map((p) => p.name).join(" and ")} play`} in the party's live world`, async () => {
      result.stage = "world";
      await tab(ana, "Party");
      await ana.page.getByRole("button", { name: "Join world" }).click();
      for (const p of players) await joinWorld(p);
      await everyone(players, "every hero everywhere", (v) => players.every((p) => v.players[p.name]));
      for (const p of players) await shot(p, "03-in-world", p.game);
      // T-96: playable = every friend moves and scores once (points of any kind), checked through the probe.
      if (STRICT) {
        const play = await Promise.all(players.map((p) => movesAndScores(p, run.kit)));
        result.play = Object.fromEntries(players.map((p, i) => [p.name, play[i]]));
        for (const [i, p] of players.entries()) {
          strict(play[i]!.moved > 8, `${p.name}'s hero did not move when they held a direction (${play[i]!.moved} px)`);
          strict(play[i]!.scored, `${p.name} did not score once in 75 s of play`);
        }
      }
    });

    const ask = async (r: PartyRun["requests"][number]): Promise<{ r: PartyRun["requests"][number]; at: number; base0?: string }> => {
      const p = by[r.who];
      await tab(p, "Buddy chat");
      const before = await chatLog(p).getByTestId("chat-msg").count();
      await say(p, r.text);
      // The buddy asks back before the change goes to the studio: the built-in wording is
      // 'Send "<text>" to the studio?', a live call-out model words its own yes/no question.
      const asked = async () => {
        const texts = await chatLog(p).getByTestId("chat-msg").allInnerTexts();
        return texts.length > before + 1 && /\?\s*$/.test(texts.at(-1)!.trim());
      };
      await expect.poll(asked, { timeout: 60_000 }).toBe(true).catch(async (e: Error) => {
        const lines = (await chatLog(p).getByTestId("chat-msg").allInnerTexts().catch(() => [] as string[])).slice(-6);
        throw new Error(`${p.name}'s buddy never asked back about "${r.text}"; the chat ends: ${JSON.stringify(lines)}\n${e.message.split("\n")[0]}`);
      });
      // T-96: the call-out router's built-in wording means no model worded the ask-back (hidden fallback).
      const askBack = (await chatLog(p).getByTestId("chat-msg").allInnerTexts()).at(-1)!.trim();
      if (builtInAskBack(askBack)) {
        result.fallbacks = ((result.fallbacks as number | undefined) ?? 0) + 1;
        if (STRICT && MODELS === "live") strict(false, `${p.name}'s buddy used the built-in wording, not the call-out model: ${askBack}`);
      }
      const base0 = serverProbe()?.version.base;
      return { r, at: await say(p, "yes"), base0 };
    };
    /** Waits for the asked change's worker, then for its patch in every world. */
    const land = async ({ r, at, base0 }: { r: PartyRun["requests"][number]; at: number; base0?: string }, patchesAtLeast: () => number): Promise<RequestResult> => {
      const out: RequestResult = { who: r.who, text: r.text, kind: r.kind };
      result.requests.push(out);
      // T-96: up to the worker's own 12-min wall plus a minute, so a slow change ends with its real outcome
      // (strict run 3 timed out at 10 min with the worker still going, and the reason was lost).
      await expect.poll(() => !!runFor(r.text), { timeout: LIVE ? 13 * 60_000 : 180_000, intervals: [1000] }).toBe(true);
      const h = runFor(r.text)!;
      Object.assign(out, { status: h.status ?? ((h as { error?: string }).error ? "failed" : "passed"), failedGate: h.failedGate, usd: h.usd, attempts: h.attempts, why: h.why?.slice(0, 300) });
      if (out.status !== "passed") throw new Error(`"${r.text}" did not pass: ${h.failedGate ?? h.status ?? "failed"}: ${h.why ?? (h as { error?: string }).error ?? ""}`);
      // The merge queue says "merged mN: <task> (live in ...)" once the patch is live on the server; the rest
      // of the plan may land live patches meanwhile, so every friend must then catch up to at least that many.
      const merged = new RegExp(`\\] (?:merged m\\d+: ${h.taskId}\\b|${h.taskId}: rejected \\((.*))`);
      // T-96: a change that clashes with a plan task merged meanwhile goes back to its worker ("rework ... redo the
      // change on mN"), which is a whole new worker run: wait for it like the first one (platformer check run 3 gave
      // up at 5 min while the redo was still going).
      const rework = new RegExp(`\\] ${h.taskId}: rework \\(`);
      for (const t0 = Date.now(); !log.some((l) => merged.test(l)); await new Promise((res) => setTimeout(res, 1000))) {
        const limit = LIVE && log.some((l) => rework.test(l)) ? 14 * 60_000 : 5 * 60_000;
        if (Date.now() - t0 > limit) throw new Error(`"${r.text}" passed its gates but never merged in ${limit / 60_000} min`);
        // A redo that fails its gates never reaches the queue: report that run's reason instead of waiting.
        const runs = harnessRuns().filter((x) => x.taskId === h.taskId);
        const redo = runs.length > 1 ? (runs.at(-1) as typeof h) : undefined;
        if (redo && redo.status && redo.status !== "passed") throw new Error(`"${r.text}" was sent back to redo and the redo did not pass: ${redo.failedGate ?? redo.status}: ${redo.why ?? ""}`);
      }
      const refusal = log.map((l) => merged.exec(l)).find((m) => m?.[1]);
      if (refusal) throw new Error(`"${r.text}" passed its gates but the merge queue refused it: ${refusal[1]!.slice(0, 300)}`);
      // T-96: a change that took the restart path puts the world on a new base with no patches: the same base as the server proves it is in.
      // A restart earlier in the run (an earlier request's) also resets the patch count, so the run-start floor
      // only holds while the world is still on its starting base (platformer check run 5: the request after a
      // restart waited for 2 patches on a base that had 1, with every world identical to the server).
      const srvBase = serverProbe()?.version.base;
      const restarted = srvBase !== (base0 ?? startBase) || srvBase !== startBase; // since this ask, or since the run began
      const atMerge = restarted ? (serverProbe()?.version.patches ?? []).length : Math.max(patchesAtLeast(), (serverProbe()?.version.patches ?? []).length);
      const seen = await everyone(players, `"${r.text}" live in every world`, (v) => samePatches(v, atMerge), LIVE ? 5 * 60_000 : 120_000);
      out.liveMs = Math.max(...Object.values(seen)) - at;
      timed(r.text, r.who, at, seen);
      return out;
    };

    result.stage = "requests";
    const base = (serverProbe()?.version.patches ?? []).length;
    const startBase = serverProbe()?.version.base;
    // T-96: each request must change what it asked for, measured in the live world (Ana's hero and screen).
    const tester = players[0]!;
    const checkEffect = (r: PartyRun["requests"][number], out: RequestResult, before?: Measure, after?: Measure) => {
      if (!r.expect || !before || !after) return;
      const e = effectOk(r.expect, before, after);
      out.effect = { expect: r.expect, ok: e.ok, saw: e.saw };
      console.log(`[world-e2e] effect of "${r.text}": ${e.ok ? "ok" : "MISSING"} (${e.saw})`);
      strict(e.ok, `"${r.text}" did not change what it asked for (${e.saw})`);
    };
    const measureNow = () => (STRICT ? measure(tester, run.kit) : Promise.resolve(undefined));
    if (run.together) {
      await step(`run ${RUN_N}: two friends ask at once: ${run.requests.map((r) => `"${r.text}"`).join(" and ")}`, async () => {
        const before = await measureNow();
        const asked = await Promise.all(run.requests.map(ask));
        const outs: RequestResult[] = [];
        for (const [i, a] of asked.entries()) outs.push(await land(a, () => base + i + 1));
        const after = await measureNow();
        for (const [i, r] of run.requests.entries()) checkEffect(r, outs[i]!, before, after);
      });
    } else {
      for (const [i, r] of run.requests.entries()) {
        await step(`run ${RUN_N}: ${r.who} asks "${r.text}" (${r.kind})`, async () => {
          const before = await measureNow();
          const out = await land(await ask(r), () => base + i + 1);
          checkEffect(r, out, before, await measureNow());
        });
      }
    }
    for (const p of players) expect(await stayed(p), `${p.name} never left the world`).toBe(true);
    for (const p of players) await shot(p, "04-after-requests", p.game);
    result.stage = "done";
    result.passed = true;
  } catch (e) {
    result.passed = false;
    result.error = (e as Error).message.split("\n").slice(0, 4).join(" | ").slice(0, 600);
    throw e;
  } finally {
    answering = false;
    await answerer;
    if (goAheads.length) result.goAheads = goAheads;
    result.usd = Number(usd().toFixed(2));
    if (meter) result.meter = { spentUsd: meter.spentUsd, perAgent: Object.fromEntries((meter.perAgent ?? []).map((a) => [a.agent, a.usd])) };
    result.min = Number(((Date.now() - started) / 60_000).toFixed(1));
    const line = JSON.stringify(result);
    console.log(`[party-run] ${line}`);
    for (const [who, lines] of Object.entries(gameLines)) for (const l of lines.slice(-25)) console.log(`[game ${who}] ${l.slice(0, 300)}`);
    writeFileSync(join(OUT, "party-run.json"), JSON.stringify(result, null, 2) + "\n");
    for (const p of all) await p.ctx.close().catch(() => undefined);
    for (const b of own) await b.close().catch(() => undefined);
  }
});
