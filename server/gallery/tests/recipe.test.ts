import { test } from "node:test";
import assert from "node:assert/strict";
import { newStore } from "../../gamestore/tests/helpers.ts";
import { buildRecipe, findKey, funScore, genreOf, isText, nameOf, pitchOf, scrub, scrubFile } from "../src/recipe.ts";
import { assertNoSecrets, madeGame, PNG_1PX } from "./fixtures.ts";

test("redaction: the recipe has the how-it-was-made parts and none of the private ones", () => {
  const { store } = newStore();
  const g = madeGame(store, "glow-caves");
  const r = buildRecipe({ store, gameId: g.id, version: g.version, names: (id) => ({ "m-ana": "Ana" })[id], playtests: [{ n: 1, notes: [{ fun: 4 }, { fun: 5 }, {}] }] });
  const all = JSON.stringify(r);
  assertNoSecrets(all, "the recipe");
  // What it does show.
  assert.match(r.gameSoul!, /^# Glow Caves/);
  assert.match(r.gameSoul!, /\[hidden\] for the level notes/);
  assert.match(r.styleBible!, /password: \[hidden\]/);
  assert.deepEqual(
    r.lanes.map((l) => [l.name, l.owner, l.tasks.map((t) => t.title)]),
    [
      ["Caves", "Ana", ["Torches light the cave"]],
      ["Sound", "Director (AI)", ["Echo music"]],
    ],
  );
  assert.equal(r.planRevision, 2);
  assert.deepEqual(r.planHistory.map((h) => h.name), ["rev-1.json"]);
  assert.deepEqual(r.styleFrames, ["frame-1.png"]);
  assert.deepEqual(r.assets.map((a) => [a.file, a.provider, a.license]), [["assets/generated/torch.png", "placeholder", "CC0 (made by BuildParty)"]]);
  assert.ok(r.prompts.some((p) => p.name === "director.md" && /caves glow/.test(p.text)));
  assert.deepEqual(r.versions.map((v) => v.version), ["bp-v1", "bp-v2"]);
  assert.deepEqual(r.playtests, [{ version: 1, fun: 4.5, answers: 3 }]);
  // Never read at all.
  assert.ok(!/chat|memory|tokens|harness\.log/i.test(JSON.stringify(Object.keys(r))));
});

test("an older version's recipe stops at that version", () => {
  const { store } = newStore();
  madeGame(store, "glow-caves");
  const r = buildRecipe({ store, gameId: "glow-caves", version: "bp-v1" });
  assert.deepEqual(r.versions.map((v) => v.version), ["bp-v1"]);
  assert.equal(r.lanes[0]!.owner, "A friend", "an unknown member is not named by id");
});

test("scrub hides emails, keys, labelled secrets and long tokens, and keeps commit ids and words", () => {
  const out = scrub(
    "mail me at a.b+c@x.io, key sk-ant-api03-abcdefgh, AWS AKIAABCDEFGHIJKLMNOP, token=abc123, api_key: \"zz top\", commit 0123456789abcdef0123456789abcdef01234567, word supercalifragilisticexpialidocious",
  );
  assert.equal(
    out,
    "mail me at [hidden], key [hidden], AWS [hidden], token=[hidden], api_key: [hidden], commit 0123456789abcdef0123456789abcdef01234567, word supercalifragilisticexpialidocious",
  );
});

test("GameSoul helpers and the fun score", () => {
  const soul = "# Glow Caves\n\n**Pitch:** Light the caves.\n\n- **Genre:** Platformer\n";
  assert.equal(nameOf(soul), "Glow Caves");
  assert.equal(pitchOf(soul), "Light the caves.");
  assert.equal(genreOf(soul), "Platformer");
  assert.equal(funScore([{ n: 1, notes: [{ fun: 3 }] }, { n: 2, notes: [{ fun: 4 }, {}] }]), 3.5);
  assert.equal(funScore([]), undefined);
});

test("findKey and scrubFile: keys in project text files are found and scrubbed, binaries are untouched", () => {
  assert.ok(findKey("var k = 'sk-ant-api03-PLANTEDsecretKEY1234567890abcdef'"));
  assert.equal(findKey("extends Node2D\n# commit 1a2b3c4d5e6f\n"), undefined);
  const out = scrubFile(Buffer.from("Ask ana.private@example.com, key AKIAPLANTED000000000\n")).toString("utf8");
  assertNoSecrets(out, "scrubFile");
  assert.match(out, /^Ask /);
  assert.equal(isText(PNG_1PX), false);
  assert.deepEqual(scrubFile(PNG_1PX), PNG_1PX);
});
