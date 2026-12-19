// T-38: the recipe and the gallery's game pages show the engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newStore } from "../../gamestore/tests/helpers.ts";
import { buildRecipe, engineOf } from "../src/recipe.ts";
import { madeGame } from "./fixtures.ts";

test("the recipe says roblox for a Roblox plan, godot for the rest", () => {
  const { store } = newStore();
  const rob = madeGame(store, "sky-hop", { plan: { version: 1, engine: "roblox", revision: 1, lanes: [{ id: "gameplay", name: "Gameplay", ownerId: "director" }], tasks: [] } });
  assert.equal(buildRecipe({ store, gameId: rob.id, version: rob.version }).engine, "roblox");
  const god = madeGame(store, "glow-caves");
  assert.equal(buildRecipe({ store, gameId: god.id, version: god.version }).engine, "godot");
});

test("engineOf reads plan.json first, then the GameSoul line; older games are godot", () => {
  assert.equal(engineOf("- **Engine:** roblox\n"), "roblox");
  assert.equal(engineOf("- **Engine:** godot\n"), "godot");
  assert.equal(engineOf(undefined), "godot");
  assert.equal(engineOf("- **Engine:** godot\n", { engine: "roblox" }), "roblox");
  assert.equal(engineOf("- **Engine:** roblox\n", { engine: "weird" }), "roblox");
});
