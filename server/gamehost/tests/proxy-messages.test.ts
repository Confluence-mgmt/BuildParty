/**
 * T-41: the /play proxy caps what each client sends: a message over the size
 * cap closes the connection with 1009, more frames than the rate allows close
 * it with 1008, and neither reaches the game server. Normal traffic, split
 * across TCP chunks in any way, goes through byte for byte.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { test } from "node:test";
import { attachPlayProxy, closeFrame, FrameMeter } from "../src/index.ts";
import { upgradeHold } from "./helpers.ts";

/** A masked client frame (opcode 2 binary by default). */
function frame(payload: Buffer, opts: { opcode?: number; fin?: boolean } = {}): Buffer {
  const { opcode = 2, fin = true } = opts;
  const len = payload.length;
  const head: number[] = [(fin ? 0x80 : 0) | opcode];
  if (len < 126) head.push(0x80 | len);
  else if (len < 65536) head.push(0x80 | 126, len >> 8, len & 255);
  else {
    head.push(0x80 | 127);
    for (let k = 7; k >= 0; k--) head.push(Math.floor(len / 2 ** (8 * k)) & 255);
  }
  const mask = randomBytes(4);
  const body = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]!));
  return Buffer.concat([Buffer.from(head), mask, body]);
}

test("FrameMeter reads headers split anywhere, counts frames, sizes and rate", () => {
  let t = 0;
  const m = new FrameMeter({ maxBytes: 1000, perSecond: 10, burst: 5 }, () => t);
  const bytes = Buffer.concat([frame(Buffer.alloc(10)), frame(Buffer.alloc(300)), frame(Buffer.alloc(0), { opcode: 9 })]);
  // One byte at a time: same answer as all at once.
  for (const b of bytes) assert.equal(m.feed(Buffer.from([b])), undefined);
  assert.equal(m.frames, 3);
  // A message in fragments is summed: 600 + 600 > 1000.
  assert.equal(m.feed(frame(Buffer.alloc(600), { fin: false })), undefined);
  assert.deepEqual(m.feed(frame(Buffer.alloc(600), { opcode: 0 })), { code: 1009, reason: "message too big" });

  const r = new FrameMeter({ perSecond: 10, burst: 3 }, () => t);
  for (let i = 0; i < 3; i++) assert.equal(r.feed(frame(Buffer.alloc(4))), undefined);
  assert.equal(r.feed(frame(Buffer.alloc(4)))?.code, 1008, "burst spent");
  t += 1000;
  assert.equal(r.feed(frame(Buffer.alloc(4))), undefined, "refilled after a second");

  // A 64-bit length over the cap is refused from the header alone.
  const big = new FrameMeter({ maxBytes: 64 * 1024 });
  assert.equal(big.feed(Buffer.from([0x82, 0x80 | 127, 0, 0, 0, 1, 0, 0, 0, 0, 1, 2, 3, 4]))?.code, 1009);
  // Control frames over 125 bytes are a protocol error.
  assert.equal(new FrameMeter().feed(frame(Buffer.alloc(200), { opcode: 9 }))?.code, 1002);
  assert.deepEqual([...closeFrame(1009, "x")], [0x88, 3, 0x03, 0xf1, 0x78]);
});

/** Proxy in front of a stand-in game server that records every byte after the handshake. */
async function rig(messages: { maxBytes?: number; perSecond?: number; burst?: number }) {
  const got: Buffer[] = [];
  const game = createServer();
  game.on("upgrade", (_req: IncomingMessage, sock) => {
    sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    sock.on("data", (d: Buffer) => got.push(d));
  });
  await new Promise<void>((r) => game.listen(0, "127.0.0.1", () => r()));
  const gamePort = (game.address() as { port: number }).port;
  const http = createServer((_q, r) => r.writeHead(404).end());
  attachPlayProxy(http, { target: () => ({ host: "127.0.0.1", port: gamePort }), messages });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  return {
    port,
    received: () => Buffer.concat(got),
    async close() {
      http.closeAllConnections();
      http.close();
      game.closeAllConnections();
      game.close();
    },
  };
}

function closedWith(sock: Socket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const done = () => {
      const i = buf.indexOf(Buffer.from([0x88]));
      if (i < 0) return resolve({ code: -1, reason: "" });
      const len = buf[i + 1]! & 0x7f;
      resolve({ code: buf.readUInt16BE(i + 2), reason: buf.subarray(i + 4, i + 2 + len).toString() });
    };
    sock.on("data", (d: Buffer) => (buf = Buffer.concat([buf, d])));
    sock.on("close", done);
  });
}

const settle = () => new Promise((r) => setTimeout(r, 150));

test("normal traffic goes through byte for byte", async () => {
  const r = await rig({ maxBytes: 4096, perSecond: 1000, burst: 100 });
  try {
    const { status, sock } = await upgradeHold(r.port, "/play/p1");
    assert.equal(status, 101);
    const sent = Buffer.concat(Array.from({ length: 50 }, (_, i) => frame(Buffer.alloc(i * 20, i))));
    // Odd-sized chunks, so headers are split across writes.
    for (let i = 0; i < sent.length; i += 7) sock.write(sent.subarray(i, i + 7));
    await settle();
    assert.ok(r.received().equals(sent), "every byte reached the game server unchanged");
    sock.destroy();
  } finally {
    await r.close();
  }
});

test("an oversize message closes the connection with 1009 and never reaches the game server", async () => {
  const r = await rig({ maxBytes: 1024, perSecond: 1000, burst: 100 });
  try {
    const { status, sock } = await upgradeHold(r.port, "/play/p1");
    assert.equal(status, 101);
    const closed = closedWith(sock);
    sock.write(frame(Buffer.alloc(100, 1)));
    await settle();
    sock.write(frame(Buffer.alloc(2048, 2)));
    const c = await closed;
    assert.equal(c.code, 1009);
    assert.equal(r.received().length, frame(Buffer.alloc(100)).length, "only the small message got through");
  } finally {
    await r.close();
  }
});

test("a flood of messages closes the connection with 1008", async () => {
  const r = await rig({ maxBytes: 4096, perSecond: 5, burst: 10 });
  try {
    const { status, sock } = await upgradeHold(r.port, "/play/p1");
    assert.equal(status, 101);
    const closed = closedWith(sock);
    for (let i = 0; i < 30; i++) sock.write(frame(Buffer.from("hi")));
    const c = await closed;
    assert.equal(c.code, 1008);
    assert.ok(r.received().length <= 10 * frame(Buffer.from("hi")).length, "at most the burst reached the game server");
  } finally {
    await r.close();
  }
});
