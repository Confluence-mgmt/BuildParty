/**
 * T-20d with the real engine: game clients reconnect on their own after the
 * world goes away, and only then.
 *   1. world crash (the game server is killed) and the host's crash restart:
 *      both clients are back, as the same members, in the same processes;
 *   2. the ticket a retry gets has expired: the world refuses it, the next
 *      try fetches a fresh one and gets in;
 *   3. a kick (a second connection for the same member replaces the first)
 *      and 4. a deliberate Net.leave() never reconnect;
 *   5. a world that stays down: the tries stop at the limit and the client
 *      shows "The world is down. Rejoin from the party".
 *
 * Rig (as join-retry.test.ts): Godot clients -> /play proxy (authorize = the
 * world ticket) -> the real mp-smoke world with a ticket key, run by the real
 * LocalGameHost through GameManager. Fresh tickets come from a stand-in of
 * POST /parties/<id>/ticket (Bearer member token), as in the party server.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { attachPlayProxy, GameManager, godotLaunch, LocalGameHost, PortPool, type PlayClose } from "../../src/index.ts";
import { Tickets } from "../../../auth/src/ticket.ts";
import { freeRange, until } from "../helpers.ts";
import { TEST_WORLD_SIGNING_KEY, worldTicket } from "../world-ticket.ts";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const godot = process.env.GODOT || execFileSync(join(ROOT, "scripts/ci/install-godot.sh"), { encoding: "utf8" }).trim();
const worlds = mkdtempSync(join(tmpdir(), "bp-reconnect-worlds-"));
const procs: ChildProcess[] = [];
const key = randomBytes(32);
const tickets = new Tickets(key, undefined, TEST_WORLD_SIGNING_KEY);
const PARTY = "pr";
let host: LocalGameHost;
let manager: GameManager;
const closes: PlayClose[] = [];

const http = createHttp((_q, r) => r.writeHead(404).end());
let proxyPort = 0;

/** Stand-in for POST /parties/:id/ticket. `expiredNext` answers that many requests with an already expired ticket. */
const handed: { member: string; expired: boolean; at: number }[] = [];
let expiredNext = 0;
const ticketServer = createHttp((req, res) => {
  const m = /^Bearer tok-(m-[a-z0-9]+)$/.exec(req.headers.authorization ?? "");
  if (req.method !== "POST" || !m) return void res.writeHead(401).end("{}");
  const expired = expiredNext > 0;
  if (expired) expiredNext--;
  // An expired ticket is signed like a real one; only its expiry is in the past.
  const t = expired ? worldTicket(key, PARTY, m[1]!, -30) : tickets.issue(PARTY, m[1]!, 120, "test", "world").ticket;
  handed.push({ member: m[1]!, expired, at: Date.now() });
  res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ ticket: t, memberId: m[1], expiresAt: 0 }));
});
let ticketPort = 0;

const listen = (s: { listen: (port: number, host: string, cb: () => void) => unknown; address: () => unknown }) =>
  new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as { port: number }).port)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  execFileSync(join(ROOT, "deploy/build-worlds.sh"), [worlds, join(ROOT, "games/mp-smoke")], { stdio: "inherit", env: { ...process.env, GODOT: godot } });
  const range = await freeRange(4);
  host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    launch: godotLaunch(godot, worlds),
    dataRoot: join(worlds, ".data"),
    readyTimeoutMs: 60_000,
    restartDelayMs: 1500,
  });
  manager = new GameManager(host, { idleMs: 0 });
  assert.equal(manager.setWorldVerifyKey(tickets.worldVerifyKey()), true);
  attachPlayProxy(http, {
    target: (id) => manager.target(id),
    opened: (id) => manager.playerOpened(id),
    closed: (id) => manager.playerClosed(id),
    authorize: (party, t) => {
      const v = tickets.verify(t, party);
      return v.ok ? v.ticket.memberId : false;
    },
    onClose: (e) => closes.push(e),
  });
  proxyPort = await listen(http);
  ticketPort = await listen(ticketServer);
  await manager.start({ partyId: PARTY, gameSlug: "mp-smoke", version: "main" });
  await until("world running", () => manager.view(PARTY)?.status === "running", 90_000);
});

after(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  await manager?.close();
  http.closeAllConnections();
  http.close();
  ticketServer.close();
});

interface Client {
  proc: ChildProcess;
  out: string;
  log: () => string;
  state: () => HoldState | undefined;
}

interface HoldState {
  joined?: boolean;
  online?: boolean;
  left?: boolean;
  net?: { phase: string; text: string; tries: number; reason: string };
  state?: { members: Record<string, string>; players: number; me: number };
}

/** A friend's game client that joins and stays (--ci-hold), with a fresh-ticket source like a party page. */
function client(member: string, extra: string[] = []): Client {
  const out = mkdtempSync(join(tmpdir(), `bp-reconnect-${member}-`));
  // The link's own ticket, as the party page put it in the URL.
  const url = `ws://127.0.0.1:${proxyPort}/play/${PARTY}?ticket=${encodeURIComponent(worldTicket(key, PARTY, member, 120))}`;
  let log = "";
  const proc = spawn(
    godot,
    [
      "--headless", "--path", join(worlds, "mp-smoke/project"), "--",
      `--url=${url}`, `--ticket-from=http://127.0.0.1:${ticketPort}/parties/${PARTY}/ticket`, `--ticket-token=tok-${member}`,
      `--ci-out=${out}`, "--ci-hold", ...extra,
    ],
    { env: { ...process.env, XDG_DATA_HOME: join(out, "user") }, stdio: ["ignore", "pipe", "pipe"] },
  );
  proc.stdout!.on("data", (d) => (log += String(d)));
  proc.stderr!.on("data", (d) => (log += String(d)));
  procs.push(proc);
  const file = join(out, "state.json");
  const state = () => {
    try {
      return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as HoldState) : undefined;
    } catch {
      return undefined; // mid-write
    }
  };
  return { proc, out, log: () => log, state };
}

const worldLog = () => manager.logs(PARTY, 400).map((l) => l.line).join("\n");
const explain = (cs: Client[]) => (e: unknown) => {
  throw new Error(`${(e as Error).message}\n${cs.map((c) => `--- client ${c.out}\n${c.log().split("\n").slice(-30).join("\n")}\nstate: ${JSON.stringify(c.state())}`).join("\n")}\n--- world\n${worldLog().split("\n").slice(-30).join("\n")}`);
};
/** True when this client is in the world and sees `members` among the players. */
const inWorld = (c: Client, members: string[]) => {
  const s = c.state();
  return !!s?.online && s.net?.phase === "connected" && members.every((m) => Object.values(s.state?.members ?? {}).includes(m));
};
const count = (text: string, re: RegExp) => (text.match(new RegExp(re.source, "g")) ?? []).length;

async function killWorld(): Promise<void> {
  const pid = host.pid(PARTY);
  assert.ok(pid, "the world has a process");
  process.kill(pid!, "SIGKILL");
  await until("the host restarted the world", () => host.pid(PARTY) !== pid && manager.view(PARTY)?.status === "running", 60_000);
}

test("world crash and restart: both friends are back on their own, as the same members", { timeout: 180_000 }, async () => {
  const ana = client("m-ana");
  const ben = client("m-ben");
  const both = ["m-ana", "m-ben"];
  await until("both in the world", () => inWorld(ana, both) && inWorld(ben, both), 60_000).catch(explain([ana, ben]));
  const pids = [ana.proc.pid, ben.proc.pid];
  const t0 = Date.now();
  await killWorld();
  await until("both back in the restarted world", () => inWorld(ana, both) && inWorld(ben, both), 60_000).catch(explain([ana, ben]));
  console.log(`TIMING crash to both friends back: ${Date.now() - t0} ms`);
  for (const c of [ana, ben]) {
    assert.equal(c.proc.exitCode, null, "the same game process: nobody rejoined by hand");
    assert.match(c.log(), /Net: lost the world \(.+\); reconnecting/);
    assert.match(c.log(), /Net: back in the world after \d+ tr(y|ies)/);
  }
  assert.deepEqual([ana.proc.pid, ben.proc.pid], pids);
  // The new world knows them by their tickets' member ids (T-24d), not as new peers.
  assert.equal(manager.view(PARTY)?.players, 2);
  assert.doesNotMatch(worldLog(), /member m-(ana|ben) joined again/, "the restarted world had no older connection to drop");
  for (const c of [ana, ben]) c.proc.kill("SIGKILL");
  await until("both gone", () => manager.view(PARTY)?.players === 0, 20_000);
});

test("a client whose frames stop for 12 s (a background tab) keeps its healthy world", { timeout: 180_000 }, async () => {
  const gus = client("m-gus");
  await until("Gus in the world", () => inWorld(gus, ["m-gus"]), 60_000).catch(explain([gus]));
  const me = gus.state()!.state!.me;
  // A paused process sends no pings; the world answered every one it got.
  gus.proc.kill("SIGSTOP");
  await sleep(12_000);
  gus.proc.kill("SIGCONT");
  await sleep(6000);
  assert.doesNotMatch(gus.log(), /lost the world|reconnect try/, "no heartbeat false positive");
  assert.ok(inWorld(gus, ["m-gus"]));
  assert.equal(gus.state()!.state!.me, me, "the same connection (same peer id)");
  gus.proc.kill("SIGKILL");
  await until("Gus gone", () => manager.view(PARTY)?.players === 0, 20_000);
});

test("an expired ticket during the retry: refused, then a fresh ticket gets back in", { timeout: 180_000 }, async () => {
  const cy = client("m-cy");
  await until("Cy in the world", () => inWorld(cy, ["m-cy"]), 60_000).catch(explain([cy]));
  handed.length = 0;
  closes.length = 0;
  expiredNext = 1;
  await killWorld();
  await until("Cy back after an expired ticket", () => inWorld(cy, ["m-cy"]) && handed.length >= 2, 60_000).catch(explain([cy]));
  assert.equal(handed[0]!.expired, true, "the first retry got an expired ticket");
  assert.ok(handed.slice(1).some((h) => !h.expired), "a later try fetched a fresh one");
  // The party server's /play proxy checks the ticket first (as in production) and turns the expired one away.
  assert.ok(closes.some((c) => c.reason === "bad ticket"), `the expired ticket was refused: ${JSON.stringify(closes)}`);
  assert.match(cy.log(), /Net: reconnect try 1 failed/);
  assert.equal(cy.proc.exitCode, null);
  assert.ok(cy.state()!.net!.tries >= 2, JSON.stringify(cy.state()));
  cy.proc.kill("SIGKILL");
  await until("Cy gone", () => manager.view(PARTY)?.players === 0, 20_000);
});

test("a kick (the same member joins again elsewhere) does not reconnect the old connection", { timeout: 180_000 }, async () => {
  const first = client("m-dee");
  await until("Dee's first window in", () => inWorld(first, ["m-dee"]), 60_000).catch(explain([first]));
  const second = client("m-dee");
  await until("Dee's second window in", () => inWorld(second, ["m-dee"]), 60_000).catch(explain([first, second]));
  await until("the first window was told it was replaced", () => /Net: the world closed this connection: replaced by a new connection/.test(first.log()), 15_000).catch(explain([first, second]));
  // Long enough for several reconnect tries if it wrongly made any.
  await sleep(6000);
  assert.doesNotMatch(first.log(), /reconnecting/, "a kicked window never reconnects (it would kick the other one back)");
  assert.equal(first.state()?.online, false);
  assert.equal(first.state()?.net?.phase, "left");
  assert.equal(first.state()?.net?.text, "You are playing in another window", "the old window says why, with Play here");
  assert.ok(inWorld(second, ["m-dee"]), "the second window keeps playing");
  assert.equal(manager.view(PARTY)?.players, 1);
  assert.equal(count(worldLog(), /member m-dee joined again/), 1, "exactly one replacement, no ping-pong");
  for (const c of [first, second]) c.proc.kill("SIGKILL");
  await until("Dee gone", () => manager.view(PARTY)?.players === 0, 20_000);
});

test("a deliberate leave does not reconnect", { timeout: 180_000 }, async () => {
  const eve = client("m-eve", ["--ci-leave-after=1"]);
  await until("Eve joined, then left", () => eve.state()?.left === true, 60_000).catch(explain([eve]));
  await sleep(6000);
  assert.doesNotMatch(eve.log(), /reconnecting|lost the world/);
  assert.equal(eve.state()?.online, false);
  assert.equal(eve.state()?.net?.phase, "none");
  assert.equal(manager.view(PARTY)?.players, 0);
  eve.proc.kill("SIGKILL");
});

test("a world that stays down: the tries stop at the limit and the rejoin message shows", { timeout: 180_000 }, async () => {
  const fay = client("m-fay", ["--reconnect-limit=8"]);
  await until("Fay in the world", () => inWorld(fay, ["m-fay"]), 60_000).catch(explain([fay]));
  const t0 = Date.now();
  await manager.stop(PARTY, "test: the world stays down");
  await until("Fay gave up", () => fay.state()?.net?.phase === "down", 30_000).catch(explain([fay]));
  const took = Date.now() - t0;
  console.log(`TIMING world down to give-up: ${took} ms`);
  assert.ok(took >= 7000 && took < 20_000, `gave up after ${took} ms (limit 8 s)`);
  const s = fay.state()!;
  assert.equal(s.net!.text, "The world is down. Rejoin from the party");
  assert.equal(s.net!.reason, "world down");
  assert.match(fay.log(), /Net: the world is down; stopped after \d+ tr(y|ies)/);
  // Exponential backoff: a handful of tries in 8 s, not one every frame.
  assert.ok(s.net!.tries >= 2 && s.net!.tries <= 8, `tries ${s.net!.tries}`);
  const tries = s.net!.tries;
  const lines = count(fay.log(), /Net: reconnect try \d+/);
  await sleep(5000);
  assert.equal(fay.state()!.net!.tries, tries, "no more tries after giving up");
  assert.equal(count(fay.log(), /Net: reconnect try \d+/), lines);
  assert.equal(fay.proc.exitCode, null, "the game stays open on the message");
  fay.proc.kill("SIGKILL");
});
