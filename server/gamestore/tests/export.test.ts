import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { exportGame, isExported, isRecipe } from "../src/export.ts";
import { newStore, tinyKit, tmp, unzipTo, write, zipNames } from "./helpers.ts";

function madeGame() {
  const { store } = newStore();
  store.create("crate-game", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana", "Ben"] });
  const ws = store.workspace("crate-game");
  write(ws, ".buildparty/GameSoul.md", "# Crate game\n");
  write(ws, ".buildparty/style-bible.md", "# Style\n");
  write(ws, ".buildparty/plan.json", '{"version":1}\n');
  write(ws, ".buildparty/style-frames/frame-1.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  write(ws, ".buildparty/demos/P-01.json", "{}\n");
  write(
    ws,
    ".buildparty/assets.json",
    JSON.stringify({ version: 1, assets: [{ file: "assets/generated/hero.png", provider: "placeholder", model: "shapes", license: "CC0 (made by BuildParty)" }] }),
  );
  // Server internals and secrets that must never leave.
  write(ws, ".buildparty/tokens.json", '{"host":"secret-host-token"}');
  write(ws, ".buildparty/runs/r1/harness.log", "internal log");
  write(ws, ".buildparty/prompts/.env", "ANTHROPIC_API_KEY=sk-ant-xxx");
  write(ws, ".env", "SECRET=1");
  write(ws, "config/.env.local", "SECRET=2");
  write(ws, "certs/server.pem", "-----BEGIN PRIVATE KEY-----");
  write(ws, "signing.keystore", "ks");
  write(ws, "addons/buildparty_ci/ci.gd", "extends Node");
  write(ws, "assets/generated/hero.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  write(ws, "player.gd", "extends Node2D\n");
  store.commit("crate-game", "Build the crate game", { name: "Cy", email: "cy@example.com" });
  store.tag("crate-game", "v1");
  // Not committed: never in an export.
  write(ws, "uncommitted.gd", "extends Node\n");
  return store;
}

test("the export zip has the project at the tag, the recipe and a README, and nothing private", async () => {
  const store = madeGame();
  const r = await exportGame(store, "crate-game", "v1");
  assert.equal(r.filename, "crate-game-v1.zip");
  const names = zipNames(r.zip);
  for (const want of [
    "crate-game/project.godot",
    "crate-game/main.tscn",
    "crate-game/player.gd",
    "crate-game/LICENSE",
    "crate-game/KIT.md",
    "crate-game/assets/generated/hero.png",
    "crate-game/README.md",
    "crate-game/recipe/.gdignore",
    "crate-game/recipe/GameSoul.md",
    "crate-game/recipe/style-bible.md",
    "crate-game/recipe/plan.json",
    "crate-game/recipe/assets.json",
    "crate-game/recipe/style-frames/frame-1.png",
    "crate-game/recipe/demos/P-01.json",
  ]) {
    assert.ok(names.includes(want), `missing ${want} in ${names.join(", ")}`);
  }
  for (const n of names) {
    assert.doesNotMatch(n, /tokens\.json|runs\/|\.env|\.pem$|\.keystore$|buildparty_ci|uncommitted|\.godot\/|\/\.buildparty\//, n);
  }
  const dir = join(tmp(), "out");
  unzipTo(r.zip, dir);
  const all = names.filter((n) => !n.endsWith("/")).map((n) => readFileSync(join(dir, n), "utf8")).join("\n");
  assert.doesNotMatch(all, /secret-host-token|sk-ant-|PRIVATE KEY|internal log/);
});

test("the README names the kit, its attribution, credits, licenses, assets and recipe", async () => {
  const store = madeGame();
  const r = await exportGame(store, "crate-game", "v1");
  const dir = join(tmp(), "out");
  unzipTo(r.zip, dir);
  const readme = readFileSync(join(dir, "crate-game/README.md"), "utf8");
  assert.match(readme, /^# crate-game/);
  assert.match(readme, /version `v1`/);
  assert.match(readme, /Godot 4\.6\.3/);
  assert.match(readme, /`tiny` kit/);
  assert.match(readme, /Copied from the Tiny template \(MIT\)/);
  assert.match(readme, /- Ana\n- Ben\n- Cy/);
  assert.match(readme, /`LICENSE`/);
  assert.match(readme, /\| assets\/generated\/hero\.png \| placeholder \| shapes \| CC0 \(made by BuildParty\) \|/);
  assert.match(readme, /`recipe\/GameSoul\.md`/);
});

test("export of main is the last commit; a game with its own README.md gets BUILDPARTY.md", async () => {
  const { store } = newStore();
  store.create("own-readme", { fromKit: tinyKit({ "README.md": "# Mine\n" }) });
  const r = await exportGame(store, "own-readme");
  const names = zipNames(r.zip);
  assert.ok(names.includes("own-readme/README.md"));
  assert.ok(names.includes("own-readme/BUILDPARTY.md"));
  assert.match(r.filename, /^own-readme-[0-9a-f]{10}\.zip$/);
  await assert.rejects(() => exportGame(store, "own-readme", "v404"), /no version v404/);
  await assert.rejects(() => exportGame(store, "nope"), /no game nope/);
});

test("recipe and export filters", async () => {
  assert.ok(isRecipe(".buildparty/GameSoul.md"));
  assert.ok(isRecipe(".buildparty/style-frames/a.png"));
  assert.ok(!isRecipe(".buildparty/tokens.json"));
  assert.ok(!isRecipe(".buildparty/prompts/.env"));
  assert.ok(!isRecipe(".buildparty/prompts/key.pem"));
  assert.ok(isExported("scenes/a.tscn"));
  assert.ok(!isExported(".godot/x"));
  assert.ok(!isExported("a/.env.production"));
  assert.ok(!isExported(".buildparty/GameSoul.md"));
});

test("secrets in any letter case and nested private folders stay out of the zip", async () => {
  const { store } = newStore();
  store.create("leaky", { fromKit: tinyKit() });
  const ws = store.workspace("leaky");
  const bad = [
    ".ENV",
    "sub/.Env.local",
    "certs/server.PEM",
    "sub/.buildparty/party.json",
    ".Buildparty/board.json",
    "addons/foo/export_credentials.CFG",
    "a/.GODOT/x.bin",
    "keys/id_RSA",
    "ADDONS/BuildParty_CI/ci.gd",
  ];
  for (const f of bad) write(ws, f, "secret-value");
  write(ws, ".buildparty/prompts/.ENV", "secret-value");
  write(ws, ".buildparty/prompts/p1.md", "a prompt");
  write(ws, "keep/notes.md", "fine");
  store.commit("leaky", "leaks");
  const r = await exportGame(store, "leaky");
  const names = zipNames(r.zip);
  for (const f of bad) assert.ok(!names.some((n) => n.toLowerCase() === `leaky/${f}`.toLowerCase()), `${f} leaked`);
  assert.ok(!names.some((n) => /\.env/i.test(n)), names.join(","));
  assert.ok(names.includes("leaky/recipe/prompts/p1.md"));
  assert.ok(names.includes("leaky/keep/notes.md"));
  const dir = join(tmp(), "out");
  unzipTo(r.zip, dir);
  const all = names.filter((n) => !n.endsWith("/")).map((n) => readFileSync(join(dir, n), "utf8")).join("\n");
  assert.doesNotMatch(all, /secret-value/);
});
