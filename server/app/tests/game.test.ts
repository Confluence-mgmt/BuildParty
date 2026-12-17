/**
 * T-22 in the party server: join-world starts the party's world, every member
 * gets the `game` message, the /play/:partyId proxy reaches it, routes, a
 * crashed world becomes a notice. Uses the fake game server from
 * server/gamehost/tests (same flags as Godot).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GameMsg, type PartyGame } from "@buildparty/protocol";
import { GameManager, LocalGameHost, PortPool } from "../../gamehost/src/index.ts";
import { freeRange, Player } from "../../gamehost/tests/helpers.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("../../gamehost/tests/fixtures/fake-game-server.mjs", import.meta.url));
let app: PartyServer;
let base = "";
let ws = "";
let port = 0;
const crashing = new Set<string>();

before(async () => {
  const worlds = mkdtempSync(join(tmpdir(), "bp-worlds-"));
  mkdirSync(join(worlds, "mp-smoke", "web"), { recursive: true });
  writeFileSync(join(worlds, "mp-smoke", "web", "index.html"), "<!doctype html><title>mp-smoke</title>");
  const range = await freeRange(4);
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    dataRoot: join(worlds, ".data"),
    restartDelayMs: 20,
    maxRestarts: 1,
    launch: (i) =>
      ["mp-smoke", "other"].includes(i.gameSlug)
        ? { cmd: process.execPath, args: [FAKE, "--", "--server", `--port=${i.port}`, `--token=${i.token}`], env: crashing.has(i.partyId) ? { FAKE_EXIT_AFTER_MS: "100" } : {} }
        : undefined,
  });
  const games = new GameManager(host, { idleMs: 0 });
  const config = await testConfig();
  app = createPartyServer(config, { games, worldsDir: worlds, defaultWorld: "mp-smoke" });
  port = await app.listen();
  base = `http://127.0.0.1:${port}`;
  ws = `ws://127.0.0.1:${port}`;
});

after(async () => {
  await app?.close();
});

function games(f: Friend): PartyGame[] {
  const list: PartyGame[] = [];
  f.room.onMessage("game", (m: unknown) => {
    const parsed = GameMsg.safeParse(m);
    assert.ok(parsed.success, `game message fits the protocol: ${JSON.stringify(m)}`);
    if (parsed.data.game) list.push(parsed.data.game);
  });
  return list;
}

async function party() {
  const created = await postJson(base, "/parties", { hostName: "Ana" });
  assert.equal(created.status, 201);
  return created.json as { partyId: string; hostToken: string; inviteToken: string };
}

test("join-world starts the party's world; every member gets running + url + token, and the proxy reaches it", async () => {
  const p = await party();
  const host = await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken });
  const hostGames = games(host);
  await host.ready();
  const guest = await Friend.join(ws, p.partyId, { name: "Bo", inviteToken: p.inviteToken });
  const guestGames = games(guest);
  await guest.ready();

  guest.send({ type: "join-world" });
  const running = await until(() => guestGames.find((g) => g.status === "running"), "running world for the guest");
  await until(() => hostGames.find((g) => g.status === "running"), "running world for the host");
  // T-32a: each member's URL carries their own signed ticket for the /play proxy.
  assert.match(running.url, new RegExp(`^/play/${p.partyId}\\?ticket=bpt1\\.`));
  assert.equal(running.gameSlug, "mp-smoke");

  const player = await Player.join(port, running.url, running.token);
  assert.equal(await player.bump(), 1);
  await until(() => hostGames.find((g) => g.players === 1), "player count broadcast");

  // A member who joins later gets the world on join.
  const late = await Friend.join(ws, p.partyId, { name: "Cy", inviteToken: p.inviteToken });
  const lateGames = games(late);
  await late.ready();
  await until(() => lateGames.find((g) => g.status === "running" && g.token === running.token), "world on join");

  // join-world again keeps the same world.
  guest.send({ type: "join-world" });
  await until(() => guestGames.filter((g) => g.status === "running").length >= 2, "second answer");
  assert.equal(guestGames.at(-1)!.token, running.token);

  // Only the host may switch the party to another world.
  guest.send({ type: "join-world", gameSlug: "other" });
  await guest.lastNotice("not-allowed");
  host.send({ type: "join-world", gameSlug: "nope" });
  await host.lastNotice("world-failed");
  player.close();
  for (const f of [host, guest, late]) await f.room.leave();
});

test("routes: public status has no token; the host starts, reads logs and stops", async () => {
  const p = await party();
  const auth = { authorization: `Bearer ${p.hostToken}` };
  let r = await fetch(`${base}/parties/${p.partyId}/game`);
  assert.deepEqual(await r.json(), { partyId: p.partyId, enabled: true, status: "stopped", players: 0 });
  assert.equal((await postJson(base, `/parties/${p.partyId}/game`, {})).status, 403);
  assert.equal((await postJson(base, `/parties/${p.partyId}/game`, { gameSlug: "../x" }, auth)).status, 400);
  const started = await postJson(base, `/parties/${p.partyId}/game`, {}, auth);
  assert.equal(started.status, 201);
  assert.equal(started.json.url, `/play/${p.partyId}`);
  assert.ok(started.json.token);
  let status: Record<string, unknown> = {};
  for (let i = 0; i < 100 && status.status !== "running"; i++) {
    status = (await (await fetch(`${base}/parties/${p.partyId}/game`)).json()) as Record<string, unknown>;
    if (status.status !== "running") await new Promise((res) => setTimeout(res, 50));
  }
  assert.equal(status.status, "running");
  assert.equal("token" in status, false, "the public status never shows the token");
  assert.equal((await fetch(`${base}/parties/${p.partyId}/game/logs`)).status, 403);
  const logs = (await (await fetch(`${base}/parties/${p.partyId}/game/logs`, { headers: auth })).json()) as { lines: { line: string }[] };
  assert.ok(logs.lines.some((l) => l.line.startsWith("start mp-smoke")));
  assert.equal((await fetch(`${base}/parties/${p.partyId}/game`, { method: "DELETE", headers: auth })).status, 204);
  r = await fetch(`${base}/parties/${p.partyId}/game`);
  assert.equal(((await r.json()) as { status: string }).status, "stopped");
  assert.equal((await fetch(`${base}/parties/nope/game`)).status, 404);
});

test("/worlds/<slug>/ serves the world's Web export", async () => {
  const r = await fetch(`${base}/worlds/mp-smoke/index.html`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /mp-smoke/);
  assert.equal((await fetch(`${base}/worlds/missing/index.html`)).status, 404);
});

test("a world that keeps crashing ends crashed, with a notice to the party", async () => {
  const p = await party();
  crashing.add(p.partyId);
  const host = await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken });
  const seen = games(host);
  await host.ready();
  host.send({ type: "join-world" });
  const n = await host.lastNotice("world-crashed", 8000);
  assert.equal(n.level, "error");
  await until(() => seen.find((g) => g.status === "crashed"), "crashed status");
  assert.equal(seen.find((g) => g.status === "crashed")!.restarts, 1);
  await host.room.leave();
});
