import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { allChanged, changedFiles, createWorkerCopy, diffText, mergeBack } from "../src/workspace.ts";
import { scratchGame } from "./helpers.ts";

test("worker copy skips caches; changes are listed, diffed and merged back", () => {
  const g = scratchGame();
  mkdirSync(join(g.game, ".godot/imported"), { recursive: true });
  writeFileSync(join(g.game, ".godot/imported/x"), "cache");
  mkdirSync(join(g.game, "addons/gut"), { recursive: true });
  writeFileSync(join(g.game, "addons/gut/gut.gd"), "gut");
  const copy = createWorkerCopy(g.game, join(g.work, "c", "smoke"));
  assert.equal(existsSync(join(copy, ".godot")), false);
  assert.ok(existsSync(join(copy, "addons/gut/gut.gd")), "GUT is copied so checks run offline");

  writeFileSync(join(copy, "player.gd"), readFileSync(join(copy, "player.gd"), "utf8").replace("240.0", "480.0"));
  writeFileSync(join(copy, "new.gd"), "extends Node\n");
  rmSync(join(copy, "README.md"), { force: true });
  rmSync(join(copy, "export_presets.cfg"));
  writeFileSync(join(copy, "addons/gut/gut.gd"), "changed");

  const c = changedFiles(g.game, copy);
  assert.deepEqual(c, { added: ["new.gd"], modified: ["player.gd"], deleted: ["export_presets.cfg"] });
  const diff = diffText(g.game, copy, c);
  assert.match(diff, /\+const SPEED := 480\.0/);
  assert.doesNotMatch(diff, new RegExp(g.root), "diff paths are relative");

  mergeBack(copy, g.game, c);
  assert.deepEqual(allChanged(changedFiles(g.game, copy)), []);
  assert.equal(existsSync(join(g.game, "export_presets.cfg")), false);
  assert.equal(readFileSync(join(g.game, "addons/gut/gut.gd"), "utf8"), "gut", "addons/gut is never merged");
});
