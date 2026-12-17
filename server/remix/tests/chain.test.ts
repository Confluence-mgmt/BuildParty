/**
 * T-30 acceptance: remix, edit, publish, remix again, over 3 generations; the
 * credit chain is right at every step (game page view and export README), it
 * never changes after the fact, and a remix keeps working when its original
 * is unpublished or deleted.
 */
import { test } from "node:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { exportGame } from "../../gamestore/src/index.ts";
import { newStore, tinyKit, write, zipNames } from "../../gamestore/tests/helpers.ts";
import { creditChain, createRemix, discardRemix, linkLive, FilePublications, remixBase, remixesOf, remixInfo, RemixError } from "../src/index.ts";
import { readZipFile } from "./helpers.ts";

const SOUL = `# Crate Quest

**Pitch:** Push crates onto plates to open the doors before the timer runs out

## Mechanics (three at most)

1. Push crates
2. Pressure plates open doors
3. A timer per room

## Build

- **Genre:** Puzzle (push, plan, solve)
- **Kit:** \`2d-grid-puzzle\`
`;

const ASSETS = JSON.stringify({ assets: [{ file: "assets/generated/sprite/crate.png", provider: "placeholder", model: "shapes", license: "BuildParty placeholder: free for any use" }] });

function original() {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  const kit = tinyKit();
  store.create("crate-quest", { fromKit: kit, kitName: "tiny" }, { credits: ["Ana", "Ben"] });
  const ws = store.workspace("crate-quest");
  write(ws, ".buildparty/GameSoul.md", SOUL);
  write(ws, ".buildparty/style-bible.md", "# Style\n\nFlat shapes.\n");
  write(ws, ".buildparty/assets.json", ASSETS);
  store.commit("crate-quest", "The Director's GameSoul");
  store.tag("crate-quest", "bp-v1");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public" });
  return { store, root, pubs };
}

test("3 generations: remix, edit live, publish, remix again; the chain is right everywhere", async () => {
  const { store, pubs } = original();

  // Generation 2: Cy's party remixes Crate Quest.
  const b = createRemix(store, pubs.get, { gameId: "crate-quest" });
  assert.equal(b.gameId, "crate-quest-remix");
  const bMeta = store.meta(b.gameId);
  assert.deepEqual(bMeta.credits, [], "a remix's own credits start empty; the original's makers live in remixOf");
  assert.equal(bMeta.remixOf?.gameId, "crate-quest");
  assert.equal(bMeta.remixOf?.version, "bp-v1");
  assert.deepEqual(bMeta.remixOf?.authors, ["Ana", "Ben"]);
  assert.deepEqual(bMeta.remixOf?.chain, []);
  assert.equal(bMeta.remixOf?.createdAt, store.meta("crate-quest").createdAt, "the original's identity is frozen too");
  // The recipe came along: GameSoul, style bible, assets manifest, kit attribution and license.
  for (const f of [".buildparty/GameSoul.md", ".buildparty/style-bible.md", ".buildparty/assets.json", "KIT.md", "LICENSE"]) {
    assert.ok(store.files(b.gameId).includes(f), `${f} carried over`);
  }
  // The Director's opening reads the frozen base.
  assert.deepEqual(remixBase(store, b.gameId), {
    gameId: b.gameId,
    title: "Crate Quest",
    pitch: "Push crates onto plates to open the doors before the timer runs out",
    genre: "Puzzle (push, plan, solve)",
    mechanics: ["Push crates", "Pressure plates open doors", "A timer per room"],
  });

  // Edit it live (what the merge queue does: change the workspace, commit), credit the party, publish.
  store.credit(b.gameId, "Cy", "Dee");
  write(store.workspace(b.gameId), "main.tscn", '[gd_scene format=3]\n\n[node name="Main" type="Node2D"]\n[node name="Ice" type="Node2D" parent="."]\n');
  store.commit(b.gameId, "P-01: Ice floors", { name: "Cy", email: "cy@buildparty.invalid" });
  store.tag(b.gameId, "bp-v1");
  pubs.publish(b.gameId, { version: "bp-v1", title: "Crate Quest on Ice", visibility: "public" });
  assert.deepEqual(creditChain(store, b.gameId, pubs.get), [{ gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"], status: "ok" }]);

  // Generation 3: Eve remixes the remix.
  const c = createRemix(store, pubs.get, { gameId: b.gameId });
  store.credit(c.gameId, "Eve");
  write(store.workspace(c.gameId), "notes.txt", "lava\n");
  store.commit(c.gameId, "P-01: Lava", { name: "Eve", email: "eve@buildparty.invalid" });
  store.tag(c.gameId, "bp-v1");
  pubs.publish(c.gameId, { version: "bp-v1", title: "Lava Crates", visibility: "public" });
  const chainC = creditChain(store, c.gameId, pubs.get);
  assert.deepEqual(chainC, [
    { gameId: b.gameId, version: "bp-v1", title: "Crate Quest on Ice", authors: ["Cy", "Dee"], status: "ok" },
    { gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"], status: "ok" },
  ]);

  // The export README keeps the chain; each generation credits only its own makers.
  const zipC = (await exportGame(store, c.gameId, "bp-v1")).zip;
  const readme = readZipFile(zipC, `${c.gameId}/README.md`);
  assert.match(readme, /## Remix of\n\n- Remix of "Crate Quest on Ice" by Cy, Dee \(`crate-quest-remix` version `bp-v1`\)\n- which remixed "Crate Quest" by Ana, Ben \(`crate-quest` version `bp-v1`\)/);
  const credits = readme.split("## Credits")[1].split("## Licenses")[0];
  assert.match(credits, /- Eve/);
  assert.doesNotMatch(credits, /Ana|Ben|Cy|Dee/, "earlier makers are in the chain, not in this game's credits");
  // Licenses and kit attribution carried over.
  assert.match(readme, /Copied from the Tiny template \(MIT\)/);
  assert.match(readme, /`LICENSE`/);
  assert.match(readme, /assets\/generated\/sprite\/crate\.png \| placeholder \| shapes \| BuildParty placeholder: free for any use/);
  assert.ok(zipNames(zipC).includes(`${c.gameId}/recipe/GameSoul.md`));

  // Counts and the Remixes tab.
  assert.deepEqual(remixesOf(store, "crate-quest", pubs.get), { count: 1, public: [{ gameId: b.gameId, title: "Crate Quest on Ice", authors: ["Cy", "Dee"], version: "bp-v1" }] });
  const info = remixInfo(store, b.gameId, pubs.get);
  assert.equal(info.remixCount, 1);
  assert.deepEqual(info.remixes.map((r) => r.gameId), [c.gameId]);
  // A private remix counts but isn't listed.
  const d = createRemix(store, pubs.get, { gameId: "crate-quest" });
  pubs.publish(d.gameId, { version: "main", title: "Secret", visibility: "private" });
  assert.equal(remixesOf(store, "crate-quest", pubs.get).count, 2);
  assert.equal(remixesOf(store, "crate-quest", pubs.get).public.length, 1);

  // Frozen: renaming or re-crediting the original later changes nothing in the remixes.
  store.credit("crate-quest", "Zed");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Renamed", visibility: "public" });
  assert.deepEqual(
    store.meta(c.gameId).remixOf?.chain.map(({ createdAt: _c, ...l }) => l),
    [{ gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"] }],
  );
  assert.equal(creditChain(store, c.gameId, pubs.get)[1].title, "Crate Quest");
});

test("unpublishing or deleting the original: the remix keeps working, the credit shows original removed", async () => {
  const { store, pubs } = original();
  const b = createRemix(store, pubs.get, { gameId: "crate-quest" });
  store.credit(b.gameId, "Cy");
  store.tag(b.gameId, "bp-v1");
  pubs.publish(b.gameId, { version: "bp-v1", title: "Ice", visibility: "public" });
  const c = createRemix(store, pubs.get, { gameId: b.gameId });
  store.tag(c.gameId, "bp-v1");

  pubs.unpublish("crate-quest");
  assert.deepEqual(creditChain(store, c.gameId, pubs.get), [
    { gameId: b.gameId, version: "bp-v1", title: "Ice", authors: ["Cy"], status: "ok" },
    { authors: ["Ana", "Ben"], status: "removed" },
  ]);
  // Still playable: its own repo, workspace and version checkout; still exports.
  assert.ok(store.files(c.gameId, "bp-v1").includes("project.godot"));
  assert.ok(store.checkout(c.gameId, "bp-v1"));
  assert.ok((await exportGame(store, c.gameId, "bp-v1")).zip.length > 0);
  // The export README marks the unpublished original too (the party server passes the same rule).
  const live = (l: Parameters<typeof linkLive>[1]) => linkLive(store, l, pubs.get);
  const readme1 = readZipFile((await exportGame(store, c.gameId, "bp-v1", { creditLive: live })).zip, `${c.gameId}/README.md`);
  assert.match(readme1, /- Remix of "Ice" by Cy \(`crate-quest-remix` version `bp-v1`\)\n/);
  assert.match(readme1, /"Crate Quest" by Ana, Ben \(`crate-quest` version `bp-v1`\) \(original removed\)/);
  // The unpublished original can't be remixed any more.
  assert.throws(() => createRemix(store, pubs.get, { gameId: "crate-quest" }), (e: unknown) => e instanceof RemixError && e.code === "not-published");

  // Deleted outright (soft delete) and the middle one unpublished: both removed, remixes still work.
  store.delete("crate-quest");
  pubs.unpublish(b.gameId);
  assert.deepEqual(creditChain(store, c.gameId, pubs.get), [
    { authors: ["Cy"], status: "removed" },
    { authors: ["Ana", "Ben"], status: "removed" },
  ]);
  assert.ok(store.files(b.gameId, "bp-v1").includes("project.godot"));
  assert.ok(store.checkout(c.gameId, "bp-v1"));
  const readme = readZipFile((await exportGame(store, c.gameId, "bp-v1")).zip, `${c.gameId}/README.md`);
  assert.match(readme, /"Crate Quest" by Ana, Ben \(`crate-quest` version `bp-v1`\) \(original removed\)/);
});

test("only the published version of a public game can be remixed (friends-only games stay with their friends)", () => {
  const { store, pubs } = original();
  assert.throws(() => createRemix(store, pubs.get, { gameId: "crate-quest", version: "main" }), (e: unknown) => e instanceof RemixError && e.code === "bad-version");
  assert.throws(() => createRemix(store, pubs.get, { gameId: "nope" }), (e: unknown) => e instanceof RemixError && e.code === "not-found");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "private" });
  assert.throws(() => createRemix(store, pubs.get, { gameId: "crate-quest" }), (e: unknown) => e instanceof RemixError && e.code === "not-published");
  assert.throws(() => remixInfo(store, "crate-quest", pubs.get), (e: unknown) => e instanceof RemixError && e.code === "not-published");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "friends" });
  assert.throws(() => createRemix(store, pubs.get, { gameId: "crate-quest" }), (e: unknown) => e instanceof RemixError && e.code === "not-published");
  assert.throws(() => remixInfo(store, "crate-quest", pubs.get), (e: unknown) => e instanceof RemixError && e.code === "not-published");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public" });
  assert.equal(createRemix(store, pubs.get, { gameId: "crate-quest", version: "bp-v1" }).gameId, "crate-quest-remix");
  // Ids never collide.
  assert.equal(createRemix(store, pubs.get, { gameId: "crate-quest" }).gameId, "crate-quest-remix-2");
});

test("a new game that reuses a deleted original's id is not the original", () => {
  const { store, pubs } = original();
  const b = createRemix(store, pubs.get, { gameId: "crate-quest" });
  store.delete("crate-quest");
  // Someone else makes and publishes a different "crate-quest".
  store.create("crate-quest", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Zed"] });
  store.tag("crate-quest", "bp-v1");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Totally Different", visibility: "public" });
  assert.deepEqual(creditChain(store, b.gameId, pubs.get), [{ authors: ["Ana", "Ben"], status: "removed" }]);
  assert.deepEqual(remixesOf(store, "crate-quest", pubs.get), { count: 0, public: [] });
});

test("discardRemix removes a failed request's remix for good (no .trash copy)", () => {
  const { store, root, pubs } = original();
  const b = createRemix(store, pubs.get, { gameId: "crate-quest" });
  store.checkout(b.gameId, "main");
  discardRemix(store, b.gameId);
  assert.equal(store.exists(b.gameId), false);
  assert.deepEqual(store.trash(), []);
  assert.equal(existsSync(join(root, b.gameId)), false);
  discardRemix(store, "crate-quest"); // never an original
  assert.ok(store.exists("crate-quest"));
});
