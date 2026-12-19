/**
 * UI-8: "Start from this" reaches the game. Friends pin a free library asset
 * to the Board during ideate and vote it up; another pinned asset gets voted
 * down. Through the real party server and agents (fake models, dry build):
 * the first build starts from the won asset (its files, manifest line and a
 * "Start from" section in the GameSoul the workers and judge read), the buddies
 * say so, and version 1 (the playtest freeze, a tag in the game's git repo)
 * holds it. The voted-down asset stays out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BoardState } from "@buildparty/protocol";
import { Catalog } from "../../assets/catalog/catalog.ts";
import { fixtureCatalog } from "../../assets/catalog/tests/helpers.ts";
import { partyAgents } from "../src/agents.ts";
import { START_FROM_FILE, wonAssetCards } from "../src/library.ts";
import { createPartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";
import { pitch, watchSession, type F } from "./party-run.ts";

test("wonAssetCards: voted up and not lost in a revealed vote; open votes and voted-down cards stay out", () => {
  const card = (id: string, votes: Record<string, 1 | -1>) => ({ id, kind: "asset", authorId: "m1", oneLine: id, votes, links: [{ kind: "asset", value: `lib/${id}` }] });
  const state = {
    cards: [card("a", { m1: 1, m2: 1 }), card("b", { m1: 1, m2: -1 }), card("c", { m1: 1 }), card("d", { m1: 1, m2: 1, m3: 1 }), card("e", { m2: 1 }), { ...card("p", { m1: 1 }), kind: "pitch" }],
    vote: undefined,
  } as unknown as BoardState;
  assert.deepEqual(wonAssetCards(state).map((c) => c.id), ["d", "a", "c", "e"]);
  assert.deepEqual(wonAssetCards(state, 2).map((c) => c.id), ["d", "a"]);
  const open = { ...state, vote: { status: "open", options: ["d", "a"] } } as unknown as BoardState;
  assert.deepEqual(wonAssetCards(open).map((c) => c.id), ["c", "e"], "hidden picks are not a decision yet");
  const revealed = { ...state, vote: { status: "revealed", options: ["d", "c"], result: { kind: "winner", cardIds: ["c"] } } } as unknown as BoardState;
  assert.deepEqual(wonAssetCards(revealed).map((c) => c.id), ["c", "a", "e"], "the vote's winner first; its loser is out");
});

test("a pinned asset the party voted for is in the first build and in version 1", { timeout: 240_000 }, async () => {
  const { store, index } = await fixtureCatalog();
  const catalog = new Catalog(index, store);
  const hero = catalog.filter().find((c) => c.id === "kenney/pixel-platformer-mini/coin-sheet")!;
  const other = catalog.filter().find((c) => c.id === "quaternius/monsters-mini/slime")!;
  assert.ok(hero && other, "fixture assets");
  const root = mkdtempSync(join(tmpdir(), "bp-start-from-"));
  const config = await testConfig({
    gamesDir: join(root, "games"),
    playDir: join(root, "play"),
    models: "fake",
    waits: { pitchMs: 60_000, voteMs: 60_000, reviewMs: 60_000, questionMs: 60_000 },
  });
  const base = `http://127.0.0.1:${config.port}`;
  const library = async () => catalog;
  const app = createPartyServer(config, {
    agents: (s) => partyAgents({ config, store: s, publicUrl: base, library, log: () => undefined }),
    library,
    chatRate: { perSecond: 100, burst: 100 },
    rate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
  const friends: F[] = [];
  try {
    const { partyId, hostToken, inviteToken } = (await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 10, mode: "everyone" })).json;
    const ws = `ws://127.0.0.1:${config.port}`;
    const ana = watchSession(await Friend.join(ws, partyId, { name: "Ana", hostToken }));
    const ben = watchSession(await Friend.join(ws, partyId, { name: "Ben", inviteToken }));
    friends.push(ana, ben);
    for (const f of friends) await f.ready();
    ana.send({ type: "start-phase", phase: "ideate" });
    await until(() => friends.every((f) => f.board?.party.phase === "ideate"), "ideate");

    // --- Start from this: Ben pins the hero and the model; both like the hero, both turn the model down
    const pin = async (id: string) => {
      const r = await fetch(`${base}/parties/${partyId}/library/pin`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${ben.welcome!.memberToken}` },
        body: JSON.stringify({ id }),
      });
      assert.equal(r.status, 201);
      return ((await r.json()) as { cardId: string }).cardId;
    };
    const heroCard = await pin(hero.id);
    const otherCard = await pin(other.id);
    for (const f of friends) {
      f.send({ type: "vote", cardId: heroCard, value: 1 });
      f.send({ type: "vote", cardId: otherCard, value: -1 });
    }
    await until(() => {
      const c = (id: string) => ana.board!.cards.find((x) => x.id === id);
      return Object.keys(c(heroCard)?.votes ?? {}).length === 2 && Object.keys(c(otherCard)?.votes ?? {}).length === 2;
    }, "the votes on the asset cards");

    // --- ideate to a game
    await pitch(ana, "A cozy co-op game where we grow glowing mushrooms in a cave", 1);
    await pitch(ben, "A puzzle game where we push crates onto plates to open doors", 1);
    await until(() => ana.session?.director?.stage === "vote", "the Director's vote", 20_000);
    const merged = ana.board!.cards.filter((c) => c.kind === "merged");
    for (const f of friends) f.send({ type: "vote", cardId: merged[0].id, value: 1 });
    await until(() => ana.board!.party.phase === "realize" && ana.board!.party.gameSlug, "realize with a game", 30_000);
    const slug = ana.board!.party.gameSlug!;
    const gameDir = join(config.gamesDir, slug);

    // --- realize: recommended answers, then everyone locks the plan in
    for (let i = 0; i < 12; i++) {
      const q = await until(() => (ana.session?.stage !== "questions" ? "done" : ana.session?.question), "a question or the plan", 30_000);
      if (q === "done") break;
      for (const f of friends) f.send({ type: "realize-vote", answer: "ok" });
      await until(() => ana.session?.question?.step !== q.step, `question ${q.step} settled`, 15_000);
    }
    await until(() => ana.session?.stage === "approval", "the plan waits", 30_000);
    ben.send({ type: "ready", ready: true });
    await until(() => ana.board!.party.ready?.length === 1, "Ben is in");
    ana.send({ type: "lock-plan" });

    // --- the first build starts from the hero
    const build = await until(() => (["built", "failed"].includes(ana.session?.stage ?? "") ? ana.session!.build : undefined), "the build", 180_000);
    assert.equal(build.status, "done", JSON.stringify(build));
    const manifest = JSON.parse(readFileSync(join(gameDir, ".buildparty", "assets.json"), "utf8")) as { library?: { id: string; file: string; resPath: string }[] };
    const line = manifest.library?.find((l) => l.id === hero.id);
    assert.ok(line, `the hero is in the manifest: ${JSON.stringify(manifest.library)}`);
    assert.ok(!manifest.library?.some((l) => l.id === other.id), "the voted-down model stays out");
    readFileSync(join(gameDir, line.file));
    const soul = readFileSync(join(gameDir, ".buildparty", "GameSoul.md"), "utf8");
    assert.match(soul, /## Start from/);
    assert.ok(soul.includes(line.resPath) || soul.includes("res://"), "the GameSoul names the asset for workers and the judge");
    assert.match(readFileSync(join(gameDir, START_FROM_FILE), "utf8"), new RegExp(hero.name));
    assert.ok(friends.every((f) => f.buddy.some((b) => b.text.includes("The build starts from what you picked") && b.text.includes(hero.name))), "the buddies say so");

    // --- version 1 (the playtest freeze) holds it
    ana.send({ type: "playtest-start", minutes: 1 });
    await until(() => (ana.session?.versions?.[0]?.tag === "bp-v1" ? true : undefined), "version 1 frozen", 15_000);
    const git = (...a: string[]) => execFileSync("git", ["-C", gameDir, ...a], { encoding: "utf8" });
    const files = git("ls-tree", "-r", "--name-only", "bp-v1");
    assert.ok(files.split("\n").includes(line.file), `version 1 has ${line.file}`);
    assert.match(git("show", "bp-v1:.buildparty/GameSoul.md"), /## Start from/);
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
});
