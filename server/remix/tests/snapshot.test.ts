/**
 * T-30b: a remix starts from ONE scrubbed snapshot of the published version,
 * never from the original's git history, and "start from their world" only
 * ever uses the save frozen with the published version.
 */
import { test } from "node:test";
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { exportGame, git } from "../../gamestore/src/index.ts";
import { newStore, tinyKit, write, zipNames } from "../../gamestore/tests/helpers.ts";
import { copyWorld, createRemix, FilePublications, PublishedWorlds, publishedWorld, type WorldsLike } from "../src/index.ts";
import { readZipFile } from "./helpers.ts";

const SECRET = "sk-ant-api03-DELETEDBEFOREPUBLISH0123456789abcdef";
const EMAIL = "ana.private@example.com";
const PARTY_TOKEN = "Zk3pQ9vX2mL7tR4wB8nC1yH6dF5gJ0sAaE3uKq9Wz1x";

const SOUL = `# Crate Quest

**Pitch:** Push crates onto plates to open the doors

Made with ${EMAIL}, ask her anything.
`;

/** An original whose history once held a secret, plus private .buildparty files, published at bp-v1. */
function leakyOriginal() {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("crate-quest", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana"] });
  const ws = store.workspace("crate-quest");
  // A secret committed by mistake...
  write(ws, ".env", `ANTHROPIC_API_KEY=${SECRET}\n`);
  write(ws, "scripts/config.gd", `const KEY = "${SECRET}"\n`);
  store.commit("crate-quest", "oops");
  // ...and deleted before publishing: it lives on only in the history.
  rmSync(join(ws, ".env"));
  rmSync(join(ws, "scripts/config.gd"));
  store.commit("crate-quest", "remove the key");
  write(ws, ".buildparty/GameSoul.md", SOUL);
  write(ws, ".buildparty/plan.json", JSON.stringify({ lanes: [{ name: "Crates", owner: EMAIL }], hostToken: PARTY_TOKEN }));
  // Private .buildparty files: never part of the recipe.
  write(ws, ".buildparty/buddy-memory.json", JSON.stringify({ email: EMAIL, token: PARTY_TOKEN }));
  write(ws, ".buildparty/runs/run-1.log", `party token ${PARTY_TOKEN}\n`);
  write(ws, "main.gd", "extends Node2D\n");
  store.commit("crate-quest", "The GameSoul and the code");
  store.tag("crate-quest", "bp-v1");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public" });
  return { store, root, pubs };
}

/** Every byte in a folder, recursively (working files and .git objects alike). */
function allBytes(dir: string): string {
  let out = "";
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    out += s.isDirectory() ? allBytes(p) : readFileSync(p).toString("latin1");
  }
  return out;
}

test("a remix repo has no history and holds no deleted secret, private file, email or token anywhere", () => {
  const { store, pubs } = leakyOriginal();
  const r = createRemix(store, pubs.get, { gameId: "crate-quest" });
  const repo = store.repoDir(r.gameId);

  // One commit, no parent.
  const commits = git(["rev-list", "--all"], { gitDir: repo }).split("\n").filter(Boolean);
  assert.equal(commits.length, 1, "the remix starts with a single commit");
  assert.equal(git(["rev-list", "--parents", "-n", "1", commits[0]], { gitDir: repo }).trim(), commits[0], "and it has no parent");

  // Every git object, unpacked: nothing secret in any of them.
  const objects = git(["cat-file", "--batch-all-objects", "--batch"], { gitDir: repo });
  for (const s of [SECRET, EMAIL, PARTY_TOKEN]) assert.ok(!objects.includes(s), `no git object contains ${s}`);
  // Nor in any file on disk (workspace, packs, logs): grep the whole repo and workspace.
  for (const dir of [repo, store.workspaceDir(r.gameId)]) {
    const bytes = allBytes(dir);
    for (const s of [SECRET, EMAIL, PARTY_TOKEN]) assert.ok(!bytes.includes(s), `${dir} has no ${s}`);
  }

  // Only exported files and the recipe.
  const files = store.files(r.gameId);
  assert.ok(files.includes("main.gd") && files.includes("project.godot"));
  assert.ok(files.includes(".buildparty/GameSoul.md") && files.includes(".buildparty/plan.json"), "the recipe comes along");
  assert.ok(!files.includes(".buildparty/buddy-memory.json") && !files.some((f) => f.startsWith(".buildparty/runs/")), "private .buildparty files stay behind");
  assert.match(store.read(r.gameId, ".buildparty/GameSoul.md").toString(), /\[hidden\]/, "the recipe is scrubbed like the public export");

  // The link to the original is metadata, not git ancestry.
  const m = store.meta(r.gameId);
  assert.equal(m.remixOf?.gameId, "crate-quest");
  assert.equal(m.remixOf?.version, "bp-v1");
  assert.match(m.remixOf?.snapshotHash ?? "", /^[0-9a-f]{40,64}$/);
  assert.equal(m.remixOf?.commit, commits[0], "the remix point is the snapshot commit");
  const original = git(["rev-list", "--all"], { gitDir: store.repoDir("crate-quest") }).split("\n").filter(Boolean);
  for (const c of original) assert.ok(!commits.includes(c), "no commit of the original is in the remix");
});

test("the remix owner's export holds none of the original's private files, emails or tokens", async () => {
  const { store, pubs } = leakyOriginal();
  const r = createRemix(store, pubs.get, { gameId: "crate-quest" });
  // The owner's party export: no recipeFile scrub is passed (the party sees its own repo as is).
  const zip = (await exportGame(store, r.gameId)).zip;
  const names = zipNames(zip);
  assert.ok(!names.some((n) => /buddy-memory|runs\/|\.env$|config\.gd$/.test(n)), names.join("\n"));
  let all = "";
  for (const n of names.filter((x) => !x.endsWith("/"))) all += readZipFile(zip, n);
  for (const s of [SECRET, EMAIL, PARTY_TOKEN]) assert.ok(!all.includes(s), `the export has no ${s}`);
});

/** A tiny stand-in for server/worlds' WorldStore with a clock the test moves. */
function fakeWorlds() {
  let clock = 1_000;
  const worlds = new Map<string, { worldId: string; partyId: string; gameSlug: string; saves: { id: string; text: string; storedAt: number }[] }>();
  let n = 0;
  const w: WorldsLike & { tick(ms: number): number; put(partyId: string, game: string, text: string): string } = {
    tick: (ms) => (clock += ms),
    put(partyId, game, text) {
      const world = w.world(partyId, game);
      return w.addSave(world.id, text)!.id;
    },
    listWorlds: (partyId) =>
      [...worlds.values()]
        .filter((x) => x.partyId === partyId)
        .map((x) => ({ worldId: x.worldId, gameSlug: x.gameSlug, lastPlayedAt: x.saves.at(-1)?.storedAt ?? 0, latest: x.saves.length ? { saveId: x.saves.at(-1)!.id } : null })),
    world(partyId, gameSlug) {
      const key = `${partyId}/${gameSlug}`;
      if (!worlds.has(key)) worlds.set(key, { worldId: `w${++n}`, partyId, gameSlug, saves: [] });
      return { id: worlds.get(key)!.worldId };
    },
    saves: (worldId) => [...([...worlds.values()].find((x) => x.worldId === worldId)?.saves ?? [])].reverse().map((s) => ({ id: s.id, storedAt: s.storedAt })),
    readSave: (saveId) => [...worlds.values()].flatMap((x) => x.saves).find((s) => s.id === saveId)!.text,
    addSave(worldId, text) {
      const x = [...worlds.values()].find((y) => y.worldId === worldId)!;
      const s = { id: `s${++n}`, text, storedAt: (clock += 1) };
      x.saves.push(s);
      return { id: s.id };
    },
  };
  return w;
}

test("start from their world: a newer private save is never copied, only the one frozen with the published version", () => {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("crate-quest", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana"] });
  store.tag("crate-quest", "bp-v1");
  store.addParty("crate-quest", "p-makers");
  const worlds = fakeWorlds();
  const snaps = new PublishedWorlds(root);

  worlds.put("p-makers", "crate-quest", "published-world: 3 coins");
  worlds.tick(1000);
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public", publishedAt: worlds.tick(0) });
  worlds.tick(1000);
  // After publishing, the makers keep playing in their private party: a newer save with private progress.
  worlds.put("p-makers", "crate-quest", "private-world: 99 coins and a secret room");

  const r = createRemix(store, pubs.get, { gameId: "crate-quest" });
  store.addParty(r.gameId, "p-remix");
  const saveId = copyWorld(worlds, store, snaps, pubs.get, { gameId: "crate-quest" }, { partyId: "p-remix", gameId: r.gameId });
  assert.ok(saveId, "the published version has a world");
  assert.equal(worlds.readSave(saveId), "published-world: 3 coins", "the remix gets the published version's snapshot, not the newer private save");

  // Frozen: later saves never change it.
  worlds.put("p-makers", "crate-quest", "private-world: 120 coins");
  assert.equal(publishedWorld(worlds, store, snaps, "crate-quest", pubs.get("crate-quest")!)?.text, "published-world: 3 coins");
});

test("no save from before publishing: start fresh only", () => {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("quiet", { fromKit: tinyKit(), kitName: "tiny" });
  store.tag("quiet", "bp-v1");
  store.addParty("quiet", "p-q");
  const worlds = fakeWorlds();
  pubs.publish("quiet", { version: "bp-v1", title: "Quiet", visibility: "public", publishedAt: worlds.tick(0) });
  worlds.tick(10);
  worlds.put("p-q", "quiet", "played after publishing");
  const snaps = new PublishedWorlds(root);
  assert.equal(publishedWorld(worlds, store, snaps, "quiet", pubs.get("quiet")!), undefined);
  const r = createRemix(store, pubs.get, { gameId: "quiet" });
  assert.equal(copyWorld(worlds, store, snaps, pubs.get, { gameId: "quiet" }, { partyId: "p-r", gameId: r.gameId }), undefined);
});
