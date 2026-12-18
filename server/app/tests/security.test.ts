/**
 * T-32a security hardening on the real party server (decision 0032a). One
 * named test per brief item:
 *   a. one member token per device: 6 Continues keep the original seat; My devices
 *   b. a claimed seat's guest token is revoked (401), its live connection and /play ticket too
 *   d. /play checks the member ticket before it takes a slot or counts a player
 *   g. call-out screenshots: per-party quota, upload budget, TTL sweep
 *   h. screenshot links: members or a signed link only; an expired link fails
 *   i. signed /play tickets: forged, expired, unbound, revoked or another party's are refused;
 *      tickets open /play only (never an API route) and stay the same while valid
 * (f: tests/security-proxy.test.ts. c is T-27b's: server/auth/tests/proxy.test.ts and tests/boot-origin.test.ts;
 *  e and j: server/gamehost/tests/godot/godot.test.ts, server/gamestore/tests/race.test.ts.)
 */
import { after, before, test } from "node:test";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, existsSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PartyGame } from "@buildparty/protocol";
import { GameManager, LocalGameHost, PortPool } from "../../gamehost/src/index.ts";
import { freeRange, Player } from "../../gamehost/tests/helpers.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import { ticketKey, Tickets, worldSigningKey } from "../../auth/src/index.ts";
import { partyAgents } from "../src/agents.ts";
import { MAX_MEMBER_TOKENS, Store } from "../src/db.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { ShotKeeper, signShotUrl } from "../src/shots.ts";
import { Friend, postJson, testConfig, tmpDb, until } from "./helpers.ts";
import type { Config } from "../src/config.ts";

const FAKE = fileURLToPath(new URL("../../gamehost/tests/fixtures/fake-game-server.mjs", import.meta.url));
// A 1x1 JPEG (a real header).
const JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const SHOT = Buffer.from(JPEG.split(",")[1]!, "base64").length;

let app: PartyServer;
let config: Config;
let base = "";
let ws = "";
let port = 0;
let games: GameManager;
const savedTrusted = process.env.TRUSTED_PROXY;

before(async () => {
  // f: this server sits behind a "proxy" on loopback, so X-Forwarded-For from 127.0.0.1 is believed.
  process.env.TRUSTED_PROXY = "loopback";
  const root = mkdtempSync(join(tmpdir(), "bp-security-"));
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
  config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake", adminIds: [] });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    games,
    worldsDir: worlds,
    defaultWorld: "mp-smoke",
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: () => undefined }),
    chatRate: { perSecond: 100, burst: 100 },
    calloutRate: { perSecond: 100, burst: 100 },
    // g: a small quota and upload budget so the test reaches them.
    shots: { quotaBytes: 3 * SHOT + Math.floor(SHOT / 2), upload: { burstBytes: 5 * SHOT + Math.floor(SHOT / 2), perHourBytes: 1 } },
  });
  port = await app.listen();
});

after(async () => {
  await app?.close();
  if (savedTrusted === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = savedTrusted;
});

let ipSeq = 10;
/** A party (each from its own forwarded address, so the creation limit stays out of the way). */
async function party(hostName = "Ana") {
  const r = await postJson(base, "/parties", { hostName }, { "x-forwarded-for": `198.51.100.${ipSeq++}` });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json as { partyId: string; hostToken: string; inviteToken: string; hostMemberId: string };
}

async function joinFails(partyId: string, options: Record<string, unknown>): Promise<number | undefined> {
  try {
    const f = await Friend.join(ws, partyId, options);
    await f.room.leave();
    return undefined;
  } catch (e) {
    return (e as { code?: number }).code;
  }
}

// ------------------------------------------------------------------ a, b

test("a: 6 Continues keep the original seat (same device, and 6 other devices while it is online); My devices signs one out", async () => {
  const p = await party("Hana");
  const gil = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Gil" })).ready();
  const memberId = gil.welcome!.memberId;
  // Gil saves their stuff on this browser (the original seat now holds a device token).
  const laptop = new Browser(base);
  const reg = await laptop.register("Gil", [{ partyId: p.partyId, memberToken: gil.welcome!.memberToken }]);
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const original = reg.json.claimed.tokens[0].memberToken as string;
  await gil.room.leave();

  // Six Continues on one phone: one slot, replaced each time; the laptop's seat stays.
  const phone = new Browser(base);
  phone.key = laptop.key;
  assert.equal((await phone.login()).status, 200);
  let phoneToken = "";
  for (let i = 0; i < 6; i++) {
    const c = await phone.req("POST", `/auth/me/games/${p.partyId}/continue`, {});
    assert.equal(c.status, 200);
    assert.equal(c.json.memberId, memberId);
    if (phoneToken) assert.equal(await joinFails(p.partyId, { memberToken: phoneToken }), 401, "the phone's older token was replaced");
    phoneToken = c.json.memberToken;
  }
  assert.equal(app.store.memberTokenCount(p.partyId, memberId), 2, "laptop + phone");
  const back = await (await Friend.join(ws, p.partyId, { memberToken: original })).ready();
  assert.equal(back.welcome!.memberId, memberId, "the original seat still works");

  // Six more devices while the laptop is connected: least recently used goes, never the live one.
  for (let i = 0; i < 6; i++) {
    const d = new Browser(base);
    d.key = laptop.key;
    assert.equal((await d.login()).status, 200);
    assert.equal((await d.req("POST", `/auth/me/games/${p.partyId}/continue`, {})).status, 200);
  }
  assert.equal(app.store.memberTokenCount(p.partyId, memberId), MAX_MEMBER_TOKENS);
  assert.equal(app.store.memberForToken(p.partyId, original), memberId, "the connected laptop kept its seat");
  assert.equal(app.store.memberForToken(p.partyId, phoneToken), undefined, "the phone (least recently used) was evicted");

  // My devices: the laptop is listed as this device and online; signing a device out revokes it.
  const list = await laptop.req("GET", "/auth/me/devices");
  assert.equal(list.status, 200);
  const devices = list.json.devices as { id: string; label: string; current: boolean; active: boolean; games: { partyId: string }[] }[];
  assert.equal(devices.length, MAX_MEMBER_TOKENS);
  const me = devices.find((d) => d.current)!;
  assert.ok(me, "this browser is marked");
  assert.equal(me.active, true);
  assert.deepEqual(me.games.map((g) => g.partyId), [p.partyId]);
  const other = devices.find((d) => !d.current)!;
  assert.equal((await laptop.req("DELETE", `/auth/me/devices/${other.id}`, {})).status, 204);
  assert.equal((await laptop.req("DELETE", `/auth/me/devices/${other.id}`, {})).status, 404);
  assert.equal((await laptop.req("GET", "/auth/me/devices")).json.devices.length, MAX_MEMBER_TOKENS - 1);
  // A stranger's account sees none of them and cannot sign them out.
  const stranger = new Browser(base);
  await stranger.register("Stranger");
  assert.deepEqual((await stranger.req("GET", "/auth/me/devices")).json.devices, []);
  assert.equal((await stranger.req("DELETE", `/auth/me/devices/${me.id}`, {})).status, 404);

  // Signing out the connected laptop drops its live connection too.
  const dropped = new Promise<number>((r) => back.room.onLeave((code) => r(code)));
  assert.equal((await phone.req("DELETE", `/auth/me/devices/${me.id}`, {})).status, 204);
  assert.equal(await dropped, 4401);
  assert.equal(await joinFails(p.partyId, { memberToken: original }), 401);
});

test("b: claiming a seat revokes the guest token: the old guest link gets 401, this browser keeps the seat", async () => {
  const p = await party("Ivo");
  const guest = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Jo" })).ready();
  const guestToken = guest.welcome!.memberToken;
  // Someone else holds the leaked guest link: connected, with a /play ticket from it.
  const thief = await (await Friend.join(ws, p.partyId, { memberToken: guestToken })).ready();
  const stolen = await postJson(base, `/parties/${p.partyId}/ticket`, {}, { authorization: `Bearer ${guestToken}` });
  assert.equal(stolen.status, 201);
  assert.equal(app.store.playTicket(p.partyId, stolen.json.ticket), true);
  const thiefGone = new Promise<number>((r) => thief.room.onLeave((code) => r(code)));
  await guest.room.leave();
  const b = new Browser(base);
  assert.equal((await b.register("Jo")).status, 201);
  const claim = await b.req("POST", "/auth/claim", { seats: [{ partyId: p.partyId, memberToken: guestToken }] });
  assert.equal(claim.status, 200, JSON.stringify(claim.json));
  // The claim drops every connection on the guest token and voids its tickets.
  assert.equal(await thiefGone, 4401);
  assert.equal(app.store.playTicket(p.partyId, stolen.json.ticket), false, "a ticket from before the claim is refused");
  // The kicked thief cannot use its reconnection token to come back.
  await assert.rejects(Friend.reconnect(ws, thief.room.reconnectionToken), "no reconnection after a revoke");
  assert.equal(claim.json.tokens.length, 1);
  const fresh = claim.json.tokens[0].memberToken as string;
  assert.notEqual(fresh, guestToken);
  // The old guest token: the room says 401, and member routes refuse it.
  assert.equal(await joinFails(p.partyId, { memberToken: guestToken }), 401);
  assert.equal((await postJson(base, `/parties/${p.partyId}/ticket`, {}, { authorization: `Bearer ${guestToken}` })).status, 401);
  // The claiming browser's new token is the same member.
  const again = await (await Friend.join(ws, p.partyId, { memberToken: fresh })).ready();
  assert.equal(again.welcome!.memberId, guest.welcome!.memberId);
  await again.room.leave();
  // The host token is the party's own and is not touched by a host's claim.
  const hostClaim = await b.req("POST", "/auth/claim", { seats: [{ partyId: p.partyId, hostToken: p.hostToken }] });
  assert.ok([200, 409].includes(hostClaim.status));
  const host = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  await host.room.leave();
});

// ------------------------------------------------------------------ d, i (/play)

/** Opens a WebSocket upgrade on /play and keeps the socket; resolves the HTTP status. */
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

async function runningWorld() {
  const p = await party("Kai");
  const host = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  const seen: PartyGame[] = [];
  host.room.onMessage("game", (m: { game: PartyGame | null }) => m.game && seen.push(m.game));
  host.send({ type: "join-world" });
  const g = await until(() => seen.find((x) => x.status === "running"), "the world runs", 15_000);
  return { p, host, game: g };
}

test("d: 20 bad-ticket connects to /play leave all slots free and count no player; a real player still joins", async () => {
  const { p, host, game } = await runningWorld();
  const bad = await Promise.all(
    Array.from({ length: 20 }, (_, i) => upgrade(`/play/${p.partyId}${i % 2 ? `?ticket=bpt1.forged${i}.x` : ""}`, { "x-forwarded-for": "203.0.113.66" })),
  );
  for (const b of bad) b.sock.destroy();
  const codes = bad.map((b) => b.status);
  assert.ok(codes.every((c) => c === 401 || c === 429), codes.join(","));
  assert.ok(codes.filter((c) => c === 401).length <= 10 && codes.includes(429), `failed attempts are rate-limited per client: ${codes.join(",")}`);
  assert.equal(games.view(p.partyId)?.players, 0, "no player counted");
  // Another client's failures have their own budget (the limit is per client, not global).
  assert.equal((await upgrade(`/play/${p.partyId}`, { "x-forwarded-for": "203.0.113.67" })).status, 401);
  // All 16 slots are free: 16 holders of real tickets get in at once (4 per member at most).
  const url = game.url;
  assert.match(url, new RegExp(`^/play/${p.partyId}\\?ticket=bpt1\\.`));
  const tickets = [0, 1, 2, 3].map((i) => {
    const token = `seat-${i}-${p.partyId}-token-for-the-test`;
    app.store.createMemberToken(p.partyId, `m_cap${i}`, token);
    return app.store.issueTicket(p.partyId, `m_cap${i}`, token).ticket;
  });
  // A fifth connection for one member is refused, whichever of their tickets it uses.
  const extra = app.store.issueTicket(p.partyId, "m_cap0", `seat-0-${p.partyId}-token-for-the-test`, 7200).ticket;
  const held = await Promise.all(tickets.flatMap((t) => Array.from({ length: 4 }, () => upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(t)}`))));
  assert.deepEqual(held.map((h) => h.status), Array(16).fill(101));
  const fifth = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(extra)}`);
  assert.equal(fifth.status, 429, "a member's second ticket shares the cap");
  fifth.sock.destroy();
  for (const h of held) h.sock.destroy();
  await until(() => games.view(p.partyId)?.players === 0, "slots freed", 5000);
  // And a real player plays.
  const player = await Player.join(port, url, game.token);
  assert.equal(await player.bump(), 1);
  player.close();
  await host.room.leave();
});

test("i: forged, expired, unbound, revoked or another party's tickets are refused; tickets open /play only", async () => {
  const { p, host, game } = await runningWorld();
  const other = await party("Lou");
  const store = app.store;
  const mid = host.welcome!.memberId;
  // A real ticket from the route, then the bad ones.
  const issued = await postJson(base, `/parties/${p.partyId}/ticket`, {}, { authorization: `Bearer ${p.hostToken}` });
  assert.equal(issued.status, 201);
  assert.equal(issued.json.memberId, mid);
  const good = issued.json.ticket as string;
  assert.equal(store.playTicket(p.partyId, good), true);
  const src = store.tickets.verify(good, p.partyId);
  assert.ok(src.ok && src.ticket.source, "bound to the token it came from");
  const source = src.ok ? src.ticket.source : "";
  const expired = new Tickets(ticketKey(store.sqlite), () => Date.now() - 13 * 3600_000, worldSigningKey(store.sqlite)).issue(p.partyId, mid, undefined, source).ticket;
  // T-26c (spot-check of PRs 67/68, finding 4): a real ticket from the host token's source for someone other than the host.
  const hostTokenOtherMember = store.tickets.issue(p.partyId, "m_someone_else", undefined, source).ticket;
  assert.equal(store.tickets.verify(hostTokenOtherMember, p.partyId).ok, true, "signed and live: only the host binding refuses it");
  const forgedKey = new Tickets(Buffer.alloc(32, 7)).issue(p.partyId, mid, undefined, source).ticket;
  const [head, payload] = good.split(".");
  const tampered = `${head}.${Buffer.from(JSON.stringify({ p: p.partyId, m: "m_someone_else", e: 9_999_999_999, s: source })).toString("base64url")}.${good.split(".")[2]}`;
  assert.notEqual(payload, tampered.split(".")[1]);
  const otherParty = store.issueTicket(other.partyId, other.hostMemberId, other.hostToken).ticket;
  // Signed with the real key but bound to no token, or to a token that is not this member's.
  const unbound = store.tickets.issue(p.partyId, mid).ticket;
  const wrongSource = store.issueTicket(p.partyId, mid, "not-a-real-token").ticket;
  // The same signature spelt differently (base64url decoding forgives it), and a ticket that says nothing about what it opens.
  const respelt = `${good}=`;
  const noUsePayload = Buffer.from(JSON.stringify({ p: p.partyId, m: mid, e: 9_999_999_999, s: source })).toString("base64url");
  const noUse = `bpt1.${noUsePayload}.${createHmac("sha256", ticketKey(store.sqlite)).update("ticket").update("\0").update(noUsePayload).digest("base64url")}`;
  assert.equal(store.tickets.verify(noUse).ok, false);
  const bad = { expired, forgedKey, tampered, otherParty, unbound, wrongSource, respelt, noUse, hostTokenOtherMember, junk: "bpt1.x.y" };
  assert.equal(store.playTicket(p.partyId, hostTokenOtherMember), false);
  assert.equal(store.worldSeat(p.partyId, hostTokenOtherMember), undefined);
  assert.equal(store.tickets.verify(expired, p.partyId).ok, false);

  // Member routes take the member's token, never a ticket (tickets travel in URLs).
  const hostMember = host.welcome!.memberToken;
  const shotOk = await postJson(base, `/parties/${p.partyId}/callouts`, { text: "too big", screenshot: JPEG }, { authorization: `Bearer ${hostMember}` });
  assert.equal(shotOk.status, 202, JSON.stringify(shotOk.json));
  const shotUrl = new URL(shotOk.json.callout.screenshotUrl as string);

  for (const [name, t] of Object.entries({ ...bad, good })) {
    if (name !== "good") {
      const play = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(t)}`, { "x-forwarded-for": `203.0.113.${name.length}` });
      play.sock.destroy();
      assert.equal(play.status, 401, `/play with ${name}`);
    }
    const co = await postJson(base, `/parties/${p.partyId}/callouts`, { text: "x" }, { authorization: `Bearer ${t}` });
    assert.equal(co.status, 403, `call-out with ${name}`);
    const shot = await fetch(`${base}${shotUrl.pathname}`, { headers: { authorization: `Bearer ${t}` } });
    assert.equal(shot.status, 403, `screenshot with ${name}`);
    await shot.arrayBuffer();
    const mint = await postJson(base, `/parties/${p.partyId}/ticket`, {}, { authorization: `Bearer ${t}` });
    assert.equal(mint.status, 401, `ticket route with ${name}`);
    assert.equal(await joinFails(p.partyId, { memberToken: t }), 401, `room join with ${name}`);
    // The seat check every member route uses (worlds, patches, export, call-outs).
    assert.equal(store.seatOf(p.partyId, t), undefined, `seatOf with ${name}`);
  }
  assert.equal(store.playTicket(other.partyId, good), false, "no use on another party");
  // The good one opens the world.
  const ok = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(good)}`);
  ok.sock.destroy();
  assert.equal(ok.status, 101);
  assert.match(game.url, /ticket=/);

  // The world URL each member gets stays the same while players come and go (no frame reload).
  const urls: string[] = [];
  host.room.onMessage("game", (m: { game: PartyGame | null }) => m.game && urls.push(m.game.url));
  const player = await Player.join(port, game.url, game.token);
  await until(() => urls.length > 0 && games.view(p.partyId)?.players === 1, "a player-count update", 5000);
  player.close();
  await until(() => games.view(p.partyId)?.players === 0 && urls.length > 1, "another update", 5000);
  assert.deepEqual(new Set(urls), new Set([game.url]), "the same ticket URL on every update");

  // A member's ticket dies with their token (device signed out or evicted).
  const friend = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Max" })).ready();
  const fTicket = (await postJson(base, `/parties/${p.partyId}/ticket`, {}, { authorization: `Bearer ${friend.welcome!.memberToken}` })).json.ticket as string;
  assert.equal(store.playTicket(p.partyId, fTicket), true);
  const fid = friend.welcome!.memberId;
  // Max is in the world with that ticket, and has a second tab that dropped and may reconnect.
  const inWorld = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(fTicket)}`);
  assert.equal(inWorld.status, 101);
  const worldClosed = new Promise<void>((r) => (inWorld.sock.destroyed ? r() : inWorld.sock.once("close", () => r())));
  const tab2 = await (await Friend.join(ws, p.partyId, { memberToken: friend.welcome!.memberToken })).ready();
  const tab2Token = tab2.room.reconnectionToken;
  await tab2.room.leave(false);
  await new Promise((r) => setTimeout(r, 200));
  const dev = store.memberDevices(p.partyId, fid)[0]!;
  const gone = new Promise<number>((r) => friend.room.onLeave((code) => r(code)));
  assert.equal(store.revokeMemberDevice(p.partyId, fid, dev.id), true);
  assert.equal(await gone, 4401);
  await worldClosed; // the open world connection closes too
  await assert.rejects(Friend.reconnect(ws, tab2Token), "a dropped tab cannot come back on a revoked token");
  assert.equal(store.playTicket(p.partyId, fTicket), false, "revoked token, dead ticket");
  const dead = await upgrade(`/play/${p.partyId}?ticket=${encodeURIComponent(fTicket)}`, { "x-forwarded-for": "203.0.113.99" });
  dead.sock.destroy();
  assert.equal(dead.status, 401);
  await host.room.leave();
});

// ------------------------------------------------------------------ g, h

test("g: call-out screenshots: per-member upload budget and per-party quota are enforced", async () => {
  // Quota: room for 3 screenshots; upload burst: 5 per member (set in before()).
  const p = await party("Nia");
  const host = await (await Friend.join(ws, p.partyId, { hostToken: p.hostToken })).ready();
  const friend = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Oz" })).ready();
  const post = (token: string) => postJson(base, `/parties/${p.partyId}/callouts`, { text: "look", screenshot: JPEG }, { authorization: `Bearer ${token}` });
  const results: number[] = [];
  for (let i = 0; i < 4; i++) results.push((await post(friend.welcome!.memberToken)).status);
  // 3 fit the quota; the 4th is refused: nothing resolved to evict.
  assert.deepEqual(results.slice(0, 3), [202, 202, 202]);
  const full = await post(host.welcome!.memberToken);
  assert.equal(full.status, 507);
  assert.equal(full.json.code, "shots-full");
  const shots = readdirSync(join(config.gamesDir, "..", "callouts", p.partyId, "shots"));
  assert.equal(shots.length, 3, "the quota held on disk");
  // Upload budget: Oz has used 4 of 5 screenshots' worth by now.
  const more: number[] = [];
  for (let i = 0; i < 3; i++) more.push((await post(friend.welcome!.memberToken)).status);
  assert.ok(more.includes(429), `the member's upload budget runs out: ${more.join(",")}`);
  await host.room.leave();
  await friend.room.leave();
});

test("g: the quota evicts resolved call-outs oldest first, and the sweep deletes expired files", () => {
  let now = Date.UTC(2026, 11, 1);
  const root = mkdtempSync(join(tmpdir(), "bp-shots-"));
  const store = new Store(tmpDb());
  const keeper = new ShotKeeper({ store, root, quotaBytes: 300, ttlMs: 30 * 24 * 3600_000, now: () => now });
  const dir = join(root, "p1", "shots");
  mkdirSync(dir, { recursive: true });
  const put = (id: string, bytes: number) => writeFileSync(join(dir, `co_${id}.jpg`), Buffer.alloc(bytes, 1));
  const recs = (statuses: Record<string, string>) =>
    writeFileSync(
      join(root, "p1", "callouts.json"),
      JSON.stringify({ version: 1, recs: Object.entries(statuses).map(([id, status]) => ({ callout: { id: `co_${id}`, status }, shotPath: join(dir, `co_${id}.jpg`) })) }),
    );
  put("a", 100);
  put("b", 100);
  put("c", 100);
  recs({ a: "open", b: "fixed", c: "dropped" });
  keeper.sweep(); // records when b and c were resolved
  now += 1000;
  recs({ a: "open", b: "fixed", c: "dropped" });
  assert.equal(keeper.makeRoom("p1", 100), true, "room made by evicting a resolved shot");
  assert.equal(existsSync(join(dir, "co_a.jpg")), true, "an open call-out's screenshot is never evicted");
  assert.equal([existsSync(join(dir, "co_b.jpg")), existsSync(join(dir, "co_c.jpg"))].filter(Boolean).length, 1, "exactly one resolved shot went");
  assert.equal(keeper.makeRoom("p1", 250), false, "an open shot alone cannot be pushed out");

  // TTL: 30 days after resolution, the sweep deletes it; open ones and fresh orphans stay.
  put("d", 10); // an orphan: no call-out refers to it
  now += 29 * 24 * 3600_000;
  assert.deepEqual(keeper.sweep(), []);
  utimesSync(join(dir, "co_d.jpg"), new Date(now - 31 * 24 * 3600_000), new Date(now - 31 * 24 * 3600_000));
  now += 2 * 24 * 3600_000;
  const gone = keeper.sweep().sort();
  assert.ok(gone.includes("p1/co_d.jpg"), "an old orphan goes");
  assert.ok(gone.some((g) => /co_[bc]\.jpg$/.test(g)), `the resolved shot past its TTL goes: ${gone.join(", ")}`);
  assert.equal(existsSync(join(dir, "co_a.jpg")), true, "the open call-out's shot stays");
  store.close();
});

test("g: a failed call-out's screenshot stays (it can be retried); an unreadable index evicts and sweeps nothing", () => {
  let now = Date.UTC(2026, 11, 1);
  const root = mkdtempSync(join(tmpdir(), "bp-shots-"));
  const store = new Store(tmpDb());
  const keeper = new ShotKeeper({ store, root, quotaBytes: 200, ttlMs: 1000, now: () => now });
  const dir = join(root, "p1", "shots");
  mkdirSync(dir, { recursive: true });
  const old = new Date(now - 10_000);
  for (const id of ["f", "o"]) {
    writeFileSync(join(dir, `co_${id}.jpg`), Buffer.alloc(100, 1));
    utimesSync(join(dir, `co_${id}.jpg`), old, old);
  }
  const index = join(root, "p1", "callouts.json");
  writeFileSync(index, JSON.stringify({ version: 1, recs: [{ callout: { id: "co_f", status: "failed" }, shotPath: join(dir, "co_f.jpg") }] }));
  assert.equal(keeper.makeRoom("p1", 100), false, "a failed call-out is not resolved: nothing to evict");
  now += 5000;
  assert.deepEqual(keeper.sweep(), ["p1/co_o.jpg"], "only the old orphan goes");
  assert.equal(existsSync(join(dir, "co_f.jpg")), true);
  // A half-written or corrupt index: every file would look orphaned, so the party is skipped.
  writeFileSync(join(dir, "co_o.jpg"), Buffer.alloc(100, 1));
  utimesSync(join(dir, "co_o.jpg"), old, old);
  writeFileSync(index, "{ not json");
  assert.deepEqual(keeper.sweep(), []);
  assert.equal(keeper.makeRoom("p1", 100), false);
  assert.deepEqual(readdirSync(dir).sort(), ["co_f.jpg", "co_o.jpg"]);
  store.close();
});

test("h: a signed screenshot link stays the same for hours (no churn on every session message)", () => {
  let now = Date.UTC(2026, 11, 1, 0, 30);
  const store = new Store(tmpDb(), () => now);
  const url = "/callout-shots/p1/co_abcdefgh.jpg";
  const first = signShotUrl(store, url);
  now += 3 * 3600_000;
  assert.equal(signShotUrl(store, url), first, "same link 3 hours later");
  const exp = Number(new URL(first, "http://x").searchParams.get("exp"));
  const left = exp * 1000 - (now - 3 * 3600_000);
  assert.ok(left >= 24 * 3600_000 && left <= 36 * 3600_000, `24 to 36 hours left when made: ${left / 3600_000} h`);
  now += 12 * 3600_000;
  assert.notEqual(signShotUrl(store, url), first, "a new window, a new link");
  store.close();
});

test("h: a screenshot link: a non-member gets 403, a member's token or a fresh signed link works, an expired signed link fails", async () => {
  const p = await party("Pia");
  const friend = await (await Friend.join(ws, p.partyId, { inviteToken: p.inviteToken, name: "Quin" })).ready();
  const r = await postJson(base, `/parties/${p.partyId}/callouts`, { text: "odd", screenshot: JPEG }, { authorization: `Bearer ${friend.welcome!.memberToken}` });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  const url = new URL(r.json.callout.screenshotUrl as string);
  const path = url.pathname;
  assert.match(path, /^\/callout-shots\/[^/]+\/co_[A-Za-z0-9]{8,}\.jpg$/, "an unguessable id");
  const get = async (q: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}${path}${q}`, { headers });
    await res.arrayBuffer();
    return res.status;
  };
  const strangerParty = await party("Rex");
  assert.equal(await get(""), 403, "no credential");
  assert.equal(await get("", { authorization: `Bearer ${strangerParty.hostToken}` }), 403, "another party's host");
  assert.equal(await get("", { authorization: `Bearer ${friend.welcome!.memberToken}` }), 200, "a member");
  const signed = app.store.tickets.signPath(path, 60);
  assert.equal(await get(`?${signed}`), 200, "a signed link");
  const expired = new Tickets(ticketKey(app.store.sqlite), () => Date.now() - 2 * 3600_000).signPath(path, 60);
  assert.equal(await get(`?${expired}`), 403, "an expired signed link");
  const otherFile = path.replace(/co_[A-Za-z0-9]+/, "co_zzzzzzzz");
  assert.equal(await get(`?${signed}`.replace(/^/, "")), 200);
  const res = await fetch(`${base}${otherFile}?${signed}`);
  assert.equal(res.status, 403, "a signature is for one file only");
  await res.arrayBuffer();
  await friend.room.leave();
});
