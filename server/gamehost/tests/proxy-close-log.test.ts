/**
 * T-24e: the /play proxy reports every connection that ends, with a reason
 * code: bad ticket, slot full, not running, auth timeout (the join never
 * finished), refused by world, peer closed, world closed, flood, revoked. The
 * default report is one log line, so the next world-e2e flake shows why a
 * friend dropped.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { test } from "node:test";
import { attachPlayProxy, AUTH_TIMEOUT_GUESS_MS, logPlayClose, type PlayClose, type PlayProxyOptions } from "../src/index.ts";
import { until, upgradeHold } from "./helpers.ts";

type Behaviour = "silent" | "refuse-fast" | "game";

/** A stand-in world: answers the upgrade, then stays silent (auth never done), refuses fast, or sends game data. */
async function rig(behaviour: () => Behaviour, extra: Partial<PlayProxyOptions> = {}) {
  const closes: PlayClose[] = [];
  const worldSockets: Socket[] = [];
  const game = createServer();
  game.on("upgrade", (_req: IncomingMessage, sock: Socket) => {
    worldSockets.push(sock);
    sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    const b = behaviour();
    if (b === "refuse-fast") setTimeout(() => sock.destroy(), 50);
    if (b === "game") sock.write(Buffer.concat([Buffer.from([0x82, 126, 0x02, 0x00]), Buffer.alloc(512, 1)]));
    sock.on("error", () => undefined);
  });
  await new Promise<void>((r) => game.listen(0, "127.0.0.1", () => r()));
  const gamePort = (game.address() as { port: number }).port;
  const http = createServer((_q, r) => r.writeHead(404).end());
  let running = true;
  const proxy = attachPlayProxy(http, {
    target: () => (running ? { host: "127.0.0.1", port: gamePort } : undefined),
    authorize: (_party, ticket) => (ticket.startsWith("good-") ? ticket.slice(5) : false),
    perTicket: 1,
    onClose: (e) => closes.push(e),
    ...extra,
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  return {
    port,
    proxy,
    closes,
    worldSockets,
    stop: () => (running = false),
    async close() {
      http.closeAllConnections();
      http.close();
      game.closeAllConnections();
      game.close();
    },
  };
}

const last = (closes: PlayClose[]) => closes[closes.length - 1]!;

test("refusals are reported: bad ticket, slot full, not running", async () => {
  const r = await rig(() => "game");
  const bad = await upgradeHold(r.port, "/play/pk?ticket=forged");
  bad.sock.destroy();
  assert.equal(bad.status, 401);
  assert.deepEqual({ ...last(r.closes), ms: 0 }, { partyId: "pk", reason: "bad ticket", member: undefined, code: 401, ms: 0, fromClient: 0, fromWorld: 0 });

  const first = await upgradeHold(r.port, "/play/pk?ticket=good-m-ana");
  assert.equal(first.status, 101);
  const second = await upgradeHold(r.port, "/play/pk?ticket=good-m-ana");
  second.sock.destroy();
  assert.equal(second.status, 429);
  assert.equal(last(r.closes).reason, "slot full");
  assert.equal(last(r.closes).member, "m-ana");
  first.sock.destroy();
  await until("first close reported", () => r.closes.some((c) => c.reason === "peer closed"), 5000);

  // A party id that fails the check is never logged (a %0A could forge a log line).
  const forged = await upgradeHold(r.port, "/play/a%0A%5Bgamehost%5D?ticket=good-m-ana");
  forged.sock.destroy();
  assert.equal(forged.status, 404);
  assert.equal(last(r.closes).partyId, "?");
  assert.equal(last(r.closes).reason, "bad request");

  r.stop();
  const asleep = await upgradeHold(r.port, "/play/pk?ticket=good-m-ben");
  asleep.sock.destroy();
  assert.equal(asleep.status, 503);
  assert.equal(last(r.closes).reason, "not running");
  await r.close();
});

test("a join that never finishes is reported as an auth timeout; a quick refusal by the world as refused", async () => {
  let b: Behaviour = "silent";
  const r = await rig(() => b);
  const c = await upgradeHold(r.port, "/play/pk?ticket=good-m-cy");
  assert.equal(c.status, 101);
  // The world got the connection but sends nothing (it is waiting for auth); after the window, it gives up.
  await new Promise((res) => setTimeout(res, AUTH_TIMEOUT_GUESS_MS + 100));
  r.worldSockets.at(-1)!.destroy();
  await until("close reported", () => r.closes.length === 1, 5000);
  assert.equal(r.closes[0]!.reason, "auth timeout");
  assert.equal(r.closes[0]!.member, "m-cy");
  assert.ok(r.closes[0]!.ms >= AUTH_TIMEOUT_GUESS_MS);
  c.sock.destroy();

  // The client giving up while authenticating is an auth timeout too.
  const d = await upgradeHold(r.port, "/play/pk?ticket=good-m-dee");
  await new Promise((res) => setTimeout(res, AUTH_TIMEOUT_GUESS_MS + 100));
  d.sock.destroy();
  await until("second close reported", () => r.closes.length === 2, 5000);
  assert.equal(r.closes[1]!.reason, "auth timeout");

  b = "refuse-fast";
  const e = await upgradeHold(r.port, "/play/pk?ticket=good-m-eli");
  assert.equal(e.status, 101);
  await until("third close reported", () => r.closes.length === 3, 5000);
  assert.equal(r.closes[2]!.reason, "refused by world");
  e.sock.destroy();
  await r.close();
});

test("after the game ran: peer closed, world closed, flood, revoked", async () => {
  let revoked = false;
  const r = await rig(() => "game", {
    authorize: (_p, t) => (t.startsWith("good-") && !(revoked && t === "good-m-max") ? t.slice(5) : false),
    messages: { perSecond: 1, burst: 2 },
  });
  const ana = await upgradeHold(r.port, "/play/pk?ticket=good-m-ana");
  await until("game data", () => r.worldSockets.length === 1, 5000);
  await new Promise((res) => setTimeout(res, 100));
  ana.sock.destroy();
  await until("ana reported", () => r.closes.length === 1, 5000);
  assert.equal(r.closes[0]!.reason, "peer closed");
  assert.ok(r.closes[0]!.fromWorld > 256, `world bytes ${r.closes[0]!.fromWorld}`);

  const ben = await upgradeHold(r.port, "/play/pk?ticket=good-m-ben");
  await until("ben's world socket", () => r.worldSockets.length === 2, 5000);
  await new Promise((res) => setTimeout(res, 100));
  r.worldSockets[1]!.destroy();
  await until("ben reported", () => r.closes.length === 2, 5000);
  assert.equal(r.closes[1]!.reason, "world closed");
  ben.sock.destroy();

  const cy = await upgradeHold(r.port, "/play/pk?ticket=good-m-cy");
  await until("cy's world socket", () => r.worldSockets.length === 3, 5000);
  const ping = Buffer.from([0x82, 0x80, 1, 2, 3, 4]); // empty masked binary frames
  cy.sock.write(Buffer.concat([ping, ping, ping, ping]));
  await until("cy reported", () => r.closes.length === 3, 5000);
  assert.equal(r.closes[2]!.reason, "flood");
  assert.equal(r.closes[2]!.code, 1008);
  cy.sock.destroy();

  const max = await upgradeHold(r.port, "/play/pk?ticket=good-m-max");
  await until("max's world socket", () => r.worldSockets.length === 4, 5000);
  revoked = true;
  assert.equal(r.proxy.recheck("pk"), 1);
  await until("max reported", () => r.closes.length === 4, 5000);
  assert.equal(r.closes[3]!.reason, "revoked");
  assert.equal(r.closes[3]!.member, "m-max");
  max.sock.destroy();
  await r.close();
});

test("the default report is one log line with the reason code", () => {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (s: string) => lines.push(s);
  try {
    logPlayClose({ partyId: "pk", reason: "auth timeout", member: "m-cy", ms: 15003, fromClient: 42, fromWorld: 4 });
  } finally {
    console.log = orig;
  }
  assert.deepEqual(lines, ['[gamehost] /play close party=pk reason="auth timeout" member=m-cy ms=15003 client_bytes=42 world_bytes=4']);
});
