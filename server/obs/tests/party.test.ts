/**
 * T-39 acceptance: metrics appear after a scripted party run through the real
 * party server (server/app, no models, $0). Three friends join a party (one
 * leaves), the world starts on the fake game server (server/gamehost's test
 * fixture), harness tasks land on the Board with failed gates, the budget
 * meter records spend, two hot reloads report in. Then /metrics (scrape
 * token) and /api/admin/health show it all, and every access log line has
 * its request id and party id and no token.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { budgets } from "../../budget/src/index.ts";
import { GameManager, LocalGameHost, PortPool } from "../../gamehost/src/index.ts";
import { freeRange } from "../../gamehost/tests/helpers.ts";
import { createPartyServer, type PartyServer } from "../../app/src/server.ts";
import { Friend, postJson, testConfig, until } from "../../app/tests/helpers.ts";

const FAKE = fileURLToPath(new URL("../../gamehost/tests/fixtures/fake-game-server.mjs", import.meta.url));
const METRICS_TOKEN = "scrape-".repeat(4);
let app: PartyServer;
let base = "";
let ws = "";
const logs: string[] = [];
const write = process.stdout.write.bind(process.stdout);
type LiveFn = (partyId: string, e: { kind: string; reload?: Record<string, unknown> }) => void;
const liveListeners: LiveFn[] = [];

before(async () => {
  process.env.METRICS_TOKEN = METRICS_TOKEN;
  // JSON log lines go to stdout; keep them here, pass the rest on.
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    if (text.startsWith('{"time"')) {
      logs.push(...text.trim().split("\n"));
      return true;
    }
    return write(chunk as string, ...(rest as []));
  }) as typeof process.stdout.write;
  const worlds = mkdtempSync(join(tmpdir(), "bp-obs-worlds-"));
  mkdirSync(join(worlds, "mp-smoke", "web"), { recursive: true });
  writeFileSync(join(worlds, "mp-smoke", "web", "index.html"), "<!doctype html><title>mp-smoke</title>");
  const range = await freeRange(4);
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    dataRoot: join(worlds, ".data"),
    restartDelayMs: 20,
    maxRestarts: 1,
    launch: (i) => ({ cmd: process.execPath, args: [FAKE, "--", "--server", `--port=${i.port}`, `--token=${i.token}`], env: {} }),
  });
  const games = new GameManager(host, { idleMs: 0 });
  const root = mkdtempSync(join(tmpdir(), "bp-obs-party-"));
  const config = await testConfig({ databasePath: join(root, "data", "party.sqlite"), gamesDir: join(root, "data", "games"), playDir: join(root, "data", "play") });
  mkdirSync(join(root, "data", "games", "glow-cave"), { recursive: true });
  writeFileSync(join(root, "data", "games", "glow-cave", "main.gd"), "extends Node\n".repeat(100));
  // Hot reload stand-in: the calls the server makes on LiveWorlds.
  const live = {
    attach: () => undefined,
    onEvent: (fn: LiveFn) => (liveListeners.push(fn), () => undefined),
    patchRouter: () => (_req: unknown, _res: unknown, next: () => void) => next(),
    webRouter: () => (_req: unknown, _res: unknown, next: () => void) => next(), // T-26: per-party web builds
    webPath: () => undefined,
  };
  app = createPartyServer(config, { games, worldsDir: worlds, defaultWorld: "mp-smoke", live: live as never, rate: { perSecond: 100, burst: 100 } });
  const port = await app.listen();
  base = `http://127.0.0.1:${port}`;
  ws = `ws://127.0.0.1:${port}`;
});

after(async () => {
  await app?.close();
  process.stdout.write = write;
  delete process.env.METRICS_TOKEN;
  budgets.reset();
});

const scrape = async () => {
  const r = await fetch(`${base}/metrics`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } });
  assert.equal(r.status, 200);
  return r.text();
};
const value = (text: string, series: string): number => {
  const line = text.split("\n").find((l) => l.startsWith(series + " "));
  assert.ok(line, `no series ${series}\n${text.split("\n").filter((l) => l.startsWith(series.split("{")[0])).join("\n")}`);
  return Number(line.slice(series.length + 1));
};

test("after a scripted party run, /metrics shows parties, players, game servers, tasks, gate failures, spend, reloads and HTTP", { timeout: 60_000 }, async () => {
  assert.equal((await fetch(`${base}/metrics`)).status, 401, "signed out: no metrics");
  const before = await scrape();
  assert.equal(value(before, "bp_parties_active"), 0);

  // --- the party: Ana hosts, Bo and Cy join, Cy leaves again
  const p = (await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 })).json;
  const ana = await (await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken })).ready();
  const bo = await (await Friend.join(ws, p.partyId, { name: "Bo", inviteToken: p.inviteToken })).ready();
  const cy = await (await Friend.join(ws, p.partyId, { name: "Cy", inviteToken: p.inviteToken })).ready();
  await cy.room.leave(true);
  await until(() => ana.board!.members.filter((m) => m.connected).length === 2, "Cy gone");
  // A second, quiet party nobody is in.
  await postJson(base, "/parties", { hostName: "Dee" });

  // --- the world starts on the fake game server
  bo.send({ type: "join-world" });
  await until(() => ana.game?.status === "running", "world running");

  // --- harness work on the Board: one task failed its build, one failed review after rework, one waiting
  const room = (await app.ensureRoom(p.partyId))!;
  const ok = (r: { ok: boolean; error?: unknown }) => assert.ok(r.ok, JSON.stringify(r));
  ok(room.party.apply("addTask", { task: { id: "t1", laneId: "l1", title: "Dash", acceptance: ["dash works"], agent: "worker" }, lane: { id: "l1", name: "Moves" } }));
  ok(room.party.apply("addTask", { task: { id: "t2", laneId: "l1", title: "Coins", acceptance: ["coins count"], agent: "worker" } }));
  ok(room.party.apply("addTask", { task: { id: "t3", laneId: "l1", title: "Win screen", acceptance: ["win shows"], agent: "worker" } }));
  ok(room.party.apply("setTaskStatus", { taskId: "t1", status: "failed", gate: { build: "fail" } }));
  ok(room.party.apply("setTaskStatus", { taskId: "t2", status: "failed", gate: { build: "pass", playtest: "fail" } }));
  ok(room.party.apply("setTaskStatus", { taskId: "t2", status: "doing" }));
  ok(room.party.apply("setTaskStatus", { taskId: "t2", status: "review", gate: { build: "pass", playtest: "pass", reviewer: "fail" } }));
  // The same failed gate sent again with the next move is not a second failure.
  ok(room.party.apply("setTaskStatus", { taskId: "t2", status: "failed", gate: { build: "pass", playtest: "pass", reviewer: "fail" } }));

  // --- spend: the budget meter's rows (an hour-old one counts in the total only)
  budgets.party(p.partyId).record({ usd: 0.75, agent: "studio", taskId: "t1" });
  budgets.party(p.partyId).record({ usd: 0.05, agent: "buddy", memberId: bo.welcome!.memberId });
  app.store.sqlite.prepare("INSERT INTO budget_costs (party_id, at, usd, agent) VALUES (?, ?, ?, ?)").run(p.partyId, Date.now() - 2 * 3_600_000, 1, "director");

  // --- hot reloads: a live patch in 1.8 s, a restart in 12 s, a failed one
  const reload = (r: Record<string, unknown>) => liveListeners.forEach((fn) => fn(p.partyId, { kind: "reload", reload: r }));
  reload({ event: "world.reloading", path: "live", what: "speed" });
  reload({ event: "world.reloaded", path: "live", what: "speed", version: "v1", ms: 1800 });
  reload({ event: "world.reloaded", path: "restart", what: "project.godot", version: "v2", ms: 12_000 });
  reload({ event: "world.reload_failed", path: "live", what: "bad", reason: "parse error", rollbackVersion: "v2" });

  // --- some HTTP: a party read, a host-only call without a token, the game status
  await fetch(`${base}/parties/${p.partyId}`);
  await fetch(`${base}/parties/${p.partyId}/game/logs`);
  await fetch(`${base}/parties/${p.partyId}/game?token=${p.hostToken}`);

  const text = await scrape();
  assert.equal(value(text, "bp_parties_stored"), 2);
  assert.equal(value(text, "bp_parties_loaded"), 2);
  assert.equal(value(text, "bp_parties_active"), 1);
  assert.equal(value(text, "bp_players_connected"), 2);
  assert.equal(value(text, "bp_party_members"), 4);
  assert.equal(value(text, 'bp_game_servers{status="running",host="local"}'), 1);
  assert.equal(value(text, 'bp_game_servers{status="crashed",host="local"}'), 0);
  assert.equal(value(text, 'bp_harness_tasks{status="todo"}'), 1);
  assert.equal(value(text, 'bp_harness_tasks{status="failed"}'), 2);
  assert.equal(value(text, 'bp_harness_tasks{status="done"}'), 0);
  assert.equal(value(text, 'bp_gate_failures_total{gate="build"}'), 1);
  assert.equal(value(text, 'bp_gate_failures_total{gate="playtest"}'), 1);
  assert.equal(value(text, 'bp_gate_failures_total{gate="reviewer"}'), 1);
  assert.equal(value(text, 'bp_model_spend_usd_last_hour{agent="studio"}'), 0.75);
  assert.equal(value(text, 'bp_model_spend_usd_last_hour{agent="buddy"}'), 0.05);
  assert.equal(value(text, 'bp_model_spend_usd_total{agent="director"}'), 1);
  assert.equal(value(text, 'bp_reload_duration_seconds_count{path="live"}'), 1);
  assert.equal(value(text, 'bp_reload_duration_seconds_bucket{path="live",le="2"}'), 1);
  assert.equal(value(text, 'bp_reload_duration_seconds_bucket{path="restart",le="10"}'), 0);
  assert.equal(value(text, 'bp_reload_duration_seconds_bucket{path="restart",le="20"}'), 1);
  assert.equal(value(text, 'bp_reloads_total{path="live",result="failed"}'), 1);
  assert.equal(value(text, 'bp_http_requests_total{method="POST",route="/parties",status="201"}'), 2);
  assert.equal(value(text, 'bp_http_requests_total{method="GET",route="/parties/:id/game/logs",status="403"}'), 1);
  assert.ok(value(text, 'bp_http_request_duration_seconds_count{method="GET",route="/parties/:id"}') >= 1);
  assert.equal(value(text, 'bp_build_info{version="dev",node="' + process.version + '",errors_to="logs"}'), 1);

  // A second scrape does not count the same gate failures again.
  assert.equal(value(await scrape(), 'bp_gate_failures_total{gate="build"}'), 1);

  // --- the health page's data
  const h = (await (await fetch(`${base}/api/admin/health`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } })).json()) as Record<string, any>;
  assert.deepEqual(h.metrics.parties, { stored: 2, loaded: 2, active: 1 });
  assert.equal(h.metrics.players, 2);
  assert.equal(h.metrics.gameServers.running, 1);
  assert.deepEqual(h.metrics.gateFailures, { build: 1, playtest: 1, reviewer: 1 });
  assert.equal(h.metrics.spend.lastHourUsd, 0.8);
  assert.equal(h.metrics.spend.totalUsd, 1.8);
  assert.deepEqual(h.metrics.reloads, { ok: 2, failed: 1, p50Seconds: 2, p95Seconds: 20 });
  const games = h.disk.folders.find((f: { name: string }) => f.name === "game repos");
  assert.ok(games.bytes >= 1300 && games.files >= 1, JSON.stringify(games));
  assert.ok(h.disk.folders.find((f: { name: string }) => f.name === "database").bytes > 0);

  // --- logs: one access line per request, each with its request id and the party id, no tokens
  await new Promise((r) => setTimeout(r, 50));
  const lines = logs.map((l) => JSON.parse(l) as Record<string, unknown>);
  const access = lines.filter((l) => l.msg === "http");
  assert.ok(access.length >= 6, `access lines: ${access.length}`);
  for (const l of lines) {
    assert.ok("reqId" in l && "partyId" in l, `reqId and partyId on ${JSON.stringify(l)}`);
    if (l.msg === "http") assert.match(String(l.reqId), /^r_/);
  }
  const forParty = access.filter((l) => String(l.path).includes(p.partyId));
  assert.ok(forParty.length >= 3);
  for (const l of forParty) assert.equal(l.partyId, p.partyId);
  const all = logs.join("\n");
  for (const secret of [p.hostToken, p.inviteToken, METRICS_TOKEN]) assert.ok(!all.includes(secret), "no token in any log line");

  await ana.room.leave(true);
  await bo.room.leave(true);
});
