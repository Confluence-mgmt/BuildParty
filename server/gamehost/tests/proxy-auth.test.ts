/**
 * T-32a: the /play proxy's `authorize` hook runs before a slot is taken or a
 * player counted, failed attempts are limited per client, and the ticket is
 * never passed on to the game server.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { test } from "node:test";
import { attachPlayProxy } from "../src/index.ts";
import { withoutTicket } from "../src/proxy.ts";
import { upgradeHold } from "./helpers.ts";

test("withoutTicket takes the ticket out of the query and keeps the rest", () => {
  assert.deepEqual(withoutTicket(""), { query: "", ticket: "" });
  assert.deepEqual(withoutTicket("?ticket=bpt1.a.b"), { query: "", ticket: "bpt1.a.b" });
  assert.deepEqual(withoutTicket("?a=1&ticket=bpt1.a.b&b=2"), { query: "?a=1&b=2", ticket: "bpt1.a.b" });
});

test("authorize runs first: a refused caller takes no slot and counts no player; the game server never sees the ticket", async () => {
  // A stand-in game server that records the request line and answers 101.
  const seen: string[] = [];
  const game = createServer();
  game.on("upgrade", (req: IncomingMessage, sock) => {
    seen.push(req.url ?? "");
    sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
  });
  await new Promise<void>((r) => game.listen(0, "127.0.0.1", () => r()));
  const gamePort = (game.address() as { port: number }).port;
  const http = createServer((_q, r) => r.writeHead(404).end());
  let opened = 0;
  let asked = 0;
  attachPlayProxy(http, {
    target: () => ({ host: "127.0.0.1", port: gamePort }),
    opened: () => opened++,
    maxPerParty: 2,
    authorize: (_p, ticket) => {
      asked++;
      return ticket === "good";
    },
    clientKey: (req) => String(req.headers["x-client"] ?? "?"),
    failures: { perMinute: 1, burst: 3 },
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  try {
    const bad = [];
    for (let i = 0; i < 5; i++) bad.push(await upgradeHold(port, "/play/p1?ticket=bad"));
    for (const b of bad) b.sock.destroy();
    assert.deepEqual(bad.map((b) => b.status), [401, 401, 401, 429, 429], "3 failures, then this client is limited");
    assert.equal(opened, 0, "no player counted");
    assert.equal(seen.length, 0, "nothing reached the game server");
    // Both slots are still free for good tickets, and the game server gets no ticket.
    const good = [await upgradeHold(port, "/play/p1?x=1&ticket=good"), await upgradeHold(port, "/play/p1?ticket=good")];
    assert.deepEqual(good.map((g) => g.status), [101, 101]);
    assert.deepEqual(seen, ["/?x=1", "/"]);
    assert.equal(opened, 2);
    for (const g of good) g.sock.destroy();
    assert.ok(asked >= 7);
  } finally {
    http.closeAllConnections();
    http.close();
    game.closeAllConnections();
    game.close();
  }
});

test("one ticket holds at most perTicket connections; others still get in and a closed one frees its place", async () => {
  const game = createServer();
  game.on("upgrade", (_req: IncomingMessage, sock) => sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"));
  await new Promise<void>((r) => game.listen(0, "127.0.0.1", () => r()));
  const gamePort = (game.address() as { port: number }).port;
  const http = createServer((_q, r) => r.writeHead(404).end());
  attachPlayProxy(http, { target: () => ({ host: "127.0.0.1", port: gamePort }), maxPerParty: 16, perTicket: 3, authorize: (_p, t) => t.startsWith("good") });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  try {
    const one = [];
    for (let i = 0; i < 5; i++) one.push(await upgradeHold(port, "/play/p1?ticket=good-a"));
    assert.deepEqual(one.map((c) => c.status), [101, 101, 101, 429, 429], "one ticket cannot fill the world");
    const other = await upgradeHold(port, "/play/p1?ticket=good-b");
    assert.equal(other.status, 101, "another member still gets in");
    one[0]!.sock.destroy();
    await new Promise((r) => setTimeout(r, 100));
    const again = await upgradeHold(port, "/play/p1?ticket=good-a");
    assert.equal(again.status, 101, "a closed connection frees the ticket's place");
    for (const c of [...one, other, again]) c.sock.destroy();
  } finally {
    http.closeAllConnections();
    http.close();
    game.close();
  }
});

test("the cap is per seat when authorize names one: a member's other tickets share it", async () => {
  const game = createServer();
  game.on("upgrade", (_req: IncomingMessage, sock) => sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"));
  await new Promise<void>((r) => game.listen(0, "127.0.0.1", () => r()));
  const gamePort = (game.address() as { port: number }).port;
  const http = createServer((_q, r) => r.writeHead(404).end());
  // Tickets "m1-..." all seat member m1.
  attachPlayProxy(http, { target: () => ({ host: "127.0.0.1", port: gamePort }), maxPerParty: 16, perTicket: 2, authorize: (_p, t) => (t.startsWith("m1-") ? "m1" : t.startsWith("m2-") ? "m2" : false) });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  try {
    const c = [];
    for (const t of ["m1-a", "m1-b", "m1-c", "m1-a=", "m2-a"]) c.push(await upgradeHold(port, `/play/p1?ticket=${encodeURIComponent(t)}`));
    assert.deepEqual(c.map((x) => x.status), [101, 101, 429, 429, 101]);
    for (const x of c) x.sock.destroy();
  } finally {
    http.closeAllConnections();
    http.close();
    game.closeAllConnections();
    game.close();
  }
});
