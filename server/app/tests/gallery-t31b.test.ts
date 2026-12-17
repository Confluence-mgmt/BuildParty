/**
 * T-31b on the real party server: the bugs a read-only check proved on main
 * ab2fb24, each with the test that failed there.
 *
 * 1. /play/<slug>--v<n>/ follows the gallery page's rule (one canView) for
 *    private, link, public, hidden and unpublished games, logged-out, guest,
 *    owner and admin.
 * 2. Content level: a default viewer can't list or open mature games (list,
 *    page, /play); a guest's confirmed toggle or an account setting can.
 * 3. An admin takedown can't be undone by the host's republish; reports past
 *    the threshold hide the game on every route; reporters are told the real state.
 * 4. Every admin action, the gallery's admin unpublish included, adds exactly one audit row.
 * 5. Three fresh accounts from one device don't trigger auto-hide.
 * 7. A changed build file is refused (gallery and /play) and the admin is alerted.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore, LocalObjectStore } from "../../gamestore/src/index.ts";
import { madeGame } from "../../gallery/tests/fixtures.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";
import type { Config } from "../src/config.ts";

let app: PartyServer;
let config: Config;
let base = "";
let ws = "";
let games: GameStore;
let objectsDir = "";
let ana: Browser;
let dee: Browser;
let partyId = "";
let guestToken = "";
const memberTokens: string[] = [];
const friends: Friend[] = [];
const savedProxy = process.env.TRUSTED_PROXY;

function start() {
  app = createPartyServer(config, { games: null, gameStore: games });
  return app.listen();
}

before(async () => {
  // Reporters on different networks: X-Forwarded-For counts only from a trusted proxy (T-27b).
  process.env.TRUSTED_PROXY = "loopback";
  const root = mkdtempSync(join(tmpdir(), "bp-t31b-"));
  const web = join(root, "web");
  mkdirSync(web, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><html><head><title>BuildParty</title></head><body></body></html>");
  config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), webDir: web, adminIds: [], models: "fake" });
  objectsDir = join(root, "objects");
  games = new GameStore({ root: config.gamesDir, objects: new LocalObjectStore(objectsDir) });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  await start();

  const p = (await postJson(base, "/parties", { hostName: "Ana" })).json;
  partyId = p.partyId;
  friends.push(await (await Friend.join(ws, partyId, { hostToken: p.hostToken })).ready());
  for (const name of ["Ben", "Rae", "Sid", "Tia"]) {
    const f = await (await Friend.join(ws, partyId, { inviteToken: p.inviteToken, name })).ready();
    friends.push(f);
    memberTokens.push(f.welcome!.memberToken);
  }
  guestToken = memberTokens[0]!;
  for (const id of ["priv-game", "link-game", "pub-game", "hid-game", "gone-game", "mature-game", "tk-game", "rep-game", "sock-game", "bt-game"]) {
    madeGame(games, id, { playDir: config.playDir, parties: [partyId], title: id });
  }
  ana = new Browser(base);
  assert.equal((await ana.register("Ana", [{ partyId, hostToken: p.hostToken }])).status, 201);
  dee = new Browser(base);
  // Ana's account is older than the 24 h minimum, so friends who played in her party count as reporters.
  app.store.sqlite.prepare("UPDATE accounts SET created_at = created_at - ? WHERE display_name = 'Ana'").run(48 * 3600_000);
  const d = await dee.register("Dee");
  await app.close();
  config = { ...config, adminIds: [d.json.account.id] };
  await start();
  // The first request after a restart can hit a closed keep-alive socket.
  for (const b of [ana, dee]) await b.req("GET", "/auth/me").catch(() => b.req("GET", "/auth/me"));
  assert.equal((await dee.req("GET", "/auth/me")).json.account.isAdmin, true);
});

after(async () => {
  for (const f of friends) await f.room.leave().catch(() => undefined);
  await app?.close();
  if (savedProxy === undefined) delete process.env.TRUSTED_PROXY;
  else process.env.TRUSTED_PROXY = savedProxy;
});

const publish = (slug: string, body: Record<string, unknown> = {}) =>
  ana.req("POST", `/api/gallery/${slug}/publish`, { version: "bp-v2", title: slug, pitch: "A game.", tags: [], visibility: "public", ...body });

async function anon(path: string, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { headers });
  const text = await r.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: r.status, text, json, headers: r.headers };
}

/** GET with the path sent exactly as written. */
function rawStatus(path: string): Promise<number> {
  return new Promise((res, rej) => {
    const r = request({ host: "127.0.0.1", port: config.port, path, method: "GET" }, (m) => {
      m.resume();
      res(m.statusCode ?? 0);
    });
    r.on("error", rej);
    r.end();
  });
}

const auditRows = () => (app.store.sqlite.prepare("SELECT COUNT(*) AS n FROM safety_audit").get() as { n: number }).n;

type Who = "logged-out" | "guest" | "owner" | "admin";
const WHO: Who[] = ["logged-out", "guest", "owner", "admin"];
async function as(who: Who, path: string): Promise<number> {
  switch (who) {
    case "logged-out":
      return (await anon(path)).status;
    case "guest": {
      // A guest of the party that made the game: no account, the party's member token.
      const sep = path.includes("?") ? "&" : "?";
      return (await anon(`${path}${sep}party=${partyId}`, { authorization: `Bearer ${guestToken}` })).status;
    }
    case "owner":
      return (await ana.req("GET", path)).status;
    case "admin":
      return (await dee.req("GET", path)).status;
  }
}

test("1. /play follows the gallery page's rule: private, link, public, hidden and unpublished × logged-out, guest, owner, admin", async () => {
  for (const [slug, visibility] of [
    ["priv-game", "private"],
    ["link-game", "link"],
    ["pub-game", "public"],
    ["hid-game", "public"],
    ["gone-game", "public"],
  ] as const) {
    assert.equal((await publish(slug, { visibility })).status, 201, slug);
  }
  assert.equal((await dee.req("POST", "/safety/admin/games/hid-game/hide", {})).status, 200);
  assert.equal((await ana.req("POST", "/api/gallery/gone-game/unpublish", {})).status, 204);
  const k = new URL(base + (await ana.req("GET", "/api/gallery/link-game")).json.game.shareUrl).searchParams.get("k")!;

  const want: Record<string, Record<Who, number>> = {
    "priv-game": { "logged-out": 404, guest: 200, owner: 200, admin: 200 },
    "link-game": { "logged-out": 404, guest: 200, owner: 200, admin: 200 },
    [`link-game?k=${k}`]: { "logged-out": 200, guest: 200, owner: 200, admin: 200 },
    "pub-game": { "logged-out": 200, guest: 200, owner: 200, admin: 200 },
    "hid-game": { "logged-out": 404, guest: 404, owner: 200, admin: 200 },
    "gone-game": { "logged-out": 404, guest: 404, owner: 200, admin: 200 },
  };
  for (const [cell, row] of Object.entries(want)) {
    const [slug, q] = cell.split("?");
    const query = q ? `?${q}` : "";
    for (const who of WHO) {
      const play = await as(who, `/play/${slug}--v2/index.html${query}`);
      assert.equal(play, row[who], `${who} /play/${cell}`);
      // The same answer as the game page: one rule.
      assert.equal(await as(who, `/api/gallery/${slug}${query}`), row[who], `${who} page ${cell}`);
    }
  }
  // What a stranger gets is the frozen build, sandboxed.
  const r = await anon(`/play/pub-game--v2/index.html`);
  assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts/);
  // A link game's version nobody published, and its unversioned folder, stay with the party.
  mkdirSync(join(config.playDir, "link-game"), { recursive: true });
  writeFileSync(join(config.playDir, "link-game", "index.html"), "<p>work in progress</p>");
  for (const path of ["/play/link-game--v1/index.html", `/play/link-game--v1/index.html?k=${k}`, "/play/link-game/index.html", "/play/link-game/"]) {
    assert.equal(await as("logged-out", path), 404, path);
    assert.equal(await as("guest", path), 200, `guest ${path}`);
    assert.equal(await as("owner", path), 200, `owner ${path}`);
  }
  // Review fix: path tricks can't reach a folder the check didn't look at.
  for (const slug of ["priv-game", "hid-game", "gone-game"]) {
    for (const path of [`/play//${slug}--v2/index.html`, `/play/./${slug}--v2/index.html`, `/play/%2E/${slug}--v2/index.html`, `/play/${slug}--v2%2F/index.html`, `/play/x/../${slug}--v2/index.html`, `/play/${slug}%2D%2Dv2/index.html`]) {
      // Raw HTTP: fetch would tidy the path before sending it.
      assert.equal(await rawStatus(path), 404, path);
    }
  }
  // Absolute-form request targets (the router would cut the host off a rewritten URL): refused.
  for (const target of [`http://h/play/aaaaaaa/priv-game--v2/index.html`, `http://127.0.0.1:${config.port}/play/${"a".repeat(`http://127.0.0.1:${config.port}`.length - 1)}/priv-game--v2/index.html`]) {
    const st = await rawStatus(target);
    assert.ok(st === 400 || st === 404, `${target}: ${st}`);
  }
  // A game that isn't in the gallery is the party's own, as before.
  madeGame(games, "party-only", { playDir: config.playDir, parties: [partyId] });
  assert.equal(await as("logged-out", "/play/party-only--v2/index.html"), 200);
});

test("1b. a party guest without an account plays a public game's builds from a plain link, subresources too", async () => {
  // What PlaytestPanel opens: no Authorization header, no cookie.
  mkdirSync(join(config.playDir, "pub-game--v3"), { recursive: true });
  writeFileSync(join(config.playDir, "pub-game--v3", "index.html"), "<script src=game.js></script>");
  writeFileSync(join(config.playDir, "pub-game--v3", "game.js"), "1");
  for (const path of ["/play/pub-game--v3/", "/play/pub-game--v3/game.js", "/play/pub-game--v2/index.html"]) {
    const r = await anon(path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox/, path);
  }
});

test("1c. T-32a: a party guest without an account plays a private game's builds from their own ticket link; strangers and revoked links can't", async () => {
  // priv-game and link-game were published in test 1.
  const ticketOf = async (token: string, party = partyId, use = "build") => (await postJson(base, `/parties/${party}/ticket?use=${use}`, {}, { authorization: `Bearer ${token}` })).json.ticket as string;
  const t = await ticketOf(guestToken);
  // A play-link ticket is no world seat, and a world ticket opens no builds (shared links stay links).
  assert.equal(app.store.playTicket(partyId, t), false);
  const worldTicket = await ticketOf(guestToken, partyId, "world");
  assert.equal(app.store.playTicket(partyId, worldTicket), true);
  const link = (folder: string, ticket: string, rest = "index.html") => `/play/${folder}/_t/${encodeURIComponent(ticket)}/${rest}`;
  mkdirSync(join(config.playDir, "priv-game--v2"), { recursive: true });
  writeFileSync(join(config.playDir, "priv-game--v2", "game.js"), "1");
  for (const path of [link("priv-game--v2", t), link("priv-game--v2", t, "game.js"), link("link-game--v1", t), link("link-game", t, "")]) {
    const r = await anon(path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox/, path);
    assert.equal(r.headers.get("referrer-policy"), "no-referrer", path);
  }
  // The folder without a slash keeps the ticket on the redirect.
  const red = await fetch(base + `/play/priv-game--v2/_t/${encodeURIComponent(t)}`, { redirect: "manual" });
  assert.equal(red.status, 302);
  assert.equal(red.headers.get("location"), `/play/priv-game--v2/_t/${encodeURIComponent(t)}/`);
  // No ticket, someone else's party, a forged one: 404, as before.
  const other = (await postJson(base, "/parties", { hostName: "Zed" }, { "x-forwarded-for": "198.51.100.200" })).json;
  const otherTicket = await ticketOf(other.hostToken, other.partyId);
  for (const bad of [otherTicket, worldTicket, "bpt1.forged.x", `${t.slice(0, -2)}xx`]) {
    assert.equal((await anon(link("priv-game--v2", bad))).status, 404, bad.slice(0, 20));
  }
  assert.equal((await anon("/play/priv-game--v2/index.html")).status, 404);
  // Hidden and unpublished games stay closed to the party's guests (same rule as their token).
  assert.equal((await anon(link("hid-game--v2", t))).status, 404);
  // Signing the guest's device out kills its links.
  const mid = friends[4]!.welcome!.memberId;
  const phoneToken = `phone-${Date.now()}-token-for-the-test`;
  app.store.createMemberToken(partyId, mid, phoneToken, { deviceId: "d_t32a_phone_device_0001" });
  const pt = await ticketOf(phoneToken);
  assert.equal((await anon(link("priv-game--v2", pt))).status, 200);
  assert.equal(app.store.revokeMemberDevice(partyId, mid, "d_t32a_phone_device_0001"), true);
  assert.equal((await anon(link("priv-game--v2", pt))).status, 404);
});

test("1d. T-32a: style frames of a party's game: a signed Board link or a viewer the gallery lets in; nobody else", async () => {
  for (const slug of ["priv-game", "pub-game", "party-only", "hid-game"]) {
    const dir = join(config.gamesDir, slug, ".buildparty", "style-frames");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "f1.png"), "png");
  }
  const path = (slug: string) => `/game-files/${slug}/.buildparty/style-frames/f1.png`;
  const signed = (slug: string) => `${path(slug)}?sig=${app.store.tickets.signForever(path(slug))}`;
  assert.equal((await anon(path("priv-game"))).status, 404, "a private game's frame, no link");
  assert.equal((await anon(path("party-only"))).status, 404, "an unpublished game's frame, no link");
  assert.equal((await anon(signed("priv-game"))).status, 200);
  assert.equal((await anon(signed("party-only"))).status, 200);
  assert.equal((await anon(`${path("priv-game")}?sig=${app.store.tickets.signForever(path("pub-game"))}`)).status, 404, "a link is for one file");
  assert.equal((await ana.req("GET", path("priv-game"))).status, 200, "the owner");
  assert.equal((await anon(path("pub-game"))).status, 200, "a public game's frame");
  // An admin hid hid-game: its Board link stops working; its owner still sees it.
  assert.equal((await anon(signed("hid-game"))).status, 404, "a hidden game's frame, even signed");
  assert.equal((await ana.req("GET", path("hid-game"))).status, 200, "the owner");
});

test("2. content level: a default viewer can't list or open mature games; a confirmed guest toggle or an account setting can", async () => {
  assert.equal((await publish("mature-game", { contentLevel: "mature", title: "Grim" })).status, 201);
  const listed = async (b?: Browser) => {
    const r = b ? await b.req("GET", "/api/gallery?level=mature") : await anon("/api/gallery?level=mature");
    return r.json.games.map((g: { slug: string }) => g.slug).includes("mature-game");
  };
  assert.equal(await listed(), false, "?level=mature is capped at the viewer's level");
  assert.equal((await anon("/api/gallery?level=mature")).json.level, "everyone");
  const page = await anon("/api/gallery/mature-game");
  assert.equal(page.status, 403);
  assert.equal(page.json.gate, "level");
  assert.equal((await anon("/api/gallery/mature-game/recipe")).status, 403);
  assert.equal((await anon("/play/mature-game--v2/index.html")).status, 403);
  assert.equal((await anon("/games/mature-game/export?version=bp-v2")).status, 403);
  assert.ok(!(await anon("/gallery/mature-game")).text.includes("Grim"), "no unfurl either");

  // A guest raises their level for this session, with a confirm.
  const guest = new Browser(base);
  assert.equal((await guest.req("PUT", "/safety/me/level", { level: "mature" })).status, 400);
  assert.equal((await guest.req("PUT", "/safety/me/level", { level: "mature", confirm: true })).status, 200);
  assert.equal(await listed(guest), true);
  assert.equal((await guest.req("GET", "/api/gallery/mature-game")).status, 200);
  assert.equal((await guest.req("GET", "/play/mature-game--v2/index.html")).status, 200);
  // A teen setting still doesn't open mature games.
  const teen = new Browser(base);
  await teen.req("PUT", "/safety/me/level", { level: "teen", confirm: true });
  assert.equal((await teen.req("GET", "/api/gallery/mature-game")).status, 403);
  // An account's setting.
  const cy = new Browser(base);
  await cy.register("Cy");
  assert.equal((await cy.req("GET", "/api/gallery/mature-game")).status, 403);
  assert.equal((await cy.req("PUT", "/safety/me/level", { level: "mature" })).status, 200);
  assert.equal((await cy.req("GET", "/api/gallery/mature-game")).status, 200);
  assert.equal(await listed(cy), true);
});

test("3+4. an admin takedown survives the host's republish until an admin restores it; the gallery's admin unpublish writes one audit row", async () => {
  assert.equal((await publish("tk-game")).status, 201);
  let n = auditRows();
  assert.equal((await dee.req("POST", "/api/gallery/tk-game/unpublish", {})).status, 204);
  assert.equal(auditRows(), n + 1, "the gallery route's admin unpublish is audited");
  const row = app.store.sqlite.prepare("SELECT actor, action, target_id FROM safety_audit ORDER BY seq DESC LIMIT 1").get() as Record<string, string>;
  assert.deepEqual({ ...row }, { actor: (await dee.req("GET", "/auth/me")).json.account.id, action: "unpublish", target_id: "tk-game" });
  const again = await publish("tk-game");
  assert.equal(again.status, 403, JSON.stringify(again.json));
  assert.equal(again.json.reason, "taken-down");
  assert.equal((await anon("/api/gallery/tk-game")).status, 404);
  assert.equal((await anon("/play/tk-game--v2/index.html")).status, 404);
  assert.equal((await ana.req("GET", "/api/gallery/mine")).json.games.find((g: { gameId: string }) => g.gameId === "tk-game").published.takenDown, true);
  // The admin restores it; the host may publish again.
  n = auditRows();
  assert.equal((await dee.req("POST", "/safety/admin/games/tk-game/restore", {})).status, 200);
  assert.equal(auditRows(), n + 1);
  assert.equal((await publish("tk-game")).status, 201);
  assert.equal((await anon("/api/gallery/tk-game")).status, 200);
});

test("4. every admin action adds exactly one audit row", async () => {
  const cyId = "a_someone";
  const actions: [string, string][] = [
    ["POST", "/safety/admin/games/pub-game/hide"],
    ["POST", "/safety/admin/games/pub-game/restore"],
    ["POST", "/safety/admin/games/pub-game/unpublish"],
    ["POST", "/safety/admin/games/pub-game/restore"],
    ["POST", "/api/gallery/link-game/unpublish"],
    ["POST", `/safety/admin/accounts/${cyId}/ban`],
    ["POST", `/safety/admin/accounts/${cyId}/unban`],
  ];
  for (const [m, path] of actions) {
    const n = auditRows();
    const r = await dee.req(m, path, {});
    assert.ok(r.status === 200 || r.status === 204, `${path}: ${r.status}`);
    assert.equal(auditRows(), n + 1, path);
  }
  // A host's own unpublish is not an admin action.
  const n = auditRows();
  assert.equal((await publish("pub-game")).status, 201);
  assert.equal((await ana.req("POST", "/api/gallery/pub-game/unpublish", {})).status, 204);
  assert.equal(auditRows(), n);
  assert.equal((await dee.req("GET", "/safety/admin/audit/verify")).json.intact, true);
});

/** A party member's account (it has played: a seat), reporting from its own network. */
async function reporter(i: number): Promise<Browser> {
  const b = new Browser(base);
  assert.equal((await b.register(`Rep${i}`, [{ partyId, memberToken: memberTokens[i]! }])).status, 201);
  return b;
}

test("3. reports past the threshold hide the game on every route, and each reporter is told the stored state", async () => {
  assert.equal((await publish("rep-game")).status, 201);
  const g = (await anon("/api/gallery/rep-game")).json.game;
  const told: boolean[] = [];
  for (const i of [1, 2, 3]) {
    const b = await reporter(i);
    const r = await b.req("POST", "/api/gallery/rep-game/report", { reason: "hate", text: "" }, { "x-forwarded-for": `198.51.${100 + i}.20` });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    told.push(r.json.hidden);
    assert.equal(r.json.hidden, app.gallery!.store.get("rep-game")!.hidden, `reporter ${i} is told the stored state`);
  }
  assert.deepEqual(told, [false, false, true]);
  // Hidden everywhere.
  assert.equal((await anon("/api/gallery/rep-game")).status, 404);
  assert.equal((await anon("/api/gallery/rep-game/recipe")).status, 404);
  assert.ok(!(await anon("/api/gallery")).json.games.some((x: { slug: string }) => x.slug === "rep-game"));
  assert.equal((await anon(g.playUrl)).status, 404);
  assert.equal((await anon("/play/rep-game--v2/index.html")).status, 404);
  assert.equal(await as("guest", "/play/rep-game--v2/index.html"), 404);
  assert.equal((await anon(g.coverUrl)).status, 404);
  assert.equal((await anon("/games/rep-game/export?version=bp-v2")).status, 403);
  assert.equal((await new Browser(base).req("POST", "/api/gallery/rep-game/play", {})).status, 404);
  // The owner still sees it, marked hidden.
  assert.equal((await ana.req("GET", "/api/gallery/rep-game")).json.game.hidden, true);
});

test("3b. the direct report route can't probe or hide a private game", async () => {
  const b = new Browser(base);
  await b.register("Prober");
  assert.equal((await b.req("POST", "/safety/reports", { gameId: "priv-game", reason: "other", text: "" })).status, 404);
  assert.equal((await b.req("POST", "/safety/reports", { gameId: "no-such", reason: "other", text: "" })).status, 404);
  assert.equal(app.safety.store.reports("priv-game").length, 0);
});

test("5. three fresh accounts from one device don't trigger auto-hide", async () => {
  assert.equal((await publish("sock-game")).status, 201);
  const device = new Browser(base);
  for (const i of [1, 2, 3]) {
    device.cookies.delete("bp_session");
    assert.equal((await device.register(`Sock${i}`)).status, 201);
    // Even from three networks: one device, and the accounts are new and never played.
    const r = await device.req("POST", "/api/gallery/sock-game/report", { reason: "hate", text: "" }, { "x-forwarded-for": `203.0.${110 + i}.9` });
    assert.equal(r.status, 201);
    assert.equal(r.json.hidden, false);
  }
  assert.equal((await anon("/api/gallery/sock-game")).status, 200);
  assert.equal(app.safety.store.reports("sock-game", "open").length, 3, "the admin queue still has them");
});

test("7. a build file changed after publishing is refused on the gallery and /play, and the admin is alerted once", async () => {
  assert.equal((await publish("bt-game")).status, 201);
  const g = (await anon("/api/gallery/bt-game")).json.game;
  assert.equal((await anon(g.playUrl)).status, 200);
  const alerts = () => (app.store.sqlite.prepare("SELECT COUNT(*) AS n FROM safety_audit WHERE action = 'alert' AND target_id = 'bt-game'").get() as { n: number }).n;
  assert.equal(alerts(), 0);
  writeFileSync(join(objectsDir, "games", "bt-game", "builds", "bp-v2", "index.html"), "<script>steal()</script>");
  const r = await anon(g.playUrl);
  assert.equal(r.status, 503);
  assert.ok(!r.text.includes("steal"));
  assert.equal((await anon("/play/bt-game--v2/index.html")).status, 503);
  // A file that was never part of the build is refused too.
  writeFileSync(join(objectsDir, "games", "bt-game", "builds", "bp-v2", "extra.js"), "steal()");
  assert.equal((await anon(g.playUrl.replace("index.html", "extra.js"))).status, 503);
  assert.equal(alerts(), 1, "one alert, however often it is asked for");
  const queue = (await dee.req("GET", "/safety/admin/audit")).json.entries;
  assert.match(queue.find((e: { action: string }) => e.action === "alert").note, /bp-v2: index\.html .* does not match/);
});
