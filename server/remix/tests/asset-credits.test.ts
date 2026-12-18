/**
 * T-52b acceptance: library asset licences at remix time. Class B (CC-BY)
 * credit lines carry into the remix (frozen in remixOf.assetCredits, and the
 * asset's own manifest line comes along in the snapshot), through a second
 * remix, and into the export README; class C assets and uploads block a remix.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { exportGame } from "../../gamestore/src/index.ts";
import { newStore, tinyKit, write } from "../../gamestore/tests/helpers.ts";
import { assetCreditsOf, createRemix, FilePublications, remixInfo, RemixError } from "../src/index.ts";
import { readZipFile } from "./helpers.ts";

const ROCK = '"rock" by Sam Painter, https://example.org/rock, CC-BY-4.0';
const BARREL = '"barrel" by Kenney, https://kenney.nl/assets/tiny-dungeon, CC0-1.0';
const line = (id: string, file: string, cls: "A" | "B" | "C", spdx: string, credit: string, source = "community") => ({
  id,
  kind: "2d",
  source,
  pack: "p",
  name: id.split("/").pop(),
  format: "png",
  file,
  resPath: `res://${file}`,
  files: [file],
  spdx,
  licenceClass: cls,
  author: "Sam Painter",
  credit,
  pageUrl: "https://example.org/rock",
  sha256: "0".repeat(64),
  importedAt: "2026-12-17T00:00:00.000Z",
});
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function original() {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("rock-garden", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana"] });
  const ws = store.workspace("rock-garden");
  write(ws, ".buildparty/GameSoul.md", "# Rock Garden\n\n**Pitch:** Stack rocks.\n");
  write(ws, "assets/library/community/p/rock.png", PNG);
  write(ws, "assets/library/kenney/p/barrel.png", PNG);
  write(
    ws,
    ".buildparty/assets.json",
    JSON.stringify({
      version: 1,
      assets: [],
      library: [line("community/p/rock", "assets/library/community/p/rock.png", "B", "CC-BY-4.0", ROCK), line("kenney/p/barrel", "assets/library/kenney/p/barrel.png", "A", "CC0-1.0", BARREL, "kenney")],
    }),
  );
  store.commit("rock-garden", "rocks");
  store.tag("rock-garden", "bp-v1");
  pubs.publish("rock-garden", { version: "bp-v1", title: "Rock Garden", visibility: "public" });
  return { store, pubs };
}

test("class B credits carry into a remix, survive the remix dropping the asset line, reach a remix of the remix and its export", async () => {
  const { store, pubs } = original();
  assert.deepEqual(remixInfo(store, "rock-garden", pubs.get).blockers, []);
  const r = createRemix(store, pubs.get, { gameId: "rock-garden" });
  assert.deepEqual(r.meta.remixOf?.assetCredits, [{ id: "community/p/rock", line: ROCK }], "only class B lines are frozen");
  // The asset and its manifest line came along in the snapshot.
  const ws = store.workspace(r.gameId);
  assert.ok(store.files(r.gameId, "main").includes("assets/library/community/p/rock.png"));

  // The remixers drop the asset's line by hand (and the file): the credit stays required.
  write(ws, ".buildparty/assets.json", JSON.stringify({ version: 1, assets: [], library: [] }));
  rmSync(join(ws, "assets", "library"), { recursive: true });
  store.commit(r.gameId, "drop the rock line");
  assert.deepEqual(assetCreditsOf(store.read(r.gameId, ".buildparty/assets.json", "main").toString("utf8"), store.meta(r.gameId)), [{ id: "community/p/rock", line: ROCK }]);

  const zip = (await exportGame(store, r.gameId, "main")).zip;
  const readme = readZipFile(zip, `${r.gameId}/README.md`);
  assert.match(readme, /## Asset credits/);
  assert.ok(readme.includes(`- ${ROCK}`), readme);

  // A remix of the remix keeps the line too.
  store.tag(r.gameId, "bp-v1");
  pubs.publish(r.gameId, { version: "bp-v1", title: "Rock Garden Remix", visibility: "public" });
  const r2 = createRemix(store, pubs.get, { gameId: r.gameId });
  assert.deepEqual(r2.meta.remixOf?.assetCredits, [{ id: "community/p/rock", line: ROCK }]);
});

test("the original's export README lists required credits and CC0 thanks", async () => {
  const { store } = original();
  const readme = readZipFile((await exportGame(store, "rock-garden", "bp-v1")).zip, "rock-garden/README.md");
  const section = readme.split("## Asset credits")[1]!.split("## Licenses")[0]!;
  assert.match(section, /Required credits \(CC-BY[^\n]*\n\n- "rock" by Sam Painter/);
  assert.match(section, /Thanks \(CC0[^\n]*\n\n- "barrel" by Kenney/);
});

test("a class C asset or an uploaded file blocks a remix, with the licence check's reason and fix", () => {
  const { store, pubs } = original();
  const ws = store.workspace("rock-garden");
  write(ws, "assets/uploads/knight.png", PNG);
  store.commit("rock-garden", "my own knight");
  store.tag("rock-garden", "bp-v2");
  pubs.publish("rock-garden", { version: "bp-v2", title: "Rock Garden", visibility: "public" });
  const info = remixInfo(store, "rock-garden", pubs.get);
  assert.equal(info.blockers[0]?.file, "assets/uploads/knight.png");
  assert.match(info.blocked!, /^This game can't be remixed: "knight\.png" is an asset a friend uploaded, so it is private only/);
  assert.match(info.blocked!, /Swap it for a free library asset/);
  assert.throws(() => createRemix(store, pubs.get, { gameId: "rock-garden" }), (e: unknown) => e instanceof RemixError && e.code === "license");
  assert.equal(store.list().length, 1, "no remix game was made");
});
