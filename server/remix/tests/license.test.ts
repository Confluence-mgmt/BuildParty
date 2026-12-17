/** T-30 acceptance: the license block (an asset that forbids derivatives stops a remix, with the reason). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { newStore, tinyKit, write } from "../../gamestore/tests/helpers.ts";
import { blockMessage, createRemix, FilePublications, forbidsDerivatives, remixBlockers, remixInfo, RemixError } from "../src/index.ts";

test("licenses that forbid derivatives are recognised; the providers' own licenses are not", () => {
  for (const l of [
    "CC BY-ND 4.0",
    "CC-BY-NC-ND-4.0",
    "cc by-nd 4.0",
    "CC ND",
    "Creative Commons Attribution-NoDerivatives 4.0",
    "No derivatives allowed",
    "All rights reserved",
    "Proprietary, licensed to Ana",
    "May not be modified",
    "Do not modify",
    "may not be edited",
    "No remixing allowed",
    "unmodified redistribution only",
    "Editorial use only",
  ]) {
    assert.ok(forbidsDerivatives(l), l);
  }
  for (const l of [
    "OpenAI output: owned by the customer under OpenAI's terms (commercial use allowed)",
    "FLUX.1 [schnell] (Apache-2.0) on fal.ai: commercial use allowed",
    "BuildParty placeholder: drawn locally from the style bible, no third-party rights, free for any use",
    "CC BY 4.0",
    "CC0",
    "MIT",
    "Second hand art", // "nd" inside words is not ND
    "2ND edition",
    "Brand ND Studio",
  ]) {
    assert.equal(forbidsDerivatives(l), undefined, l);
  }
  assert.deepEqual(remixBlockers(undefined), []);
  assert.equal(remixBlockers("{not json")[0].file, ".buildparty/assets.json");
  // An asset with no license can't be checked: it blocks too.
  const none = remixBlockers(JSON.stringify({ assets: [{ file: "a.png", provider: "upload" }] }));
  assert.equal(none.length, 1);
  assert.equal(blockMessage(none), "This game can't be remixed: a.png has no license, so we can't tell it allows changed copies.");
});

test("remixing a game with a no-derivatives asset is blocked and says why", () => {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("statue-park", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana"] });
  write(
    store.workspace("statue-park"),
    ".buildparty/assets.json",
    JSON.stringify({
      assets: [
        { file: "assets/generated/sprite/tree.png", provider: "fal", license: "FLUX.1 [schnell] (Apache-2.0) on fal.ai: commercial use allowed" },
        { file: "assets/statue.png", provider: "upload", license: "CC BY-ND 4.0" },
      ],
    }),
  );
  store.commit("statue-park", "assets");
  store.tag("statue-park", "bp-v1");
  pubs.publish("statue-park", { version: "bp-v1", title: "Statue Park", visibility: "public" });

  const info = remixInfo(store, "statue-park", pubs.get);
  assert.equal(info.blockers.length, 1);
  assert.equal(info.blocked, "This game can't be remixed: assets/statue.png uses a Creative Commons NoDerivatives (ND) license, which doesn't allow changed copies.");
  assert.throws(
    () => createRemix(store, pubs.get, { gameId: "statue-park" }),
    (e: unknown) => e instanceof RemixError && e.code === "license" && e.blockers[0].file === "assets/statue.png" && /NoDerivatives/.test(e.message),
  );
  assert.equal(store.list().length, 1, "no remix game was made");

  // A later version without the asset can be remixed once it is the published one.
  write(store.workspace("statue-park"), ".buildparty/assets.json", JSON.stringify({ assets: [] }));
  store.commit("statue-park", "drop the statue");
  store.tag("statue-park", "bp-v2");
  pubs.publish("statue-park", { version: "bp-v2", title: "Statue Park", visibility: "public" });
  assert.equal(createRemix(store, pubs.get, { gameId: "statue-park" }).gameId, "statue-park-remix");
});
