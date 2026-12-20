/**
 * T-46 (found by the M5 e2e): a remix of a published Roblox game keeps Roblox
 * and its kit through the real party flow. The Director writes the remix's
 * own GameSoul.md and plan.json when the group picks the base card, before
 * realize starts, so the engine has to come from the original's published
 * version, not from the remix's folder. Real party server, fake models, $0,
 * no Roblox tools (realize stops before any build).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GameStore } from "../../gamestore/src/index.ts";
import { FilePublications } from "../../remix/src/index.ts";
import { WorldStore } from "../../worlds/src/index.ts";
import { partyAgents } from "../src/agents.ts";
import { createPartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

const put = (dir: string, f: string, body: string) => {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), body);
};

const root = mkdtempSync(join(tmpdir(), "bp-remix-roblox-"));
const worlds = new WorldStore({ dataDir: join(root, "worlds") });
after(() => worlds.close());

test("a remix of a Roblox game keeps Roblox and the tycoon kit after the Director writes its soul", { timeout: 120_000 }, async () => {
  const config = await testConfig({ gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake" });
  const games = new GameStore({ root: config.gamesDir });
  const pubs = new FilePublications(config.gamesDir);
  const base = `http://127.0.0.1:${config.port}`;
  const app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, gameStore: games, publicUrl: base, log: () => undefined }),
    games: null,
    gameStore: games,
    remix: { published: pubs.get, worlds },
  });
  await app.listen();
  try {
    // A published Roblox game (a Rojo project; the tycoon kit, so the kept kit is not the genre's default obby).
    const ws = join(config.gamesDir, "coin-tower");
    put(ws, "default.project.json", JSON.stringify({ name: "coin-tower", tree: { $className: "DataModel" } }));
    put(ws, "LICENSE", "MIT License\n");
    games.adopt("coin-tower", ws, { credits: ["Ana"] });
    put(ws, ".buildparty/GameSoul.md", "# Coin Tower\n\n**Pitch:** Build a tower of coin machines and race your friends to the top floor\n\n## Build\n\n- **Engine:** roblox\n- **Genre:** Platformer\n- **Kit:** `tycoon`\n");
    put(ws, ".buildparty/plan.json", JSON.stringify({ version: 1, revision: 1, engine: "roblox", kit: { slug: "tycoon" }, lanes: [], tasks: [] }));
    games.commit("coin-tower", "Coin machines");
    games.tag("coin-tower", "bp-v1");
    games.addParty("coin-tower", "p-coin-tower");
    pubs.publish("coin-tower", { version: "bp-v1", title: "Coin Tower", visibility: "public" });

    const r = await postJson(base, "/games/coin-tower/remix", { hostName: "Cleo" });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const { partyId, hostToken, gameId } = r.json;
    const cleo = await (await Friend.join(`ws://127.0.0.1:${config.port}`, partyId, { name: "Cleo", hostToken })).ready();
    let session: { stage?: string; question?: { step: string }; engine?: string } | undefined;
    cleo.room.onMessage("session", (m: { session: typeof session }) => (session = m.session));
    cleo.send({ type: "start-phase", phase: "ideate" });
    const card = await until(() => cleo.board?.cards.find((c) => c.authorId === "director" && c.title === "Remix: Coin Tower"), "the remix base card", 30_000);
    cleo.send({ type: "vote", cardId: card.id, value: 1 });
    await until(() => cleo.board?.party.phase === "realize", "realize", 60_000);
    // Every other question is the group's; the target and the Roblox kit never open.
    const asked: string[] = [];
    for (let i = 0; i < 16; i++) {
      const q = await until(() => (session?.stage !== "questions" ? "done" : session?.question), "a realize question", 30_000);
      if (q === "done") break;
      asked.push(q.step);
      cleo.send({ type: "realize-vote", answer: "ok" });
      await until(() => session?.question?.step !== q.step, `${q.step} settled`, 15_000);
    }
    assert.ok(!asked.includes("target") && !asked.includes("robloxKit"), asked.join(" "));
    assert.ok(cleo.buddy.some((b) => /^Kept from the original game: Roblox: builds and tests here/.test(b.text)), "the kept target");
    assert.ok(cleo.buddy.some((b) => /^Kept from the original game: Roblox tycoon/.test(b.text)), "the kept kit");
    await until(() => session?.stage === "approval", "the plan waits for approval", 30_000);
    assert.equal(session!.engine, "roblox");
    const plan = JSON.parse(readFileSync(join(games.workspace(gameId), ".buildparty/plan.json"), "utf8"));
    assert.equal(plan.engine, "roblox");
    assert.equal(plan.kit.slug, "tycoon");
    await cleo.room.leave();
  } finally {
    await app.close();
  }
});
