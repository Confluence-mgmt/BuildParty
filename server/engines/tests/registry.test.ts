// T-34: which engine a game uses; old files (no engine field) are Godot games.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import { engineFor, engineOf, gameEngine, getEngine, registeredEngines } from "../registry.ts";
import { DEFAULT_ENGINE, ENGINE_IDS } from "../types.ts";

const tmp = mkdtempSync(join(tmpdir(), "bp-engines-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const game = (name: string, files: Record<string, string>) => {
  const dir = join(tmp, name);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
};

describe("engine registry", () => {
  it("defaults to Godot and has a Godot adapter", () => {
    assert.equal(DEFAULT_ENGINE, "godot");
    assert.deepEqual(registeredEngines(), ["godot"]);
    assert.equal(getEngine().id, "godot");
  });

  it("refuses an engine with no adapter yet, by name", () => {
    assert.throws(() => getEngine("roblox"), /no engine adapter for roblox/);
  });

  it("reads the engine field, and treats a missing one as Godot", () => {
    assert.equal(engineOf({}), "godot");
    assert.equal(engineOf(undefined), "godot");
    assert.equal(engineOf({ engine: "roblox" }), "roblox");
    assert.throws(() => engineOf({ engine: "unity9" }), /unknown engine/);
  });

  it("finds a game's engine in plan.json, then GameSoul.md, else Godot", () => {
    assert.equal(gameEngine(game("bare", { "project.godot": "" })), "godot");
    assert.equal(gameEngine(game("plan", { ".buildparty/plan.json": JSON.stringify({ version: 1, engine: "roblox" }) })), "roblox");
    assert.equal(gameEngine(game("old-plan", { ".buildparty/plan.json": JSON.stringify({ version: 1 }), ".buildparty/GameSoul.md": "- **Engine:** roblox\n" })), "roblox");
    assert.equal(gameEngine(game("soul", { ".buildparty/GameSoul.md": "# X\n\n## Build\n\n- **Genre:** platformer\n" })), "godot");
    assert.equal(engineFor(game("godot", { "project.godot": "" })).id, "godot");
    assert.throws(() => gameEngine(game("unknown", { ".buildparty/plan.json": JSON.stringify({ version: 1, engine: "unity" }) })), /unknown engine/);
    assert.throws(() => gameEngine(game("unknown-soul", { ".buildparty/GameSoul.md": "- **Engine:** unity\n" })), /unknown engine/);
  });

  it("old example games from the flow (no engine line) load as Godot", () => {
    for (const ex of ["creature-quest", "rooftop-post", "sky-forge"]) {
      const dir = join(REPO_ROOT, "server/flow/examples", ex);
      assert.equal(gameEngine(dir), "godot", ex);
    }
  });

  it("the flow's schemas allow exactly the engine ids the adapters know", () => {
    for (const s of ["plan", "gamesoul"]) {
      const schema = JSON.parse(readFileSync(join(REPO_ROOT, `server/flow/schema/${s}.schema.json`), "utf8"));
      assert.deepEqual(schema.properties.engine.enum, [...ENGINE_IDS], s);
      assert.ok(!schema.required.includes("engine"), `${s}: engine must stay optional (old files)`);
    }
  });
});
