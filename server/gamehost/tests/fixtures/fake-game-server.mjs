#!/usr/bin/env node
// A stand-in for a headless Godot game server in the gamehost tests. Takes the
// same flags as T-18's Net (`-- --server --port=N --token=T --max-players=N`),
// speaks plain WebSocket text frames:
//   client -> {"token": "..."}            server -> {"ok": true, "world": pid} or {"ok": false} and closes
//   client -> {"bump": true}              server -> {"counter": n}  (one counter per process = per world)
// Behaviour switches (environment): FAKE_EXIT_AFTER_MS (exit 3 after that long),
// FAKE_NO_LISTEN=1 (never listens), FAKE_EAT_MB (hold that much memory),
// FAKE_BUSY=1 (spin one core), FAKE_PRINT_ENV=A,B (print those env vars, as a
// careless game might; T-24d checks the ticket key is redacted from the logs).
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, v] = a.slice(2).split("=");
      return [k, v ?? true];
    }),
);
const port = Number(args.port);
const token = String(args.token ?? "");
let counter = 0;
console.log(`fake server: party ${process.env.FAKE_PARTY ?? "?"} port ${port}`);
console.error("fake server: stderr works");
console.log(`fake server: args ${process.argv.slice(2).join(" ")}`);

for (const name of (process.env.FAKE_PRINT_ENV ?? "").split(",").filter(Boolean)) {
  const v = process.env[name] ?? "";
  console.log(`fake server: env ${name}=${v}`);
  if (v) console.error(`fake server: ${name} as hex ${Buffer.from(v, "base64url").toString("hex")} and base64 ${Buffer.from(v, "base64url").toString("base64")}`);
}
if (process.env.FAKE_EXIT_AFTER_MS) setTimeout(() => process.exit(3), Number(process.env.FAKE_EXIT_AFTER_MS));
if (process.env.FAKE_EAT_MB) {
  const hold = Buffer.alloc(Number(process.env.FAKE_EAT_MB) * 1024 * 1024, 1);
  globalThis.hold = hold;
}
if (process.env.FAKE_BUSY) {
  setInterval(() => {
    const end = Date.now() + 95;
    while (Date.now() < end);
  }, 100);
}

function frame(text) {
  const data = Buffer.from(text);
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
  return Buffer.concat([head, data]);
}

function parseFrames(buf) {
  const out = [];
  let pos = 0;
  while (buf.length - pos >= 2) {
    const op = buf[pos] & 0x0f;
    let len = buf[pos + 1] & 0x7f;
    const masked = buf[pos + 1] & 0x80;
    let off = pos + 2;
    if (len === 126) {
      if (buf.length < off + 2) break;
      len = buf.readUInt16BE(off);
      off += 2;
    }
    const maskLen = masked ? 4 : 0;
    if (buf.length < off + maskLen + len) break;
    const mask = masked ? buf.subarray(off, off + 4) : null;
    const data = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
    if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    out.push({ op, data });
    pos = off + maskLen + len;
  }
  return { frames: out, rest: buf.subarray(pos) };
}

const server = createServer((_req, res) => res.writeHead(426).end());
server.on("upgrade", (req, sock) => {
  const key = req.headers["sec-websocket-key"];
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  console.log(`fake server: connection from ${req.headers["x-forwarded-for"] ?? "?"} path ${req.url}`);
  let authed = false;
  let pending = Buffer.alloc(0);
  sock.on("data", (chunk) => {
    const { frames, rest } = parseFrames(Buffer.concat([pending, chunk]));
    pending = rest;
    for (const f of frames) {
      if (f.op === 8) return sock.end(Buffer.from([0x88, 0]));
      if (f.op !== 1) continue;
      const msg = JSON.parse(f.data.toString());
      if (!authed) {
        if (msg.token !== token) {
          console.log("fake server: refused bad token");
          sock.write(frame(JSON.stringify({ ok: false })));
          return sock.end(Buffer.from([0x88, 0]));
        }
        authed = true;
        sock.write(frame(JSON.stringify({ ok: true, world: process.pid })));
      } else if (msg.bump) {
        counter += 1;
        sock.write(frame(JSON.stringify({ counter })));
      }
    }
  });
  sock.on("error", () => {});
});

if (!process.env.FAKE_NO_LISTEN) server.listen(port, "127.0.0.1");
else setInterval(() => {}, 1000);
process.on("SIGTERM", () => {
  console.log("fake server: SIGTERM");
  process.exit(0);
});
