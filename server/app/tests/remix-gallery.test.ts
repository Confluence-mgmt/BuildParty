/**
 * T-30 x T-29 hookup: with no `published` of its own, remix asks the gallery.
 * A game published public in the gallery shows a Remix button that leads to
 * /remix/<slug>?version=<v> and can be remixed; a link game, a hidden game
 * and an unpublished game cannot, and a remix's credit chain then says
 * "original removed".
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { readZipFile } from "../../remix/tests/helpers.ts";
import { dirname, join } from "node:path";
import { GameStore } from "../../gamestore/src/index.ts";
import { WorldStore } from "../../worlds/src/index.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { postJson, testConfig } from "./helpers.ts";

let app: PartyServer;
let base = "";
let games: GameStore;
let worlds: WorldStore;
let remixHost = "";

function put(dir: string, f: string, body: string) {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), body);
}

function seed(id: string, title: string, visibility: "public" | "link" = "public") {
  const kit = mkdtempSync(join(tmpdir(), "bp-remix-gallery-kit-"));
  put(kit, "project.godot", 'config_version=5\n\n[application]\n\nconfig/name="Tiny"\n');
  put(kit, "LICENSE", "MIT License\n");
  games.create(id, { fromKit: kit, kitName: "tiny" }, { credits: ["Ana"] });
  put(games.workspace(id), ".buildparty/GameSoul.md", `# ${title}\n\n**Pitch:** ${title}, a tiny test game\n\n## Build\n\n- **Genre:** Puzzle\n`);
  games.commit(id, "GameSoul");
  games.tag(id, "bp-v1");
  app.gallery!.store.publish({
    slug: id,
    title,
    pitch: `${title}, a tiny test game`,
    tags: [],
    visibility,
    contentLevel: "everyone",
    version: "bp-v1",
    commit: games.resolve(id, "bp-v1"),
    recipe: {},
    publishedBy: "acct-ana",
  });
}

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-remix-gallery-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  games = new GameStore({ root: config.gamesDir });
  worlds = new WorldStore({ dataDir: join(root, "worlds") });
  base = `http://127.0.0.1:${config.port}`;
  // As main.ts does it: no `published` here, so remix reads the gallery.
  app = createPartyServer(config, { games: null, gameStore: games, remix: { worlds } });
  await app.listen();
  seed("crate-quest", "Crate Quest");
  seed("link-quest", "Link Quest", "link");
  seed("hidden-quest", "Hidden Quest");
  app.gallery!.store.setHidden("hidden-quest", true);
});

after(async () => {
  await app?.close();
  worlds?.close();
});

const get = async (path: string) => {
  const r = await fetch(base + path);
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
};

test("the gallery's public game has a Remix button to the remix page and can be remixed", async () => {
  const page = await get("/api/gallery/crate-quest");
  assert.equal(page.status, 200, JSON.stringify(page.json));
  assert.equal(page.json.game.remixUrl, "/remix/crate-quest?version=bp-v1");
  const info = await get("/games/crate-quest/remix-info");
  assert.equal(info.status, 200, JSON.stringify(info.json));
  assert.equal(info.json.version, "bp-v1");
  assert.equal(info.json.title, "Crate Quest");
  const r = await postJson(base, "/games/crate-quest/remix", { hostName: "Cy", version: "bp-v1" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.gameId, "crate-quest-remix");
  remixHost = r.json.hostToken;
});

test("link, hidden and unknown games cannot be remixed through the gallery", async () => {
  for (const id of ["link-quest", "hidden-quest", "nope-quest"]) {
    assert.equal((await get(`/games/${id}/remix-info`)).status, 404, id);
    assert.equal((await postJson(base, `/games/${id}/remix`, { hostName: "Cy" })).status, 404, id);
  }
});

test("unpublished in the gallery: no more remixes, and the remix's chain says original removed", async () => {
  app.gallery!.store.unpublish("crate-quest");
  assert.equal((await get("/games/crate-quest/remix-info")).status, 404);
  const meta = games.meta("crate-quest-remix");
  assert.equal(meta.remixOf?.gameId, "crate-quest");
  const partyId = meta.parties?.[0];
  assert.ok(partyId, "the remix belongs to its new party");
  const banner = await get(`/parties/${partyId}/remix`);
  assert.equal(banner.status, 200, JSON.stringify(banner.json));
  assert.equal(banner.json.chain[0].status, "removed", JSON.stringify(banner.json));
  assert.equal(banner.json.original.title, undefined, "a removed original shows no title");
  assert.equal(banner.json.original.pitch, "", "nor its pitch");

  // The remix's download names the original's makers and marks it removed (the gallery's answer).
  const zip = await fetch(`${base}/games/crate-quest-remix/export?party=${partyId}`, { headers: { authorization: `Bearer ${remixHost}` } });
  assert.equal(zip.status, 200);
  const readme = readZipFile(Buffer.from(await zip.arrayBuffer()), "crate-quest-remix/README.md");
  assert.match(readme, /- Remix of a game that was removed by Ana \(original removed\)\n/);
  assert.doesNotMatch(readme, /Crate Quest/, "a removed original's title stays out of the README");
});
