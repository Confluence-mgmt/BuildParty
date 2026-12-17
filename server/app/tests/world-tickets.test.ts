/**
 * T-24e: world-seat tickets are short-lived (two minutes), on the real party
 * server and /play proxy (fake game server):
 *   - the ticket route and the party's `game` message mint two-minute world tickets
 *     (play-link "build" tickets keep their long life);
 *   - an expired ticket is refused, so a copy replayed after two minutes cannot
 *     take the real player's connection;
 *   - every join mints fresh: two joins two seconds apart get different tickets;
 *   - a seat already in is not closed when its ticket expires (the revoke recheck
 *     looks past expiry), only when its token is revoked.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PartyGame } from "@buildparty/protocol";
import { GameManager, LocalGameHost, PortPool } from "../../gamehost/src/index.ts";
import { freeRange, Player } from "../../gamehost/tests/helpers.ts";
import { ticketKey, Tickets, WORLD_TICKET_TTL_SECONDS, worldSigningKey } from "../../auth/src/index.ts";
import { partyAgents } from "../src/agents.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("../../gamehost/tests/fixtures/fake-game-server.mjs", import.meta.url));

let app: PartyServer;
let base = "";
let ws = "";
let port = 0;
let games: GameManager;
const savedTrusted = process.env.TRUSTED_PROXY;

before(async () => {
  process.env.TRUSTED_PROXY = "loopback";
  const root = mkdtempSync(join(tmpdir(), "bp-world-tickets-"));
  const worlds = join(root, "worlds");
  mkdirSync(join(worlds, "mp-smoke", "web"), { recursive: true });
  writeFileSync(join(worlds, "mp-smoke", "web", "index.html"), "<!doctype html><title>mp-smoke</title>");
  const range = await freeRange(4);
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    dataRoot: join(worlds, ".data"),
    launch: (i) => ({ cmd: process.execPath, args: [FAKE, "--", "--server", `--port=${i.port}`, `--token=${i.token}`], env: {} }),
  });
  games = new GameManager(host, { idleMs: 0 });
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake", adminIds: [] });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    games,
    worldsDir: worlds,
    defaultWorld: "mp-smoke",
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: () => undefined }),
    chatRate: { perSecond: 100, burst: 100 },
  });
  port = await app.listen();
});

after(async () => {
  await app?.close();
  if (savedTrusted === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = savedTrusted;
});

let ipSeq = 10;
async function party(hostName: string) {
  const r = await postJson(base, "/parties", { hostName }, { "x-forwarded-for": `198.51.100.${ipSeq++}` });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json as { partyId: string; hostToken: string; inviteToken: string; hostMemberId: string };
}

function upgrade(path: string, headers: Record<string, string> = {}): Promise<{ status: number; sock: Socket }> {
  return new Promise((resolve) => {
    const sock = connect({ port, host: "127.0.0.1" }, () => {
      const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("");
      sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${extra}\r\n`);
    });
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString("latin1");
      const m = /^HTTP\/1\.1 (\d+)/.exec(buf);
      if (m) resolve({ status: Number(m[1]), sock });
    });
    sock.on("error", () => resolve({ status: -1, sock }));
    sock.on("close", () => resolve({ status: -1, sock }));
  });
}

async function runningWorld(name: string) {
  const p = await party(name);
  const host = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  const seen: PartyGame[] = [];
  host.room.onMessage("game", (m: { game: PartyGame | null }) => m.game && seen.push(m.game));
  host.send({ type: "join-world" });
  const game = await until(() => seen.find((x) => x.status === "running"), "the world runs", 15_000);
  return { p, host, game };
}

const mint = async (partyId: string, token: string, use = "") =>
  (await postJson(base, `/parties/${partyId}/ticket${use ? `?use=${use}` : ""}`, {}, { authorization: `Bearer ${token}` })).json as { ticket: string; expiresAt: number };

const lifeOf = (expiresAt: number) => expiresAt - Math.floor(Date.now() / 1000);

test("world tickets from the route and the game message last two minutes; play-link tickets keep their long life", async () => {
  const { p, host, game } = await runningWorld("Ada");
  const world = await mint(p.partyId, host.welcome!.memberToken);
  assert.ok(lifeOf(world.expiresAt) <= WORLD_TICKET_TTL_SECONDS && lifeOf(world.expiresAt) >= WORLD_TICKET_TTL_SECONDS - 2, `world ticket life ${lifeOf(world.expiresAt)} s`);
  const build = await mint(p.partyId, host.welcome!.memberToken, "build");
  assert.ok(lifeOf(build.expiresAt) > 11 * 3600, "a play-link ticket still lasts a play session");
  const inMessage = decodeURIComponent(/ticket=([^&]+)/.exec(game.url)![1]!);
  const t = app.store.tickets.verify(inMessage, p.partyId);
  assert.ok(t.ok && lifeOf(t.ticket.expiresAt) <= WORLD_TICKET_TTL_SECONDS, "the game message's ticket is a two-minute one too");
  await host.room.leave();
});

test("every join mints fresh: two fetches a couple of seconds apart are different tickets", async () => {
  const p = await party("Bo");
  const host = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  const a = await mint(p.partyId, host.welcome!.memberToken);
  await new Promise((r) => setTimeout(r, 1100));
  const b = await mint(p.partyId, host.welcome!.memberToken);
  assert.notEqual(a.ticket, b.ticket);
  assert.ok(b.expiresAt > a.expiresAt);
  await host.room.leave();
});

test("an expired ticket is refused: a copy replayed after two minutes cannot take the real player's seat", async () => {
  const { p, host, game } = await runningWorld("Cy");
  const memberToken = host.welcome!.memberToken;
  const fresh = await mint(p.partyId, memberToken);
  const parsed = app.store.tickets.verify(fresh.ticket, p.partyId);
  assert.ok(parsed.ok);
  // The same member's real ticket, as it was minted 2 min 1 s ago (signed with the real key and bound to the live token).
  const stolen = new Tickets(ticketKey(app.store.sqlite), () => Date.now() - (WORLD_TICKET_TTL_SECONDS + 1) * 1000, worldSigningKey(app.store.sqlite)).issue(
    p.partyId,
    parsed.ticket.memberId,
    WORLD_TICKET_TTL_SECONDS,
    parsed.ticket.source,
    "world",
  ).ticket;
  assert.deepEqual(app.store.tickets.verify(stolen, p.partyId), { ok: false, reason: "expired" });

  // The real player is in, with a fresh ticket.
  const player = await Player.join(port, `/play/${p.partyId}?ticket=${encodeURIComponent(fresh.ticket)}`, game.token);
  await until(() => games.view(p.partyId)?.players === 1, "the player counted", 5000);
  const replay = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(stolen)}`, { "x-forwarded-for": "203.0.113.40" });
  replay.sock.destroy();
  assert.equal(replay.status, 401, "the replayed ticket gets no slot");
  assert.equal(player.closed, false, "the real player is still connected");
  assert.equal(games.view(p.partyId)?.players, 1);
  assert.equal(await player.bump(), 1, "and still plays");
  player.close();
  await host.room.leave();
});

test("a seat already in stays when its ticket expires; revoking its token still closes it", async () => {
  const { p, host } = await runningWorld("Dee");
  const friend = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Eli" })).ready();
  const other = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Fay" })).ready();
  // Eli's ticket expires two seconds after Eli is in.
  const short = app.store.issueTicket(p.partyId, friend.welcome!.memberId, friend.welcome!.memberToken, 2).ticket;
  const inWorld = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(short)}`);
  assert.equal(inWorld.status, 101);
  let closed = false;
  inWorld.sock.once("close", () => (closed = true));
  await new Promise((r) => setTimeout(r, 3100));
  assert.equal(app.store.tickets.verify(short, p.partyId).ok, false, "the ticket has expired");
  // Fay's device is signed out: the proxy rechecks the party's connections.
  const fay = app.store.memberDevices(p.partyId, other.welcome!.memberId)[0]!;
  assert.equal(app.store.revokeMemberDevice(p.partyId, other.welcome!.memberId, fay.id), true);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(closed, false, "Eli's seat is not closed for an expired ticket");
  // Eli's own token revoked: now it closes.
  const eli = app.store.memberDevices(p.partyId, friend.welcome!.memberId)[0]!;
  assert.equal(app.store.revokeMemberDevice(p.partyId, friend.welcome!.memberId, eli.id), true);
  await until(() => closed, "Eli's world connection closed on revoke", 5000);
  await host.room.leave();
});
