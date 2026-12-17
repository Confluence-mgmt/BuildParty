/**
 * T-52b on the real party server: a friend uploads an asset they own
 * (POST /parties/:id/assets/uploads), it lands in the game as class C, and
 * then the gallery refuses to publish that version with a friendly reason
 * (even with publish checks that pass everything). A version with a CC-BY
 * library asset publishes, and its page carries the required credit line.
 * Auth, game ownership, the per-member limit and the T-41 body cap hold.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore, LocalObjectStore } from "../../gamestore/src/index.ts";
import { madeGame, write } from "../../gallery/tests/fixtures.ts";
import type { PublishChecks } from "../../gallery/src/index.ts";
import { Browser } from "../../auth/tests/helpers.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";
import type { Config } from "../src/config.ts";

let app: PartyServer;
let config: Config;
let base = "";
let games: GameStore;
let partyId = "";
let hostToken = "";
let benToken = "";
let ana: Browser;
const friends: Friend[] = [];
// Passes everything: the licence check must hold without T-31's checks.
const checks: PublishChecks = { run: async () => ({ pass: true, issues: [] }) };

function png(seed: number): Buffer {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(seed, 28);
  return b;
}

const ROCK = '"rock" by Sam Painter, https://example.org/rock, CC-BY-4.0';

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-uploads-app-"));
  const web = join(root, "web");
  mkdirSync(web, { recursive: true });
  writeFileSync(join(web, "index.html"), "<!doctype html><html><head><title>BuildParty</title></head><body></body></html>");
  config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), webDir: web, adminIds: [] });
  games = new GameStore({ root: config.gamesDir, objects: new LocalObjectStore(join(root, "objects")) });
  base = `http://127.0.0.1:${config.port}`;
  app = createPartyServer(config, { games: null, gameStore: games, gallery: { checks } });
  await app.listen();
  const p = (await postJson(base, "/parties", { hostName: "Ana" })).json;
  partyId = p.partyId;
  hostToken = p.hostToken;
  friends.push(await (await Friend.join(`ws://127.0.0.1:${config.port}`, partyId, { hostToken })).ready());
  const ben = await (await Friend.join(`ws://127.0.0.1:${config.port}`, partyId, { inviteToken: p.inviteToken, name: "Ben" })).ready();
  friends.push(ben);
  benToken = ben.welcome!.memberToken;
  for (const id of ["knight-quest", "rock-garden"]) madeGame(games, id, { playDir: config.playDir, parties: [partyId], title: id });
  madeGame(games, "not-ours", { playDir: config.playDir, parties: ["p_other"] });
  ana = new Browser(base);
  assert.equal((await ana.register("Ana", [{ partyId, hostToken }])).status, 201);
});

after(async () => {
  for (const f of friends) await f.room.leave().catch(() => undefined);
  await app?.close();
});

const upload = (q: string, body: Buffer, token = benToken) =>
  fetch(`${base}/parties/${partyId}/assets/uploads?${q}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(body) }).then(async (r) => ({ status: r.status, json: (await r.json().catch(() => ({}))) as any }));

const publish = (slug: string, version: string) =>
  ana.req("POST", `/api/gallery/${slug}/publish`, { version, title: slug === "rock-garden" ? "Rock Garden" : "Knight Quest", pitch: "A game.", tags: [], visibility: "private" });

test("an upload is imported as class C, and then publishing that version is refused with a friendly reason", async () => {
  const r = await upload("game=knight-quest&name=My%20Knight.png&owned=yes", png(1));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.upload.file, "assets/uploads/my-knight.png");
  assert.equal(r.json.upload.licenceClass, "C");
  assert.equal(r.json.upload.author, "Ben");
  assert.match(r.json.notice, /stays private: it can't be published to the gallery or remixed/);
  const ws = games.workspace("knight-quest");
  assert.ok(existsSync(join(ws, "assets/uploads/my-knight.png.import")));

  const state = await fetch(`${base}/parties/${partyId}/assets/uploads?game=knight-quest`, { headers: { authorization: `Bearer ${hostToken}` } }).then((x) => x.json() as Promise<any>);
  assert.equal(state.privateOnly, true);
  assert.equal(state.uploads.length, 1);

  games.commit("knight-quest", "Ben's knight");
  games.tag("knight-quest", "bp-v3");
  write(config.playDir, "knight-quest--v3/index.html", "<!doctype html><html><body>v3</body></html>");
  // Private visibility too: a private gallery entry could be switched to public later without a check.
  const refused = await publish("knight-quest", "bp-v3");
  assert.equal(refused.status, 422, JSON.stringify(refused.json));
  const issue = refused.json.issues[0];
  assert.equal(issue.category, "licence");
  assert.equal(issue.field, "assets/uploads/my-knight.png");
  assert.match(issue.message, /"my-knight\.png" is an asset a friend uploaded .* private only: it can't go in the gallery or into remixes\. Swap it for a free library asset .*keep the game private/);
  assert.equal((await ana.req("GET", "/api/gallery/knight-quest")).status, 404, "nothing was published");
  // The version from before the upload still publishes.
  assert.equal((await publish("knight-quest", "bp-v2")).status, 201);
});

test("a CC-BY library asset publishes and its page carries the required credit line", async () => {
  const ws = games.workspace("rock-garden");
  write(ws, "assets/library/community/rocks/rock.png", png(7));
  write(
    ws,
    ".buildparty/assets.json",
    JSON.stringify({
      version: 1,
      assets: [],
      library: [
        { id: "community/rocks/rock", kind: "2d", source: "community", pack: "rocks", name: "rock", format: "png", file: "assets/library/community/rocks/rock.png", resPath: "res://assets/library/community/rocks/rock.png", files: ["assets/library/community/rocks/rock.png"], spdx: "CC-BY-4.0", licenceClass: "B", author: "Sam Painter", credit: ROCK, pageUrl: "https://example.org/rock", sha256: "0".repeat(64), importedAt: "2026-12-17T00:00:00.000Z" },
      ],
    }),
  );
  games.commit("rock-garden", "a rock");
  games.tag("rock-garden", "bp-v3");
  write(config.playDir, "rock-garden--v3/index.html", "<!doctype html><html><body>v3</body></html>");
  const ok = await publish("rock-garden", "bp-v3");
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const page = (await ana.req("GET", "/api/gallery/rock-garden")).json.game;
  assert.deepEqual(page.assetCredits.required, [{ id: "community/rocks/rock", line: ROCK }]);
});

test("uploads need a seat, the party's own game, a real file and ownership; one member is rate limited; the guard caps the body", async () => {
  assert.equal((await upload("game=knight-quest&name=a.png&owned=yes", png(2), "nope")).status, 403);
  assert.equal((await upload("game=not-ours&name=a.png&owned=yes", png(2), hostToken)).status, 404);
  assert.equal((await upload("game=../x&name=a.png&owned=yes", png(2), hostToken)).status, 400);
  const html = await upload("game=knight-quest&name=a.png&owned=yes", Buffer.from("<html>".padEnd(64)), hostToken);
  assert.equal(html.status, 400);
  assert.equal(html.json.code, "bad-type");
  const unowned = await upload("game=knight-quest&name=a.png", png(3), hostToken);
  assert.equal(unowned.status, 400);
  assert.equal(unowned.json.code, "not-owned");
  // Ben already used 1 of his burst of 4: three more go through (or are refused for other reasons), then 429.
  const codes: number[] = [];
  for (let i = 0; i < 4; i++) codes.push((await upload(`game=knight-quest&name=b${i}.png&owned=yes`, png(10 + i))).status);
  assert.deepEqual(codes, [201, 201, 201, 429]);
  // Over the route's body cap (T-41 guard, from Content-Length): refused before the body is read.
  const big = await fetch(`${base}/parties/${partyId}/assets/uploads?game=knight-quest&name=big.png&owned=yes`, { method: "POST", headers: { authorization: `Bearer ${hostToken}`, "content-type": "application/octet-stream" }, body: new Uint8Array(22 * 1024 * 1024) });
  assert.equal(big.status, 413);
});
