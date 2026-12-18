/**
 * T-29 on the real party server: publish and unpublish, the visibility matrix
 * (private, link, public seen by logged-out, guest, signed-in stranger,
 * maker, owner and admin), the recipe redaction over HTTP and in the page
 * HTML, play counting, the sandboxed build, the cover, unfurl meta tags and
 * downloads of published games.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore, LocalObjectStore } from "../../gamestore/src/index.ts";
import { assertNoSecrets, madeGame, PNG_1PX, write } from "../../gallery/tests/fixtures.ts";
import type { PublishChecks } from "../../gallery/src/index.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";
import { assetCover } from "../src/gallery.ts";
import type { Config } from "../src/config.ts";

let app: PartyServer;
let config: Config;
let base = "";
let ws = "";
let games: GameStore;
let failNext: string | undefined;
const checks: PublishChecks = {
  async run(i) {
    if (failNext && i.title.includes(failNext)) return { pass: false, issues: [{ field: "title", message: `Change "${failNext}" in the title.` }] };
    return { pass: true, issues: [] };
  },
};

// People: Ana hosts the party that made the games, Ben joined it as a guest
// and later made an account, Cy is a signed-in stranger, Dee is the admin.
let ana: Browser;
let ben: Browser;
let cy: Browser;
let dee: Browser;
let partyId = "";
let benMemberToken = "";
const friends: Friend[] = [];

function start() {
  app = createPartyServer(config, {
    games: null,
    gameStore: games,
    gallery: { checks, remixUrl: (s, v) => `/remix/${s}?version=${v}`, generateCover: assetCover({ providers: [] }) },
    // T-45: desktop builds on (a stand-in exporter: only access and links are tested here, see desktop.test.ts).
    desktop: { exporter: { desktop: async () => ({ ok: false, detail: "no Godot in this test" }) }, buildsDir: join(config.gamesDir, "..", "desktop-builds") },
  });
  return app.listen();
}

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-gallery-"));
  const web = join(root, "web");
  mkdirSync(web, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><html><head><title>BuildParty</title></head><body><div id=root></div></body></html>");
  config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), webDir: web, adminIds: [] });
  games = new GameStore({ root: config.gamesDir, objects: new LocalObjectStore(join(root, "objects")) });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  await start();

  const p = (await postJson(base, "/parties", { hostName: "Ana" })).json;
  partyId = p.partyId;
  friends.push(await (await Friend.join(ws, partyId, { hostToken: p.hostToken })).ready());
  const benSeat = await (await Friend.join(ws, partyId, { inviteToken: p.inviteToken, name: "Ben" })).ready();
  friends.push(benSeat);
  benMemberToken = benSeat.welcome!.memberToken;
  const plan = {
    version: 1,
    revision: 1,
    lanes: [{ id: "l1", name: "Caves", focus: "levels", ownerId: p.hostMemberId }],
    tasks: [{ id: "t1", laneId: "l1", title: "Torches light the cave", acceptance: ["A lit torch glows"] }],
  };
  for (const id of ["glow-caves", "link-game", "secret-game", "plain-game"]) {
    madeGame(games, id, { playDir: config.playDir, parties: [partyId], plan, title: id === "glow-caves" ? "Glow Caves" : id });
  }
  // A game nobody here made.
  madeGame(games, "other-game", { playDir: config.playDir, parties: ["p_someone_else"] });

  ana = new Browser(base);
  assert.equal((await ana.register("Ana", [{ partyId, hostToken: p.hostToken }])).status, 201);
  ben = new Browser(base);
  const benReg = await ben.register("Ben", [{ partyId, memberToken: benMemberToken }]);
  assert.equal(benReg.status, 201);
  // T-32a: claiming retires the guest token; this browser holds a new device token for the seat.
  benMemberToken = benReg.json.claimed.tokens[0].memberToken;
  cy = new Browser(base);
  await cy.register("Cy");
  dee = new Browser(base);
  const d = await dee.register("Dee");
  // Dee becomes the admin (ADMIN_ACCOUNT_IDS) after a restart; sessions survive it.
  await app.close();
  config = { ...config, adminIds: [d.json.account.id] };
  await start();
  for (const b of [ana, ben, cy, dee]) await b.req("GET", "/auth/me").catch(() => b.req("GET", "/auth/me"));
  assert.equal((await dee.req("GET", "/auth/me")).json.account.isAdmin, true);
});

after(async () => {
  for (const f of friends) await f.room.leave().catch(() => undefined);
  await app?.close();
});

const publish = (b: Browser, slug: string, body: Record<string, unknown>) =>
  b.req("POST", `/api/gallery/${slug}/publish`, { version: "bp-v2", title: "Glow Caves", pitch: "Light the caves together.", tags: ["co-op"], visibility: "public", ...body });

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

test("publish: only a host account, only a built version, checks block, then it is live with a frozen build", async () => {
  assert.equal((await anon("/api/gallery/mine")).status, 401);
  const mine = (await ana.req("GET", "/api/gallery/mine")).json;
  assert.deepEqual(mine.games.map((g: { gameId: string }) => g.gameId).sort(), ["glow-caves", "link-game", "plain-game", "secret-game"]);
  const caves = mine.games.find((g: { gameId: string }) => g.gameId === "glow-caves");
  assert.deepEqual(caves.suggested, { title: "Glow Caves", pitch: "Light the caves together before the dark eats your torches.", genre: "Platformer" });
  assert.deepEqual(caves.versions.map((v: { version: string; hasBuild: boolean }) => [v.version, v.hasBuild]), [["bp-v2", true], ["bp-v1", true]]);
  assert.deepEqual((await ben.req("GET", "/api/gallery/mine")).json.games, [], "a member who is not the host has nothing to publish");

  // Guards: no session, no CSRF, a member, a stranger, the admin (not a host), a game nobody here made.
  const fresh = new Browser(base);
  assert.equal((await publish(fresh, "glow-caves", {})).status, 401);
  assert.equal((await ana.req("POST", "/api/gallery/glow-caves/publish", { version: "bp-v2" }, { "x-csrf-token": "wrong" })).status, 403);
  assert.equal((await ana.req("POST", "/api/gallery/glow-caves/publish", { version: "bp-v2" }, { origin: "https://evil.example" })).status, 403);
  for (const b of [ben, cy, dee]) assert.equal((await publish(b, "glow-caves", {})).status, 403);
  assert.equal((await publish(ana, "other-game", {})).status, 403);
  assert.equal((await publish(ana, "no-such-game", {})).status, 404);
  assert.equal((await publish(ana, "glow-caves", { version: "bp-v9" })).status, 404);
  assert.equal((await publish(ana, "glow-caves", { visibility: "everyone" })).status, 400);
  assert.equal((await publish(ana, "glow-caves", { version: "--upload-pack=x" })).status, 400);

  // The publish checks (T-31's seam) block with their issues and nothing is published.
  failNext = "Mario";
  const blocked = await publish(ana, "glow-caves", { title: "Mario caves" });
  failNext = undefined;
  assert.equal(blocked.status, 422);
  assert.deepEqual(blocked.json.issues, [{ field: "title", message: 'Change "Mario" in the title.' }]);
  assert.equal((await anon("/api/gallery/glow-caves")).status, 404);

  // A version without a web build cannot be published.
  games.workspace("plain-game");
  games.commit("plain-game", "More");
  games.tag("plain-game", "bp-v3");
  const unbuilt = await publish(ana, "plain-game", { version: "bp-v3" });
  assert.equal(unbuilt.status, 409, JSON.stringify(unbuilt.json));

  const ok = await publish(ana, "glow-caves", { tags: ["co-op", "caves"] });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.url, "/gallery/glow-caves");
  const g = ok.json.game;
  assert.equal(g.genre, "Platformer");
  assert.equal(g.version, "bp-v2");
  assert.deepEqual(g.makers, ["Ana", "Ben"]);
  assert.equal(g.canEdit, true);
  assert.equal(g.remixUrl, "/remix/glow-caves?version=bp-v2");
  assert.match(g.coverUrl, /^\/gallery-covers\/glow-caves\/[A-Za-z0-9_-]+\.png$/, "the newest screenshot (a style frame here) is the cover");
  // The build was frozen into the object store: the party folder can change, the published build does not.
  assert.deepEqual(await games.buildFiles("glow-caves", "bp-v2"), ["index.html"]);
  writeFileSync(join(config.playDir, "glow-caves--v2", "index.html"), "changed later");
  const build = await anon(g.playUrl);
  assert.equal(build.status, 200);
  assert.match(build.text, /glow-caves v2|Glow Caves v2/);
  assert.match(build.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts/);
  assert.equal(build.headers.get("access-control-allow-origin"), "*");
  const cover = await fetch(base + g.coverUrl);
  assert.equal(cover.status, 200);
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), PNG_1PX);
  // A wrong build key or an unpublished version is a 404.
  assert.equal((await anon(g.playUrl.replace(/gallery-files\/glow-caves\/[^/]+/, "gallery-files/glow-caves/wrongkeywrongkeywrongkey"))).status, 404);
  assert.equal((await anon(g.playUrl.replace("bp-v2", "bp-v1"))).status, 404);

  // In the gallery for everyone, with a Download of exactly that version.
  const list = (await anon("/api/gallery")).json;
  assert.deepEqual(list.games.map((x: { slug: string }) => x.slug), ["glow-caves"]);
  const zip = await anon(g.downloadUrl);
  assert.equal(zip.status, 200);
  assert.equal((await anon("/games/glow-caves/export?version=bp-v1")).status, 403, "only the published version");
  // T-45: Desktop download for Windows, Linux and macOS (unsigned), same rule as the project download.
  assert.deepEqual(
    g.desktopDownloads.map((d: { platform: string; unsigned: boolean }) => [d.platform, d.unsigned]),
    [["windows", false], ["linux", false], ["macos", true]],
  );
  assert.equal((await anon(g.desktopDownloads[1].url)).status, 202, "anyone may start the public version's desktop build");
  assert.equal((await anon("/games/glow-caves/desktop/linux?version=bp-v1")).status, 403, "only the published version");
});

test("visibility matrix: private, link and public for logged-out, guest, stranger, maker, owner and admin", async () => {
  assert.equal((await publish(ana, "link-game", { title: "Link game", visibility: "link" })).status, 201);
  assert.equal((await publish(ana, "secret-game", { title: "Secret game", visibility: "private" })).status, 201);
  const linkKey = new URL(base + (await ana.req("GET", "/api/gallery/link-game")).json.game.shareUrl).searchParams.get("k")!;
  assert.ok(linkKey.length >= 20);

  type Who = "logged-out" | "guest" | "stranger" | "maker" | "owner" | "admin";
  const as = async (who: Who, path: string) => {
    switch (who) {
      case "logged-out":
        return (await anon(path)).status;
      case "guest": {
        // A guest of the party that made the game: no account, the party's member token.
        const sep = path.includes("?") ? "&" : "?";
        return (await anon(`${path}${sep}party=${partyId}`, { authorization: `Bearer ${benMemberToken}` })).status;
      }
      case "stranger":
        return (await cy.req("GET", path)).status;
      case "maker":
        return (await ben.req("GET", path)).status;
      case "owner":
        return (await ana.req("GET", path)).status;
      case "admin":
        return (await dee.req("GET", path)).status;
    }
  };
  const everyone: Who[] = ["logged-out", "guest", "stranger", "maker", "owner", "admin"];
  const expect: Record<string, Record<Who, number>> = {
    "/api/gallery/glow-caves": { "logged-out": 200, guest: 200, stranger: 200, maker: 200, owner: 200, admin: 200 },
    "/api/gallery/link-game": { "logged-out": 404, guest: 200, stranger: 404, maker: 200, owner: 200, admin: 200 },
    [`/api/gallery/link-game?k=${linkKey}`]: { "logged-out": 200, guest: 200, stranger: 200, maker: 200, owner: 200, admin: 200 },
    "/api/gallery/link-game?k=wrong": { "logged-out": 404, guest: 200, stranger: 404, maker: 200, owner: 200, admin: 200 },
    "/api/gallery/secret-game": { "logged-out": 404, guest: 200, stranger: 404, maker: 200, owner: 200, admin: 200 },
    [`/api/gallery/secret-game?k=${linkKey}`]: { "logged-out": 404, guest: 200, stranger: 404, maker: 200, owner: 200, admin: 200 },
  };
  for (const [path, want] of Object.entries(expect)) {
    for (const who of everyone) assert.equal(await as(who, path), want[who], `${who} GET ${path}`);
    // The recipe follows the page.
    const r = path.replace(/^(\/api\/gallery\/[^/?]+)/, "$1/recipe");
    for (const who of everyone) assert.equal(await as(who, r), want[who], `${who} GET ${r}`);
  }
  // A guest token of another party, or a guest token without its party, sees nothing private.
  assert.equal((await anon(`/api/gallery/secret-game?party=p_someone_else`, { authorization: `Bearer ${benMemberToken}` })).status, 404);
  assert.equal((await anon(`/api/gallery/secret-game`, { authorization: `Bearer ${benMemberToken}` })).status, 404);
  // Only public games are listed, for anyone.
  for (const b of [cy, ana, dee]) assert.deepEqual((await b.req("GET", "/api/gallery")).json.games.map((x: { slug: string }) => x.slug), ["glow-caves"]);
  // Owner-only fields.
  assert.equal((await cy.req("GET", "/api/gallery/glow-caves")).json.game.shareUrl, undefined);
  assert.equal((await cy.req("GET", "/api/gallery/glow-caves")).json.game.canEdit, false);
  // Downloads: public yes, link only with the key, private never (party tokens still work, T-28).
  assert.equal((await anon(`/games/link-game/export?version=bp-v2`)).status, 403);
  assert.equal((await anon(`/games/link-game/export?version=bp-v2&k=${linkKey}`)).status, 200);
  assert.equal((await anon(`/games/secret-game/export?version=bp-v2`)).status, 403);
  // A private game has no Remix button and no Download link.
  assert.equal((await ana.req("GET", "/api/gallery/secret-game")).json.game.downloadUrl, undefined);
  assert.equal((await ana.req("GET", "/api/gallery/secret-game")).json.game.desktopDownloads, undefined);
  assert.equal((await anon(`/games/link-game/desktop/windows?version=bp-v2`)).status, 403);
  assert.equal((await anon(`/games/secret-game/desktop/windows?version=bp-v2`)).status, 403);
  assert.equal((await ana.req("GET", "/api/gallery/secret-game")).json.game.remixUrl, undefined);
  // T-30: only public games can be remixed (a link game's slug can be guessed), so a link game has no Remix button either.
  assert.equal((await ana.req("GET", "/api/gallery/link-game")).json.game.remixUrl, undefined);

  // Owner switches visibility; hidden (T-31) shows only to owner and admin.
  assert.equal((await ana.req("POST", "/api/gallery/secret-game/visibility", { visibility: "public" })).status, 200);
  assert.equal((await anon("/api/gallery/secret-game")).status, 200);
  assert.equal((await ben.req("POST", "/api/gallery/secret-game/visibility", { visibility: "private" })).status, 403);
  app.gallery!.control.setHidden("secret-game", true);
  for (const who of everyone) assert.equal(await as(who, "/api/gallery/secret-game"), who === "owner" || who === "admin" ? 200 : 404, `hidden, ${who}`);
  assert.ok(!(await anon("/api/gallery")).json.games.some((x: { slug: string }) => x.slug === "secret-game"));
  assert.deepEqual(app.gallery!.control.describe("secret-game")!.title, "Secret game");
  assert.equal(app.gallery!.control.describe("secret-game")!.ownerAccountIds.length, 1);
  app.gallery!.control.setHidden("secret-game", false);
});

test("redaction: no recipe, page or HTML response shows chat, keys, tokens or emails", async () => {
  const recipe = await anon("/api/gallery/glow-caves/recipe");
  assert.equal(recipe.status, 200);
  assertNoSecrets(recipe.text, "GET recipe");
  const r = recipe.json.recipe;
  assert.match(r.gameSoul, /^# Glow Caves/);
  assert.deepEqual(r.lanes, [{ name: "Caves", focus: "levels", owner: "Ana", tasks: [{ title: "Torches light the cave", acceptance: ["A lit torch glows"] }] }]);
  assert.equal(r.styleFrames[0].name, "frame-1.png");
  const frame = await fetch(base + r.styleFrames[0].url);
  assert.equal(frame.status, 200);
  assert.equal(frame.headers.get("content-type"), "image/png");
  assertNoSecrets((await anon("/api/gallery/glow-caves")).text, "GET page");
  assertNoSecrets((await anon("/api/gallery")).text, "GET list");
  assertNoSecrets((await anon("/gallery/glow-caves")).text, "page HTML");
  // The owner sees the same recipe (it was redacted when it was frozen).
  assertNoSecrets((await ana.req("GET", "/api/gallery/glow-caves/recipe")).headers.get("x") ?? JSON.stringify((await ana.req("GET", "/api/gallery/glow-caves/recipe")).json), "owner recipe");
});

test("unfurl meta, plays once per viewer per day, gallery search and sorts", async () => {
  const html = await anon("/gallery/glow-caves");
  assert.equal(html.status, 200);
  assert.match(html.text, /<title>Glow Caves on BuildParty<\/title>/);
  assert.match(html.text, /<meta property="og:description" content="Light the caves together\.">/);
  assert.match(html.text, new RegExp(`<meta property="og:image" content="${base.replace(/[.]/g, "\\.")}/gallery-covers/glow-caves/[A-Za-z0-9_-]+\\.png">`));
  const hidden = await anon("/gallery/secret-game-nope");
  assert.equal(hidden.status, 404);
  assert.match(hidden.text, /<title>BuildParty games<\/title>/);
  const linkHtml = await anon("/gallery/link-game");
  assert.ok(!linkHtml.text.includes("Link game"), "a link game without its key does not unfurl");

  // Plays: once per viewer (cookie) per day.
  const viewer = new Browser(base);
  assert.equal((await viewer.req("POST", "/api/gallery/glow-caves/play", {})).json.counted, true);
  assert.equal((await viewer.req("POST", "/api/gallery/glow-caves/play", {})).json.counted, false);
  const other = new Browser(base);
  const second = await other.req("POST", "/api/gallery/glow-caves/play", {});
  assert.equal(second.json.counted, true);
  assert.equal(second.json.plays, 2);
  assert.equal((await other.req("POST", "/api/gallery/link-game/play", {})).status, 404, "a link game needs its key");

  // Search and sorts over public games.
  assert.equal((await publish(ana, "plain-game", { title: "Rocket Rally", pitch: "Race rockets.", version: "bp-v2" })).status, 201);
  const q = (await anon("/api/gallery?q=rocket")).json;
  assert.deepEqual(q.games.map((x: { slug: string }) => x.slug), ["plain-game"]);
  assert.deepEqual((await anon("/api/gallery?sort=plays")).json.games.map((x: { slug: string }) => x.slug).slice(0, 1), ["glow-caves"]);
  assert.deepEqual((await anon("/api/gallery?genre=platformer&level=mature")).json.games.length, 3);
  assert.deepEqual((await anon("/api/gallery?genre=arena")).json.games, []);
  // Remixes are counted from the store (T-30 makes remixes from a tag).
  games.create("caves-remix", { fromTag: { gameId: "glow-caves", version: "bp-v2" } });
  const remixed = (await anon("/api/gallery?sort=remixes")).json.games;
  // (the count is cached up to 30 s; a fresh server or a publish refreshes it)
  assert.ok(remixed.length >= 2);
});

test("unpublish: gone for everyone but the host, then publish again; a remix keeps its credit as 'original removed'", async () => {
  games.create("caves-remix-2", { fromTag: { gameId: "link-game", version: "bp-v2" } });
  games.addParty("caves-remix-2", partyId);
  mkdirSync(join(config.playDir, "caves-remix-2--v1"), { recursive: true });
  writeFileSync(join(config.playDir, "caves-remix-2--v1", "index.html"), "<p>remix</p>");
  games.tag("caves-remix-2", "bp-v1");
  assert.equal((await publish(ana, "caves-remix-2", { version: "bp-v1", title: "Caves remix" })).status, 201);
  let credits = (await anon("/api/gallery/caves-remix-2")).json.game.credits;
  assert.deepEqual(credits.map((c: { gameId: string; status: string; title: string }) => [c.gameId, c.status, c.title]), [["link-game", "ok", "a friends' game"]], "a link-only original's title stays private");
  assert.equal(credits[0].url, undefined);

  assert.equal((await ben.req("POST", "/api/gallery/link-game/unpublish", {})).status, 403);
  assert.equal((await cy.req("POST", "/api/gallery/link-game/unpublish", {})).status, 403);
  assert.equal((await ana.req("POST", "/api/gallery/link-game/unpublish", {})).status, 204);
  const k = new URL(base + (await ana.req("GET", "/api/gallery/link-game")).json.game.shareUrl).searchParams.get("k");
  assert.equal((await anon(`/api/gallery/link-game?k=${k}`)).status, 404);
  assert.equal((await ben.req("GET", "/api/gallery/link-game")).status, 404, "makers too");
  assert.equal((await ana.req("GET", "/api/gallery/link-game")).json.game.unpublished, true);
  assert.equal((await anon(`/games/link-game/export?version=bp-v2&k=${k}`)).status, 403);
  credits = (await anon("/api/gallery/caves-remix-2")).json.game.credits;
  assert.deepEqual(credits.map((c: { status: string; title: string }) => [c.status, c.title]), [["removed", "a friends' game"]]);
  assert.equal((await ana.req("GET", "/api/gallery/mine")).json.games.find((x: { gameId: string }) => x.gameId === "link-game").published.live, false);

  // The admin can unpublish too; the host publishes again.
  assert.equal((await dee.req("POST", "/api/gallery/plain-game/unpublish", {})).status, 204);
  assert.equal((await publish(ana, "link-game", { title: "Link game", visibility: "link" })).status, 201);
  assert.equal((await anon(`/api/gallery/link-game?k=${k}`)).status, 200, "the link key survives a republish");
});

test("a playtest freeze also stores that version's build in the game store (T-28 follow-up)", async () => {
  const { storedPreview } = await import("../src/agents.ts");
  const { LocalPreview } = await import("../../agents/feedback/src/index.ts");
  madeGame(games, "freeze-game", { parties: [partyId] });
  mkdirSync(join(config.playDir, "freeze-game"), { recursive: true });
  writeFileSync(join(config.playDir, "freeze-game", "index.html"), "<p>v3</p>");
  const logs: string[] = [];
  const preview = storedPreview(new LocalPreview(config.playDir), games, config.playDir, (l) => logs.push(l));
  const r = await preview.deploy({ gameDir: games.workspaceDir("freeze-game"), slug: "freeze-game", version: 3, buildId: "b3" });
  assert.equal(r.playUrl, "/play/freeze-game--v3/");
  assert.deepEqual(await games.buildFiles("freeze-game", "bp-v3"), ["index.html"]);
  assert.equal((await games.buildFile("freeze-game", "bp-v3", "index.html"))!.toString(), "<p>v3</p>");
  // No store game (an old party folder): the playtest still deploys, nothing is stored.
  mkdirSync(join(config.playDir, "loose-game"), { recursive: true });
  writeFileSync(join(config.playDir, "loose-game", "index.html"), "x");
  await preview.deploy({ gameDir: "/nowhere", slug: "loose-game", version: 1, buildId: "b1" });
  assert.deepEqual(logs, []);
});

test("a new cover through the asset router (keyless placeholder), then keep it on a republish", async () => {
  const r = await publish(ana, "glow-caves", { cover: "generate" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const png = Buffer.from(await (await fetch(base + r.json.game.coverUrl)).arrayBuffer());
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  const again = await publish(ana, "glow-caves", { cover: "keep" });
  assert.equal(again.json.game.coverUrl, r.json.game.coverUrl);
});

/** Every file of a zip, unpacked, as text. */
function unzipText(zip: Buffer): Map<string, string> {
  const d = mkdtempSync(join(tmpdir(), "bp-gallery-zip-"));
  writeFileSync(join(d, "x.zip"), zip);
  const out = join(d, "out");
  assert.equal(spawnSync("unzip", ["-q", join(d, "x.zip"), "-d", out]).status, 0);
  const files = new Map<string, string>();
  const walk = (dir: string, rel: string) => {
    for (const f of readdirSync(dir)) {
      const full = join(dir, f);
      if (statSync(full).isDirectory()) walk(full, `${rel}${f}/`);
      else files.set(`${rel}${f}`, readFileSync(full, "utf8"));
    }
  };
  walk(out, "");
  return files;
}

test("downloads: a public download has the recipe scrubbed, the party's own export keeps it", async () => {
  const g = (await anon("/api/gallery/glow-caves")).json.game;
  const pub = await fetch(base + g.downloadUrl);
  assert.equal(pub.status, 200);
  const files = unzipText(Buffer.from(await pub.arrayBuffer()));
  assert.ok(files.has("project.godot") || [...files.keys()].some((f) => f.endsWith("project.godot")), [...files.keys()].join(","));
  const soul = [...files].find(([f]) => f.endsWith("recipe/GameSoul.md"));
  assert.ok(soul, "the recipe is in the download");
  assert.match(soul![1], /^# Glow Caves/);
  for (const [f, text] of files) assertNoSecrets(text, `public download ${f}`);
  // The party that made it gets its own files back unchanged (T-28).
  const own = await fetch(`${base}/games/glow-caves/export?version=bp-v2&party=${partyId}`, { headers: { authorization: `Bearer ${benMemberToken}` } });
  assert.equal(own.status, 200);
  const ownSoul = [...unzipText(Buffer.from(await own.arrayBuffer()))].find(([f]) => f.endsWith("recipe/GameSoul.md"))!;
  assert.match(ownSoul[1], /sk-ant-api03-PLANTED/);
});

test("publish refuses a version whose project files hold a secret key", async () => {
  madeGame(games, "keyed-game", { playDir: config.playDir, parties: [partyId] });
  write(games.workspaceDir("keyed-game"), "player.gd", "extends Node2D\nconst KEY = \"sk-ant-api03-PLANTEDsecretKEY1234567890abcdef\"\n");
  games.commit("keyed-game", "Oops, a key");
  games.tag("keyed-game", "bp-v3");
  write(config.playDir, "keyed-game--v3/index.html", "<p>v3</p>");
  const r = await publish(ana, "keyed-game", { version: "bp-v3", title: "Keyed" });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.deepEqual(r.json.issues.map((i: { field: string }) => i.field), ["player.gd"]);
  assertNoSecrets(JSON.stringify(r.json), "publish refusal");
  assert.equal((await anon("/api/gallery/keyed-game")).status, 404);
  // The version before the key is fine.
  assert.equal((await publish(ana, "keyed-game", { version: "bp-v2", title: "Keyed" })).status, 201);
});

test("builds, style frames and covers follow visibility, hiding and unpublishing; party builds of a published game are sandboxed", async () => {
  madeGame(games, "rot-game", { playDir: config.playDir, parties: [partyId] });
  assert.equal((await publish(ana, "rot-game", { title: "Rot game" })).status, 201);
  const urls = async () => {
    const g = (await ana.req("GET", "/api/gallery/rot-game")).json.game;
    const r = (await ana.req("GET", "/api/gallery/rot-game/recipe")).json.recipe;
    return { play: g.playUrl as string, cover: g.coverUrl as string, frame: r.styleFrames[0].url as string };
  };
  const status = async (path: string, b?: Browser) => (b ? (await b.req("GET", path)).status : (await anon(path)).status);
  const pub = await urls();
  for (const u of Object.values(pub)) assert.equal(await status(u), 200, u);

  // The party's own /play folders of a published game run sandboxed too.
  for (const folder of ["rot-game--v2", "rot-game--v1"]) {
    const r = await anon(`/play/${folder}/index.html`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts/, folder);
    // Sandboxed means an opaque origin: the build's own .wasm/.pck fetches need CORS.
    assert.equal(r.headers.get("access-control-allow-origin"), "*", folder);
    assert.equal(r.headers.get("cross-origin-resource-policy"), "cross-origin", folder);
  }

  // Narrowing to private: the old build and frame URLs stop working, the cover needs a maker.
  assert.equal((await ana.req("POST", "/api/gallery/rot-game/visibility", { visibility: "private" })).status, 200);
  const priv = await urls();
  assert.notEqual(priv.play, pub.play);
  assert.equal(await status(pub.play), 404);
  assert.equal(await status(pub.frame), 404);
  assert.equal(await status(priv.play), 200, "the new key works for whoever the page gives it to");
  assert.equal(await status(priv.cover), 404);
  assert.equal(await status(priv.cover, cy), 404);
  assert.equal(await status(priv.cover, ben), 200);
  assert.match((await ana.req("GET", priv.cover)).headers.get("cache-control") ?? "", /private/);

  // Hidden: nothing for anyone but the owner and admin, even with a current URL.
  assert.equal((await ana.req("POST", "/api/gallery/rot-game/visibility", { visibility: "public" })).status, 200);
  const before = await urls();
  app.gallery!.control.setHidden("rot-game", true);
  assert.equal(await status(before.play), 404);
  assert.equal(await status(before.frame), 404);
  assert.equal(await status(before.cover), 404);
  assert.equal(await status(before.cover, ben), 404);
  assert.equal(await status(before.cover, ana), 200);
  assert.equal(await status(before.cover, dee), 200);
  app.gallery!.control.setHidden("rot-game", false);

  // Unpublished: the same.
  const live = await urls();
  assert.equal(await status(live.play), 200);
  assert.equal((await ana.req("POST", "/api/gallery/rot-game/unpublish", {})).status, 204);
  assert.equal(await status(live.play), 404);
  assert.equal(await status(live.cover), 404);
  assert.equal(await status(live.cover, ana), 200);
});

test("plays: one per account even without the viewer cookie, and a cap per address per game per day", async () => {
  madeGame(games, "cap-game", { playDir: config.playDir, parties: [partyId] });
  assert.equal((await publish(ana, "cap-game", { title: "Cap game" })).status, 201);
  assert.equal((await cy.req("POST", "/api/gallery/cap-game/play", {})).json.counted, true);
  cy.cookies.delete("bp_viewer");
  assert.equal((await cy.req("POST", "/api/gallery/cap-game/play", {})).json.counted, false, "the same account");
  let plays = 1;
  for (let i = 0; i < 19; i++) {
    const r = await new Browser(base).req("POST", "/api/gallery/cap-game/play", {});
    assert.equal(r.json.counted, true, `viewer ${i}`);
    plays = r.json.plays;
  }
  assert.equal(plays, 20);
  const over = await new Browser(base).req("POST", "/api/gallery/cap-game/play", {});
  assert.deepEqual(over.json, { counted: false, plays: 20 }, "a 21st cookie from the same address is not counted");
  // Another game from the same address still counts.
  madeGame(games, "cap-game-2", { playDir: config.playDir, parties: [partyId] });
  assert.equal((await publish(ana, "cap-game-2", { title: "Cap game two" })).status, 201);
  assert.equal((await new Browser(base).req("POST", "/api/gallery/cap-game-2/play", {})).json.counted, true);
});

test("T-31 wiring: the game page's Report goes to publish safety, and moderation hides through the gallery", async () => {
  assert.equal((await anon("/api/gallery/glow-caves")).json.game.canReport, true);
  const fresh = new Browser(base);
  assert.equal((await fresh.req("POST", "/api/gallery/glow-caves/report", { reason: "copyright", text: "x" })).status, 401);
  assert.equal((await cy.req("POST", "/api/gallery/glow-caves/report", { reason: "Hateful", text: "" })).status, 400);
  const r = await cy.req("POST", "/api/gallery/glow-caves/report", { reason: "copyright", text: "looks like a brand" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.hidden, false);
  assert.equal((await cy.req("POST", "/api/gallery/secret-game-nope/report", { reason: "other" })).status, 404);
  // The admin queue names the game from the gallery, and hiding it there takes it out of the gallery.
  const queue = (await dee.req("GET", "/safety/admin/queue")).json;
  assert.equal(queue.games.find((g: { gameId: string }) => g.gameId === "glow-caves")?.title, "Glow Caves");
  assert.equal((await dee.req("POST", "/safety/admin/games/glow-caves/hide", {})).status, 200);
  assert.equal((await anon("/api/gallery/glow-caves")).status, 404);
  assert.equal((await dee.req("POST", "/safety/admin/games/glow-caves/restore", {})).status, 200);
  assert.equal((await anon("/api/gallery/glow-caves")).status, 200);
});

test("UI-6: cards carry the kit family, multiplayer, '% loved' from enough fun ratings, and 'friends played' for accounts only", async () => {
  madeGame(games, "friends-game", { playDir: config.playDir, parties: [partyId], title: "Friends game" });
  // T-16 playtest notes: 5 fun ratings (one note without an answer does not count).
  write(join(config.gamesDir, "..", "playtests"), "friends-game.json", JSON.stringify({ versions: [{ n: 1, notes: [{ fun: 5 }, { fun: 4 }, { fun: 4 }, {}] }, { n: 2, notes: [{ fun: 2 }, { fun: 5 }] }] }));
  assert.equal((await publish(ana, "friends-game", { title: "Friends game" })).status, 201);
  // Ben shares Ana's party (an account since T-27's claim), Cy is a stranger, a guest has only a cookie.
  assert.equal((await ben.req("POST", "/api/gallery/friends-game/play", {})).json.counted, true);
  assert.equal((await cy.req("POST", "/api/gallery/friends-game/play", {})).json.counted, true);
  assert.equal((await new Browser(base).req("POST", "/api/gallery/friends-game/play", {})).json.counted, true);
  type Card = { slug: string; kit?: string; multiplayer: boolean; loved?: number; ratings: number; friendsPlayed?: number };
  const find = (list: { games: Card[] }) => list.games.find((g) => g.slug === "friends-game");

  const seenByAna = find((await ana.req("GET", "/api/gallery")).json)!;
  assert.equal(seenByAna.kit, "platformer", "GameSoul's mp-platformer kit");
  assert.equal(seenByAna.multiplayer, true);
  assert.equal(seenByAna.ratings, 5);
  assert.equal(seenByAna.loved, 80);
  assert.equal(seenByAna.friendsPlayed, 1, "Ben; not Cy, not the guest, not Ana herself");
  assert.equal(find((await cy.req("GET", "/api/gallery")).json)!.friendsPlayed, undefined, "Cy shares no party with anyone");
  const anonCard = find((await anon("/api/gallery")).json)!;
  assert.equal("friendsPlayed" in anonCard, false, "guests never get friends counts");
  assert.equal(anonCard.loved, 80);
  // A game with fewer ratings shows no score.
  const cap = (await anon("/api/gallery")).json.games.find((g: Card) => g.slug === "cap-game") as Card;
  assert.equal(cap.loved, undefined);
  assert.equal(cap.ratings, 0);

  // The kit filter chips.
  assert.ok((await anon("/api/gallery?kit=platformer")).json.games.some((g: Card) => g.slug === "friends-game"));
  assert.deepEqual((await anon("/api/gallery?kit=racing")).json.games, []);
  assert.ok((await anon("/api/gallery?kit=nonsense")).json.games.length >= 2, "an unknown kit is no filter");

  // Friends counts never list a game the viewer can't see: unpublished games drop out of the list.
  assert.equal((await ana.req("POST", "/api/gallery/friends-game/unpublish", {})).status, 204);
  assert.equal(find((await ana.req("GET", "/api/gallery")).json), undefined);
});

test("UI-6: friends' plays never surface a link-only, private, hidden or above-level game", async () => {
  const shut = { link: "fp-link", private: "fp-private", hidden: "fp-hidden", teen: "fp-teen" };
  for (const id of Object.values(shut)) madeGame(games, id, { playDir: config.playDir, parties: [partyId], title: id });
  assert.equal((await publish(ana, shut.link, { title: "FP link", visibility: "link" })).status, 201);
  assert.equal((await publish(ana, shut.private, { title: "FP private", visibility: "private" })).status, 201);
  assert.equal((await publish(ana, shut.hidden, { title: "FP hidden" })).status, 201);
  assert.equal((await publish(ana, shut.teen, { title: "FP teen", contentLevel: "teen" })).status, 201);
  // Ben (Ana's party friend, a maker, so he can open all of them) plays each one.
  const linkKey = new URL((await ana.req("GET", `/api/gallery/${shut.link}`)).json.game.shareUrl, base).searchParams.get("k");
  assert.equal((await ben.req("POST", `/api/gallery/${shut.link}/play?k=${linkKey}`, {})).json.counted, true);
  assert.equal((await ben.req("POST", `/api/gallery/${shut.private}/play`, {})).json.counted, true);
  assert.equal((await ben.req("POST", `/api/gallery/${shut.hidden}/play`, {})).json.counted, true);
  assert.equal((await ben.req("POST", `/api/gallery/${shut.teen}/play`, {})).json.counted, true);
  assert.equal((await dee.req("POST", `/safety/admin/games/${shut.hidden}/hide`, {})).status, 200);
  // Ana's own level is everyone: asking for mature is capped by the server (T-31b).
  for (const path of ["/api/gallery", "/api/gallery?level=mature", "/api/gallery?sort=plays", "/api/gallery?kit=platformer"]) {
    const slugs = (await ana.req("GET", path)).json.games.map((g: { slug: string }) => g.slug);
    for (const id of Object.values(shut)) assert.ok(!slugs.includes(id), `${path} lists ${id}`);
  }
  // The game page itself never carries friends' plays.
  assert.equal("friendsPlayed" in (await ana.req("GET", `/api/gallery/${shut.link}?k=${linkKey}`)).json.game, false);
});
