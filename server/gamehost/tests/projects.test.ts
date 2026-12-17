// T-28: a party's own game runs from the game store; other games from the worlds folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { godotLaunch } from "../src/index.ts";

function project(dir: string): string {
  mkdirSync(join(dir, ".godot"), { recursive: true });
  writeFileSync(join(dir, "project.godot"), "config_version=5\n");
  return dir;
}

test("the store's folder wins over the worlds folder; versions reach the resolver; a hot-reload folder wins over both", () => {
  const root = mkdtempSync(join(tmpdir(), "bp-projects-"));
  const worlds = join(root, "worlds");
  project(join(worlds, "mp-smoke"));
  project(join(worlds, "crate-game"));
  const storeDir = project(join(root, "store", "crate-game"));
  const asked: string[] = [];
  const launch = godotLaunch("godot", worlds, (slug, version) => {
    asked.push(`${slug}@${version}`);
    return slug === "crate-game" ? storeDir : undefined;
  });
  const base = { port: 9100, token: "t", maxPlayers: 6 };
  const path = (spec: ReturnType<typeof launch>) => spec!.args[spec!.args.indexOf("--path") + 1];
  assert.equal(path(launch({ ...base, gameSlug: "crate-game", version: "bp-v2" })), storeDir);
  assert.equal(path(launch({ ...base, gameSlug: "mp-smoke" })), join(worlds, "mp-smoke"));
  assert.equal(path(launch({ ...base, gameSlug: "crate-game", projectDir: "/reload/v3" })), "/reload/v3");
  assert.equal(launch({ ...base, gameSlug: "nowhere" }), undefined);
  assert.deepEqual(asked, ["crate-game@bp-v2", "mp-smoke@main", "nowhere@main"]);
  // Without a resolver nothing changes (T-22 behaviour).
  assert.equal(path(godotLaunch("godot", worlds)({ ...base, gameSlug: "crate-game" })), join(worlds, "crate-game"));
});
