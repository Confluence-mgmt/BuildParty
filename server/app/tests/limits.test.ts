/**
 * T-41: the test matrix for the one limiter in front of every route.
 * - each route class answers 429 (with Retry-After) past its limit, per client
 *   address and per account or member;
 * - oversize bodies answer 413 before they are read, bodies without a length 411;
 * - every write route that needs a token or account answers 401 or 403 without one;
 * - a slow body times out (408);
 * - party creation is limited per client, per IPv6 /48 and for the whole server;
 * - limiter maps stay bounded;
 * - the party room closes a connection that keeps flooding (4429) or sends an oversize message.
 * Client addresses are simulated with X-Forwarded-For from a trusted loopback proxy.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore } from "../../gamestore/src/index.ts";
import { WorldStore, worldsRouter } from "../../worlds/src/index.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { PartyCreateLimiter, prefix48, RequestGuard, ROUTES, type RouteClass } from "../src/limits.ts";
import { Friend, testConfig, until } from "./helpers.ts";

let app: PartyServer;
let base = "";
let ws = "";
let port = 0;
let party: { partyId: string; hostToken: string; inviteToken: string };
const oldProxy = process.env.TRUSTED_PROXY;

/** Small limits so each class runs out after `burst` requests. */
const tiny = (burst: number) => ({ perMinute: 1, burst, perAccount: { perMinute: 1, burst: burst * 10 } });

before(async () => {
  process.env.TRUSTED_PROXY = "loopback";
  const root = mkdtempSync(join(tmpdir(), "bp-limits-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  port = config.port;
  base = `http://127.0.0.1:${port}`;
  ws = `ws://127.0.0.1:${port}`;
  const games = new GameStore({ root: config.gamesDir });
  const worlds = new WorldStore({ dataDir: join(root, "worlds") });
  app = createPartyServer(config, {
    games: null,
    gameStore: games,
    remix: { worlds },
    // As main.ts mounts them: the worlds routes under /parties/:id/worlds.
    routes: (a, store) =>
      a.use(worldsRouter({ store: worlds, auth: { isHost: (p, t) => store.isHostToken(p, t), isMember: (p, t) => store.isSeat(p, t) } })),
    createPerMinute: 1000,
    partyCreate: { perPrefix48: 1000, global: 1000 },
    limits: {
      auth: tiny(3),
      write: { ...tiny(1000), bodyTimeoutMs: 400 },
      read: tiny(3),
      static: tiny(3),
      upload: tiny(2),
      admin: tiny(3),
      ws: tiny(3),
    },
  });
  await app.listen();
  // A published game, so routes that first check the game is visible reach their auth check.
  const kit = mkdtempSync(join(tmpdir(), "bp-limits-kit-"));
  writeFileSync(join(kit, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="Tiny"\n');
  games.create("crate-quest", { fromKit: kit, kitName: "tiny" }, { credits: ["Ana"] });
  games.tag("crate-quest", "bp-v1");
  app.gallery!.store.publish({
    slug: "crate-quest",
    title: "Crate Quest",
    pitch: "a tiny test game",
    tags: [],
    visibility: "public",
    contentLevel: "everyone",
    version: "bp-v1",
    commit: games.resolve("crate-quest", "bp-v1"),
    recipe: {},
    publishedBy: "acct-ana",
  });
  const r = await post("/parties", { hostName: "Ana" }, { "x-forwarded-for": "198.51.100.1" });
  party = r.json;
});

after(async () => {
  await app?.close();
  if (oldProxy === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = oldProxy;
});

async function req(method: string, path: string, opts: { ip?: string; headers?: Record<string, string>; body?: string } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { "x-forwarded-for": opts.ip ?? "203.0.113.9", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...opts.headers },
    body: opts.body,
    redirect: "manual",
  });
  return { status: r.status, retryAfter: r.headers.get("retry-after"), json: (await r.json().catch(() => ({}))) as any };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}, ip?: string) =>
  req("POST", path, { body: JSON.stringify(body), headers, ip });

/** A raw request (for headers fetch will not send). Returns the status line's code. */
function raw(text: string, after?: (sock: import("node:net").Socket) => void): Promise<number> {
  return new Promise((resolve) => {
    const sock = connect({ port, host: "127.0.0.1" }, () => {
      sock.write(text);
      after?.(sock);
    });
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString();
      const m = /^HTTP\/1\.1 (\d+)/.exec(buf);
      if (m) {
        sock.destroy();
        resolve(Number(m[1]));
      }
    });
    sock.on("error", () => resolve(-1));
    sock.on("close", () => resolve(-1));
  });
}

test("each route class answers 429 with Retry-After past its per-client limit, and other clients are unaffected", async () => {
  const cases: [RouteClass, () => Promise<{ status: number; retryAfter: string | null }>, number][] = [
    ["read", () => req("GET", "/health", { ip: "192.0.2.10" }), 3],
    ["static", () => req("GET", "/play/nothing-here/", { ip: "192.0.2.11" }), 3],
    ["auth", () => post("/auth/passkey/login/options", {}, { origin: base }, "192.0.2.12"), 3],
    ["admin", () => req("GET", "/metrics", { ip: "192.0.2.13" }), 3],
    ["upload", () => post(`/parties/${party.partyId}/callouts`, {}, {}, "192.0.2.14"), 2],
  ];
  for (const [cls, call, burst] of cases) {
    const codes: number[] = [];
    let retry: string | null = null;
    for (let i = 0; i < burst + 2; i++) {
      const r = await call();
      codes.push(r.status);
      if (r.status === 429) retry = r.retryAfter;
    }
    assert.ok(codes.slice(0, burst).every((c) => c !== 429), `${cls}: first ${burst} pass the limiter: ${codes}`);
    assert.deepEqual(codes.slice(burst), [429, 429], `${cls}: then 429: ${codes}`);
    assert.ok(Number(retry) >= 1, `${cls}: Retry-After`);
  }
  // Another client still gets in.
  assert.equal((await req("GET", "/health", { ip: "192.0.2.99" })).status, 200);
});

test("upper-case paths and absolute-form request lines get their route's class (Express matches both)", async () => {
  const g = new RequestGuard({ clientAddress: () => "192.0.2.70", limits: { admin: { perMinute: 1, burst: 2 }, read: { perMinute: 1, burst: 2 } } });
  const at = (url: string, method = "GET") => g.check({ method, url, headers: {} } as never)?.status;
  assert.deepEqual([at("/safety/admin/queue"), at("/SAFETY/Admin/Queue"), at("http://evil/safety/admin/queue")], [undefined, undefined, 429], "admin bucket shared by all spellings");
  assert.deepEqual([at("/Parties/x/Game/Logs?limit=5"), at("/parties/x/game/logs#f"), at("http://h/PARTIES/x/game/logs")], [undefined, undefined, 429], "read class");
  // Dot segments: Express keeps them as text (a :param value), so the route's class still applies.
  const cls = (method: string, url: string) => g.classOf({ method, url, headers: {} } as never);
  assert.equal(cls("POST", "/parties/%2e%2e/ticket").cls, "auth");
  assert.equal(cls("POST", "/parties/../ticket").cls, "auth");
  assert.equal(cls("GET", "/auth/oauth/./start").cls, "auth");
  assert.equal(cls("PUT", "/parties/p/worlds/../thumbnail").cls, "upload");
  assert.equal(cls("POST", "/parties/../callouts").cls, "upload");
  assert.equal(cls("POST", "/safety/admin/accounts/%2e/ban").cls, "admin");
  assert.equal(cls("POST", "http://h/parties/../ticket").cls, "auth", "absolute form keeps dots too");
  // Backslashes plus a fragment: Express's parser turns them into slashes and keeps the dots.
  assert.equal(cls("POST", "/parties\\..\\ticket#f").cls, "auth");
  assert.equal(cls("PUT", "/parties\\p\\worlds\\..\\thumbnail#f").cls, "upload");
  assert.equal(cls("POST", "/parties/%2e%2e/ticket\\#f").cls, "auth");
  // The stricter reading wins the body cap as well.
  assert.equal(cls("POST", "/parties/p/worlds/../restore").cap, 1024);
  // Route body caps hold for any spelling.
  const big = (url: string) => new RequestGuard({ clientAddress: () => "192.0.2.71" }).check({ method: "POST", url, headers: { "content-length": "50000" } } as never)?.status;
  assert.equal(big(`/PARTIES/p/worlds/w_0000000000000000/restore`), 413);
  assert.equal(big(`http://h/parties/p/worlds/w_0000000000000000/RESTORE`), 413);
  // Over HTTP too: the auth class (burst 3) is shared between spellings.
  const codes = [];
  for (const p of ["/auth/passkey/login/options", "/AUTH/passkey/login/options", "/Auth/Passkey/Login/Options", "/AUTH/PASSKEY/LOGIN/OPTIONS"]) {
    codes.push((await post(p, {}, { origin: base }, "192.0.2.72")).status);
  }
  assert.equal(codes.at(-1), 429, `${codes}`);
});

test("the write class: 429 per client past its limit", async () => {
  const g = new RequestGuard({ clientAddress: () => "192.0.2.50", limits: { write: { perMinute: 1, burst: 2 } } });
  const fake = (h: Record<string, string> = {}) => ({ method: "POST", url: "/parties/p/invites", headers: h }) as never;
  assert.equal(g.check(fake()), undefined);
  assert.equal(g.check(fake()), undefined);
  assert.equal(g.check(fake())?.status, 429);
});

test("loopback clients (this machine: dev, tests, e2e) are not rate-limited unless asked; body caps still apply", () => {
  const fake = { method: "GET", url: "/health", headers: {} } as never;
  for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    const g = new RequestGuard({ clientAddress: () => ip, limits: { read: { perMinute: 1, burst: 1 } } });
    for (let i = 0; i < 5; i++) assert.equal(g.check(fake), undefined, ip);
    assert.equal(g.check({ method: "GET", url: "/health", headers: { "content-length": "99999" } } as never)?.status, 413);
    const strict = new RequestGuard({ clientAddress: () => ip, limitLoopback: true, limits: { read: { perMinute: 1, burst: 1 } } });
    assert.equal(strict.check(fake), undefined);
    assert.equal(strict.check(fake)?.status, 429, ip);
  }
});

test("per account or member: the same token from many addresses is limited too", async () => {
  // read: 3 per address, 30 per token. Ten addresses, 3 requests each, same Bearer token.
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) {
    for (let k = 0; k < 3; k++) {
      codes.push((await req("GET", `/parties/${party.partyId}/game`, { ip: `198.18.0.${i + 1}`, headers: { authorization: `Bearer ${party.hostToken}` } })).status);
    }
  }
  assert.equal(codes.filter((c) => c === 429).length, 3, `30 pass, then the token's own bucket is empty: ${codes}`);
});

test("WebSocket upgrades are limited per client (ws class), the party room and /play alike", async () => {
  const upgrade = (path: string, ip: string) =>
    raw(`GET ${path} HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: ${ip}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push(await upgrade(i % 2 ? "/play/p1" : "/abc/def", "192.0.2.20"));
  assert.ok(codes.slice(0, 3).every((c) => c !== 429), `${codes}`);
  assert.deepEqual(codes.slice(3), [429, 429]);
});

test("oversize bodies answer 413 before they are read; a body without a length answers 411", async () => {
  const big = JSON.stringify({ hostName: "x".repeat(70 * 1024) });
  assert.equal((await req("POST", "/parties", { body: big, ip: "192.0.2.30" })).status, 413, "write class: 64 KB");
  // Route caps: restore 1 KB, thumbnail 512 KB, call-outs 1.6 MB.
  const huge = (n: number) => `POST %P HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 192.0.2.31\r\nContent-Type: application/json\r\nContent-Length: ${n}\r\n\r\n`;
  assert.equal(await raw(huge(2048).replace("%P", `/parties/${party.partyId}/worlds/w_0000000000000000/restore`)), 413);
  assert.equal(await raw(huge(600 * 1024).replace("POST", "PUT").replace("%P", `/parties/${party.partyId}/worlds/w_0000000000000000/thumbnail`)), 413);
  assert.equal(await raw(huge(1700 * 1024).replace("%P", `/parties/${party.partyId}/callouts`)), 413);
  assert.equal(await raw(huge(64 * 1024 + 1).replace("%P", "/auth/passkey/login/options")), 413, "auth class: 64 KB");
  assert.equal(await raw(huge(17 * 1024).replace("POST", "GET").replace("%P", "/health")), 413, "read class: 16 KB");
  // Within the cap the route answers itself (here: 403, no token).
  assert.equal(await raw(huge(10).replace("%P", `/parties/${party.partyId}/invites`) + "{\"a\":1234}"), 403);
  const chunked = `POST /parties HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 192.0.2.32\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n`;
  assert.equal(await raw(chunked), 411);
});

test("a slow body times out with 408", async () => {
  const started = Date.now();
  const code = await raw(
    `POST /parties HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 192.0.2.40\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"host`,
  );
  assert.equal(code, 408);
  const ms = Date.now() - started;
  assert.ok(ms >= 350 && ms < 5000, `answered after the 400 ms deadline (${ms} ms)`);
  // A body that arrives in time is fine.
  assert.equal((await post("/parties", { hostName: "Quick" }, {}, "192.0.2.41")).status, 201);
});

/** Fills route params with values that exist where it matters (the party), else plausible ids. */
function fill(path: string): string {
  return path
    .replace(":id", party.partyId)
    .replace(":partyId", party.partyId)
    .replace(":worldId", "w_0000000000000000")
    .replace(":slug", "crate-quest")
    .replace(":gameId", "crate-quest")
    .replace(":accountId", "acct-x")
    .replace(":action", "hide")
    .replace(":askId", "ask-1")
    .replace(":token", "tok")
    .replace(/:[a-zA-Z]+/g, "x");
}

test("every write route that needs a token or account answers 401 or 403 without one", async () => {
  const writes = ROUTES.filter((r) => ["POST", "PUT", "PATCH", "DELETE"].includes(r.method) && !r.auth.startsWith("public") && !r.path.startsWith("/matchmake"));
  assert.ok(writes.length >= 20, `${writes.length} protected write routes`);
  const bad: string[] = [];
  let ip = 0;
  for (const r of writes) {
    // A fresh address each time, so no limiter answers for the route.
    const res = await req(r.method, fill(r.path), { body: "{}", ip: `100.64.1.${++ip}`, headers: { origin: base } });
    if (res.status !== 401 && res.status !== 403) bad.push(`${r.method} ${r.path} -> ${res.status} ${JSON.stringify(res.json)}`);
  }
  assert.deepEqual(bad, []);
});

test("party creation: per client, per IPv6 /48, and for the whole server", () => {
  let t = 0;
  const now = () => t;
  assert.equal(prefix48("2001:db8:1:2::5"), "2001:db8:1::/48");
  assert.equal(prefix48("2001:db8:0001:ffff:1:2:3:4"), "2001:db8:1::/48");
  assert.equal(prefix48("192.0.2.1"), undefined);
  assert.equal(prefix48("::ffff:192.0.2.1"), undefined);

  const l = new PartyCreateLimiter({ perClient: 2, perPrefix48: 5, global: 1000 }, now);
  assert.ok(l.take("2001:db8:1:1::1") && l.take("2001:db8:1:1::2"), "two from one /64");
  assert.equal(l.take("2001:db8:1:1::3"), false, "the /64 is one client");
  // New /64s inside the same /48: 3 more, then the /48 is full.
  const more = ["2001:db8:1:2::1", "2001:db8:1:3::1", "2001:db8:1:4::1", "2001:db8:1:5::1"].map((a) => l.take(a));
  assert.deepEqual(more, [true, true, true, false]);
  assert.ok(l.take("2001:db8:2:1::1"), "another /48 is fine");

  const g = new PartyCreateLimiter({ perClient: 100, perPrefix48: 100, global: 3 }, now);
  assert.deepEqual(["192.0.2.1", "192.0.2.2", "192.0.2.3", "192.0.2.4"].map((a) => g.take(a)), [true, true, true, false], "global cap");
  t += 60_000;
  assert.ok(g.take("192.0.2.5"), "refilled after a minute");
});

test("limiter maps stay bounded under a flood of new addresses", () => {
  const g = new RequestGuard({ clientAddress: (r) => String((r as unknown as { ip: string }).ip), maxKeys: 500 });
  for (let i = 0; i < 20_000; i++) g.check({ method: "GET", url: "/health", headers: {}, ip: `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}` } as never);
  assert.ok(g.size <= 500, `at most 500 keys (got ${g.size})`);
  const c = new PartyCreateLimiter({}, Date.now, 500);
  for (let i = 0; i < 5000; i++) c.take(`2001:db8:${(i >> 4).toString(16)}:${(i & 15).toString(16)}::1`);
  assert.ok(c.size <= 500);
});

test("party room: a connection that keeps flooding is closed (4429); an oversize message closes it too", async () => {
  const p = (await post("/parties", { hostName: "Flo" }, {}, "192.0.2.60")).json;
  // The ws class allows 3 upgrades per address; the SDK connects from 127.0.0.1 without X-Forwarded-For.
  const ana = await (await Friend.join(ws, p.partyId, { name: "Flo", hostToken: p.hostToken })).ready();
  // The same member's second tab: refused while the member's bucket is empty, but never closed.
  const tab2 = await (await Friend.join(ws, p.partyId, { memberToken: ana.welcome!.memberToken })).ready();
  let tab2Code = 0;
  tab2.room.onLeave((c: number) => (tab2Code = c));
  let code = 0;
  ana.room.onLeave((c: number) => (code = c));
  for (let i = 0; i < 200; i++) {
    ana.send({ type: "set-mode", mode: i % 2 ? "everyone" : "inspire" });
    if (i % 13 === 0) tab2.send({ type: "set-mode", mode: "inspire" });
  }
  await until(() => code !== 0, "closed for flooding");
  assert.equal(code, 4429);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(tab2Code, 0, "the innocent tab stays open");
  await tab2.room.leave(true);
  // Two allowances (connection, member), each about 40 notices plus refill: never one per message.
  assert.ok(ana.notices.filter((n) => n.code === "rate-limited").length <= 82, "notices stop at the flood allowances");

  const bo = await (await Friend.join(ws, p.partyId, { memberToken: ana.welcome!.memberToken })).ready();
  let gone = false;
  bo.room.onLeave(() => (gone = true));
  bo.send({ type: "chat-to-buddy", text: "x".repeat(40 * 1024) });
  await until(() => gone, "closed: message over 32 KB");
});
