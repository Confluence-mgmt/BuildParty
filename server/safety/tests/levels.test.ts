/** T-31 content levels: order, gates, the gallery default, prompt rules, stored levels per party, game and viewer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { allowedLevels, fits, imageLevelRule, levelRule, maxLevel, parseLevel, SafetyStore, viewerSees } from "../src/index.ts";

test("content levels: order, gates, gallery default, prompt rules", () => {
  assert.deepEqual(allowedLevels(), ["everyone"], "the gallery shows Everyone by default");
  assert.deepEqual(allowedLevels("teen"), ["everyone", "teen"]);
  assert.deepEqual(allowedLevels("mature"), ["everyone", "teen", "mature"]);
  assert.equal(viewerSees(undefined, "teen"), false);
  assert.equal(viewerSees("teen", "teen"), true);
  assert.equal(viewerSees("teen", "mature"), false);
  assert.equal(fits("teen", "everyone"), false);
  assert.equal(fits("everyone", "mature"), true);
  assert.equal(maxLevel("teen", "everyone"), "teen");
  assert.equal(parseLevel("adults-only"), "everyone");
  for (const l of ["everyone", "teen", "mature"] as const) {
    assert.match(levelRule(l), /Never, at any level: sexual content involving minors/);
    assert.ok(imageLevelRule(l).length > 20);
  }
  assert.match(levelRule("everyone"), /no blood, no swearing/);
  assert.match(imageLevelRule("mature"), /no nudity/);

  const s = new SafetyStore(new Database(":memory:"));
  assert.equal(s.partyLevel("p"), "everyone");
  assert.equal(s.gameLevel("g"), "everyone");
  s.setLevel("party", "p", "mature");
  assert.equal(s.gameLevel("g", "p"), "mature");
  s.setLevel("game", "g", "teen");
  assert.equal(s.gameLevel("g", "p"), "teen", "the game's own level wins");
  assert.equal(s.viewerLevel(undefined), "everyone");
});
