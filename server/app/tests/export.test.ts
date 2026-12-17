/**
 * T-28: the party's game is a store game, harness runs are committed to it,
 * and GET /games/:id/export gives the party a clean Godot project zip.
 * Real party server, real agents with fake models ($0), no Godot.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore } from "../../gamestore/src/index.ts";
import { partyAgents, PartyAgents, storeCommits } from "../src/agents.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig } from "./helpers.ts";

let app: PartyServer;
let base = "";
let ws = "";
let games: GameStore;
const agents = new Map<string, PartyAgents>();

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-export-"));
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  games = new GameStore({ root: config.gamesDir });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  app = createPartyServer(config, {
    agents: (store) => (partyId) => {
      const a = partyAgents({ config, store, gameStore: games, publicUrl: base, log: () => undefined })(partyId) as PartyAgents;
      agents.set(partyId, a);
      return a;
    },
    games: null,
    gameStore: games,
  });
  await app.listen();
});

after(async () => {
  await app?.close();
});

async function party(host: string, friend: string) {
  const created = await postJson(base, "/parties", { hostName: host, budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json;
  await (await Friend.join(ws, partyId, { name: host, hostToken })).ready();
  const f = await (await Friend.join(ws, partyId, { name: friend, inviteToken })).ready();
  return { partyId: partyId as string, hostToken: hostToken as string, memberToken: f.welcome!.memberToken as string };
}

function names(zip: Buffer): string[] {
  const d = mkdtempSync(join(tmpdir(), "bp-export-zip-"));
  writeFileSync(join(d, "x.zip"), zip);
  return spawnSync("unzip", ["-Z1", join(d, "x.zip")], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
}

async function get(path: string, token?: string) {
  const r = await fetch(`${base}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.status, type: r.headers.get("content-type") ?? "", disposition: r.headers.get("content-disposition") ?? "", body: Buffer.from(await r.arrayBuffer()) };
}

test("the Director's game becomes a store game; passing runs are commits; the party can download it, nobody else", async () => {
  const a = await party("Ana", "Ben");
  const b = await party("Cy", "Dee");
  // What the Director does when a pitch wins (server/agents/director): writes the GameSoul into <gamesDir>/<slug>/.
  const slug = "crate-quest";
  const dir = games.workspaceDir(slug);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(dir, ".buildparty"), { recursive: true });
  writeFileSync(join(dir, ".buildparty", "GameSoul.md"), "# Crate quest\n");
  writeFileSync(join(dir, ".buildparty", "tokens.json"), '{"secret":"nope"}');
  const ag = agents.get(a.partyId)!;
  (ag as unknown as { intoStore(s: string, d: string): void }).intoStore(slug, dir);
  assert.ok(games.isWorkspace(slug));
  assert.deepEqual(games.meta(slug).parties, [a.partyId]);
  assert.deepEqual(games.meta(slug).credits, ["Ana", "Ben"]);

  // A dry harness run (the same runner the party uses) that passes is committed.
  const before = games.resolve(slug);
  const run = storeCommits(async (c) => {
    writeFileSync(join(c.gameDir, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="Crate quest"\n');
    return { status: "passed" };
  }, games);
  await run({ gameDir: dir, task: "Make the kit yours", acceptance: [], out: join(dir, "..", "out"), taskId: "P-01", laneId: "l1" });
  assert.notEqual(games.resolve(slug), before);
  const failed = storeCommits(async (c) => (writeFileSync(join(c.gameDir, "broken.gd"), "x"), { status: "failed" }), games);
  const head = games.resolve(slug);
  await failed({ gameDir: dir, task: "Break it", acceptance: [], out: join(dir, "..", "out"), taskId: "P-02", laneId: "l1" });
  assert.equal(games.resolve(slug), head, "a failed run is not committed");
  games.tag(slug, "bp-v1");

  // The party that made it can download it, as host or member.
  for (const token of [a.hostToken, a.memberToken]) {
    const r = await get(`/games/${slug}/export?version=bp-v1&party=${a.partyId}`, token);
    assert.equal(r.status, 200, r.body.toString());
    assert.equal(r.type, "application/zip");
    assert.match(r.disposition, /attachment; filename="crate-quest-bp-v1\.zip"/);
    const n = names(r.body);
    assert.ok(n.includes("crate-quest/project.godot"));
    assert.ok(n.includes("crate-quest/recipe/GameSoul.md"));
    assert.ok(n.includes("crate-quest/README.md"));
    assert.ok(!n.some((x) => /tokens\.json|broken\.gd/.test(x)), n.join(","));
  }
  // A second party whose round lands on the same folder is not linked to the first party's game.
  (agents.get(b.partyId)! as unknown as { intoStore(s: string, d: string): void }).intoStore(slug, dir);
  assert.deepEqual(games.meta(slug).parties, [a.partyId]);
  // Another party, a wrong token, no token, or a token of party B naming party A: refused.
  assert.equal((await get(`/games/${slug}/export?party=${b.partyId}`, b.hostToken)).status, 403);
  assert.equal((await get(`/games/${slug}/export?party=${a.partyId}`, b.hostToken)).status, 403);
  assert.equal((await get(`/games/${slug}/export?party=${a.partyId}`)).status, 403);
  assert.equal((await get(`/games/${slug}/export`, a.hostToken)).status, 403);
  // Bad names and missing things.
  assert.equal((await get(`/games/no-such-game/export?party=${a.partyId}`, a.hostToken)).status, 403, "an unknown game looks like someone else's");
  assert.equal((await get(`/games/no-such-game/export`)).status, 403, "no token: not told whether a game exists");
  assert.equal((await get(`/games/${slug}/export?version=v404&party=${a.partyId}`, a.hostToken)).status, 404);
  assert.equal((await get(`/games/${slug}/export?version=--output%3D%2Ftmp%2Fx&party=${a.partyId}`, a.hostToken)).status, 400);
  assert.equal((await get(`/games/..%2Fetc/export?party=${a.partyId}`, a.hostToken)).status, 400);
});
