/**
 * T-30: remix routes on the real party server with the real agents (fake
 * models, $0): remix info, the license block (409), "start from their world"
 * copies the T-24 save, the party's lobby banner, and the Director opening
 * ideate from the original.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { linkValues } from "@buildparty/board";
import { GameStore } from "../../gamestore/src/index.ts";
import { FilePublications } from "../../remix/src/index.ts";
import { WorldStore } from "../../worlds/src/index.ts";
import { makeSave } from "../../worlds/src/save.ts";
import { partyAgents } from "../src/agents.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EMAIL = "ana.private@example.com";
const PARTY_TOKEN = "Zk3pQ9vX2mL7tR4wB8nC1yH6dF5gJ0sAaE3uKq9Wz1x";

/** Every file's text in a zip. */
function zipText(zip: Buffer): { names: string[]; text: string } {
  const d = mkdtempSync(join(tmpdir(), "bp-remix-zip-"));
  writeFileSync(join(d, "x.zip"), zip);
  const names = spawnSync("unzip", ["-Z1", join(d, "x.zip")], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  const text = spawnSync("unzip", ["-p", join(d, "x.zip")], { encoding: "latin1", maxBuffer: 64 * 1024 * 1024 }).stdout;
  return { names, text };
}

let app: PartyServer;
let base = "";
let ws = "";
let games: GameStore;
let pubs: FilePublications;
let worlds: WorldStore;

const SOUL = "# Crate Quest\n\n**Pitch:** A puzzle game where you push crates onto plates to open the doors\n\n## Mechanics (three at most)\n\n1. Push crates\n2. Plates open doors\n\n## Build\n\n- **Genre:** Puzzle (push, plan, solve)\n";

function put(dir: string, f: string, body: string) {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), body);
}

function seed(id: string, title: string, assets: unknown[] = []) {
  const kit = mkdtempSync(join(tmpdir(), "bp-remix-kit-"));
  put(kit, "project.godot", 'config_version=5\n\n[application]\n\nconfig/name="Tiny"\n');
  put(kit, "LICENSE", "MIT License\n");
  games.create(id, { fromKit: kit, kitName: "tiny" }, { credits: ["Ana", "Ben"] });
  const w = games.workspace(id);
  put(w, ".buildparty/GameSoul.md", SOUL.replace("Crate Quest", title));
  put(w, ".buildparty/assets.json", JSON.stringify({ assets }));
  games.commit(id, "GameSoul");
  games.tag(id, "bp-v1");
  games.addParty(id, `p-${id}`);
  pubs.publish(id, { version: "bp-v1", title, visibility: "public" });
}

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-remix-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  games = new GameStore({ root: config.gamesDir });
  pubs = new FilePublications(config.gamesDir);
  worlds = new WorldStore({ dataDir: join(root, "worlds") });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, gameStore: games, publicUrl: base, log: () => undefined }),
    games: null,
    gameStore: games,
    remix: { published: pubs.get, worlds },
  });
  await app.listen();
  seed("crate-quest", "Crate Quest");
  seed("statue-park", "Statue Park", [{ file: "assets/statue.png", provider: "upload", license: "CC BY-NC-ND 4.0" }]);
});

after(async () => {
  await app?.close();
  worlds?.close();
});

const get = async (path: string) => {
  const r = await fetch(base + path);
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
};

test("start from their world: a new party on a copy of the game, with the save frozen when it was published", async () => {
  // The original party played it: two saves, the newest has 7 coins; then they published.
  const w = worlds.world("p-crate-quest", "crate-quest");
  worlds.addSave(w.id, makeSave({ coins: 3 }, { savedAt: 1000 }));
  const newest = makeSave({ coins: 7 }, { savedAt: 2000 });
  worlds.addSave(w.id, newest);
  await sleep(5);
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public" });
  await sleep(5);
  // T-30b: after publishing, the makers keep playing in their private party. That newer save is never copied.
  worlds.addSave(w.id, makeSave({ coins: 99, secretRoom: true }, { savedAt: 3000 }));

  const info = await get("/games/crate-quest/remix-info");
  assert.equal(info.status, 200);
  assert.equal(info.json.title, "Crate Quest");
  assert.equal(info.json.pitch, "A puzzle game where you push crates onto plates to open the doors");
  assert.equal(info.json.hasWorld, true);
  assert.equal(info.json.remixCount, 0);
  assert.deepEqual(info.json.blockers, []);

  const r = await postJson(base, "/games/crate-quest/remix", { hostName: "Cy", start: "world" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const { partyId, hostToken, gameId, worldSave } = r.json;
  assert.ok(partyId && hostToken && r.json.inviteToken, "the same answer as POST /parties");
  assert.equal(gameId, "crate-quest-remix");
  assert.deepEqual(r.json.remixOf, { gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"] });
  assert.ok(worldSave);

  // The copy: the remix party's world for the remix game starts from the 7-coin save.
  const mine = worlds.listWorlds(partyId);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].gameSlug, gameId);
  assert.equal(mine[0].latest?.saveId, worldSave);
  assert.equal(worlds.readSave(worldSave), newest);
  // The original's world is untouched.
  assert.equal(worlds.saves(w.id).length, 3);

  // The party's game is the remix from the start; the remix game belongs to the new party.
  const room = (await app.ensureRoom(partyId))!;
  assert.equal(room.party.state.party.gameSlug, gameId);
  assert.deepEqual(games.meta(gameId).parties, [partyId]);
  assert.equal((await get("/games/crate-quest/remix-info")).json.remixCount, 1);

  // The lobby banner.
  const banner = await get(`/parties/${partyId}/remix`);
  assert.equal(banner.status, 200);
  assert.equal(banner.json.gameId, gameId);
  assert.deepEqual(banner.json.original, { gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"], status: "ok", pitch: "A puzzle game where you push crates onto plates to open the doors" });

  // Ideate: the Director opens with the original as the base pitch.
  const cy = await (await Friend.join(ws, partyId, { name: "Cy", hostToken })).ready();
  cy.send({ type: "start-phase", phase: "ideate" });
  const card = await until(() => cy.board?.cards.find((c) => c.authorId === "director" && c.kind === "pitch" && linkValues(c, "game").includes(gameId)), "the remix base card");
  assert.equal(card.title, "Remix: Crate Quest");
  assert.equal(card.oneLine, "A puzzle game where you push crates onto plates to open the doors");
  await until(() => /What do you want to change\?/.test(cy.board?.status.find((s) => s.agent === "director")?.text ?? ""), "the Director's question");
  await cy.room.leave();
});

test("start fresh: no world copied; a game without saves can't start from its world", async () => {
  const fresh = await postJson(base, "/games/crate-quest/remix", { hostName: "Dee", start: "fresh", mode: "leader" });
  assert.equal(fresh.status, 201);
  assert.equal(fresh.json.worldSave, undefined);
  assert.deepEqual(worlds.listWorlds(fresh.json.partyId), []);
  assert.equal(fresh.json.gameId, "crate-quest-remix-2");

  seed("bare-game", "Bare Game");
  const none = await postJson(base, "/games/bare-game/remix", { start: "world" });
  assert.equal(none.status, 409);
  assert.equal(none.json.code, "no-world");
  assert.equal((await get("/games/bare-game/remix-info")).json.hasWorld, false);
});

test("T-30b: the remix owner's export never holds the original's private files, emails or tokens", async () => {
  seed("leaky-game", "Leaky Game");
  const w = games.workspace("leaky-game");
  put(w, ".buildparty/GameSoul.md", SOUL.replace("Crate Quest", "Leaky Game") + `\nAsk ${EMAIL}.\n`);
  put(w, ".buildparty/buddy-memory.json", JSON.stringify({ email: EMAIL, hostToken: PARTY_TOKEN }));
  games.commit("leaky-game", "more recipe");
  games.tag("leaky-game", "bp-v2");
  pubs.publish("leaky-game", { version: "bp-v2", title: "Leaky Game", visibility: "public" });

  const r = await postJson(base, "/games/leaky-game/remix", { hostName: "Ivy" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const { partyId, hostToken, gameId } = r.json;
  const exportZip = async () => {
    const res = await fetch(`${base}/games/${gameId}/export?party=${partyId}`, { headers: { authorization: `Bearer ${hostToken}` } });
    assert.equal(res.status, 200);
    return zipText(Buffer.from(await res.arrayBuffer()));
  };
  const first = await exportZip();
  assert.ok(first.names.some((n) => n.endsWith("recipe/GameSoul.md")), "the recipe is there");
  assert.ok(!first.names.some((n) => /buddy-memory/.test(n)), first.names.join("\n"));
  for (const s of [EMAIL, PARTY_TOKEN]) assert.ok(!first.text.includes(s), `the owner's export has no ${s}`);

  // The guard: even if a file at one of the original's recipe paths gets private data back, a remix export scrubs it.
  put(games.workspace(gameId), ".buildparty/GameSoul.md", `# Leaky Game remix\n\nmail ${EMAIL} token ${PARTY_TOKEN}\n`);
  games.commit(gameId, "edit");
  const second = await exportZip();
  for (const s of [EMAIL, PARTY_TOKEN]) assert.ok(!second.text.includes(s), `the guard hides ${s}`);
});

test("the license block: 409 with the reason, nothing made", async () => {
  const before = games.list().length;
  const info = await get("/games/statue-park/remix-info");
  assert.equal(info.status, 200);
  assert.match(info.json.blocked, /assets\/statue\.png uses a Creative Commons NoDerivatives \(ND\) license/);
  const r = await postJson(base, "/games/statue-park/remix", { hostName: "Eve" });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "license");
  assert.equal(r.json.blockers[0].file, "assets/statue.png");
  assert.match(r.json.error, /can't be remixed/);
  assert.equal(games.list().length, before, "no remix game");
});

test("only published games: unknown, private and unpublished look the same (404); only the published version", async () => {
  for (const id of ["no-such-game", "BAD..id"]) {
    assert.equal((await get(`/games/${id}/remix-info`)).status, 404);
    assert.equal((await postJson(base, `/games/${id}/remix`, {})).status, 404);
  }
  seed("quiet-game", "Quiet Game");
  pubs.publish("quiet-game", { version: "bp-v1", title: "Quiet Game", visibility: "private" });
  assert.equal((await get("/games/quiet-game/remix-info")).status, 404);
  assert.equal((await postJson(base, "/games/quiet-game/remix", {})).status, 404);
  // A private game with a saved world answers 404 like any other, never "no-world" or a party.
  const qw = worlds.world("p-quiet-game", "quiet-game");
  worlds.addSave(qw.id, makeSave({ coins: 1 }));
  assert.equal((await postJson(base, "/games/quiet-game/remix", { start: "world" })).status, 404);
  assert.equal((await postJson(base, "/games/no-such-game/remix", { start: "world" })).status, 404);
  pubs.unpublish("quiet-game");
  assert.equal((await postJson(base, "/games/quiet-game/remix", {})).status, 404);
  const wrong = await postJson(base, "/games/crate-quest/remix", { version: "main" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.code, "bad-version");
  assert.equal((await postJson(base, "/games/crate-quest/remix", { bogus: 1 })).status, 400);
  // A party that isn't remixing has no banner.
  const plain = await postJson(base, "/parties", { hostName: "Fay" });
  assert.equal((await get(`/parties/${plain.json.partyId}/remix`)).status, 404);
});

test("over the party limit: 429 before anything is made (no game, nothing in .trash); a removed original hides its pitch", async () => {
  // A remix party whose original then goes away: the banner keeps the makers but drops title and pitch.
  seed("gone-game", "Gone Game");
  const r = await postJson(base, "/games/gone-game/remix", { hostName: "Hal" });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  pubs.unpublish("gone-game");
  const banner = await get(`/parties/${r.json.partyId}/remix`);
  assert.deepEqual(banner.json.original, { authors: ["Ana", "Ben"], status: "removed", pitch: "" });

  let status = 0;
  for (let i = 0; i < 30 && status !== 429; i++) {
    const before = games.list().map((m) => m.id);
    const x = await postJson(base, "/games/crate-quest/remix", { hostName: "Spam" });
    status = x.status;
    if (status === 429) assert.deepEqual(games.list().map((m) => m.id), before, "nothing made for a refused request");
  }
  assert.equal(status, 429);
  const before = games.list().length;
  for (let i = 0; i < 5; i++) assert.equal((await postJson(base, "/games/crate-quest/remix", { hostName: "Spam" })).status, 429);
  assert.equal(games.list().length, before);
  assert.deepEqual(games.trash(), [], "no copies parked in .trash");
});
