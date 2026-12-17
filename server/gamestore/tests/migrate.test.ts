import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { adoptFolders, gameFoldersOn, migrateFromMonorepo } from "../src/migrate.ts";
import { git } from "../src/git.ts";
import { freeze } from "../../agents/feedback/src/versions.ts";
import { newStore, sh, tmp, write } from "./helpers.ts";

/**
 * A fixture shaped like BuildParty: main has games/smoke and games/_kits; the
 * studio pushed studio/<slug>-<run> branches that add games/<slug>.
 */
function fixtureMonorepo() {
  const repo = join(tmp(), "BuildParty");
  mkdirSync(repo, { recursive: true });
  sh(repo, "init", "-q", "-b", "main");
  write(repo, "games/smoke/project.godot", "config_version=5\n");
  write(repo, "games/_kits/platformer/project.godot", "config_version=5\n");
  write(repo, "server/app/x.ts", "export {}\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-q", "-m", "main");
  // Studio run 1: two commits on games/crate-doors, plus an unrelated file.
  sh(repo, "checkout", "-q", "-b", "studio/crate-doors-50008466831");
  write(repo, "games/crate-doors/project.godot", "config_version=5\n");
  write(repo, "games/crate-doors/.buildparty/plan.json", JSON.stringify({ version: 1, kit: { slug: "2d-grid-puzzle" } }));
  sh(repo, "add", "-A");
  sh(repo, "-c", "user.name=buildparty-studio", "commit", "-q", "-m", "Studio: Crate Doors (crate-doors)", "--date=2026-12-17T08:00:00Z");
  write(repo, "games/crate-doors/level.gd", "extends Node\n");
  write(repo, "server/app/x.ts", "export const changed = 1\n");
  sh(repo, "add", "-A");
  sh(repo, "-c", "user.name=buildparty-studio", "commit", "-q", "-m", "Studio: level", "--date=2026-12-17T08:05:00Z");
  // Studio run 2: a different game that also picked the slug crate-doors.
  sh(repo, "checkout", "-q", "main");
  sh(repo, "checkout", "-q", "-b", "studio/crate-doors-50036292369");
  write(repo, "games/crate-doors/project.godot", 'config_version=5\nconfig/name="Other"\n');
  sh(repo, "add", "-A");
  sh(repo, "commit", "-q", "-m", "Studio: Other crates");
  // Studio run 3: a third game.
  sh(repo, "checkout", "-q", "main");
  sh(repo, "checkout", "-q", "-b", "studio/robot-swarm-50008470073");
  write(repo, "games/robot-swarm/project.godot", "config_version=5\n");
  sh(repo, "add", "-A");
  sh(repo, "commit", "-q", "-m", "Studio: Robot Swarm");
  sh(repo, "checkout", "-q", "main");
  return repo;
}

test("migration moves each studio game into its own repo with its history, and only its folder", () => {
  const repo = fixtureMonorepo();
  const { store } = newStore();
  assert.deepEqual(gameFoldersOn(repo, "refs/heads/studio/crate-doors-50008466831"), ["crate-doors"]);
  const r = migrateFromMonorepo(store, { repo });
  assert.deepEqual(
    r.map((i) => [i.ref.replace("refs/heads/", ""), i.id, i.status, i.commits]),
    [
      ["studio/crate-doors-50008466831", "crate-doors", "migrated", 2],
      ["studio/crate-doors-50036292369", "crate-doors-r50036292369", "migrated", 1],
      ["studio/robot-swarm-50008470073", "robot-swarm", "migrated", 1],
    ],
  );
  // History: two commits, authors, dates and messages kept, only the game's files.
  const log = git(["log", "--format=%an|%aI|%s", "main"], { gitDir: store.repoDir("crate-doors") }).split("\n");
  assert.equal(log.length, 2);
  assert.match(log[0], /^buildparty-studio\|2026-12-17T08:05:00(Z|\+00:00)\|Studio: level$/);
  assert.match(log[1], /^buildparty-studio\|2026-12-17T08:00:00(Z|\+00:00)\|Studio: Crate Doors/);
  assert.deepEqual(store.files("crate-doors").sort(), [".buildparty/plan.json", "level.gd", "project.godot"]);
  assert.equal(store.meta("crate-doors").origin, "migrated");
  assert.equal(store.meta("crate-doors").kit?.name, "2d-grid-puzzle");
  assert.match(store.read("crate-doors-r50036292369", "project.godot").toString(), /Other/);
  assert.ok(existsSync(join(store.workspace("robot-swarm"), "project.godot")));
  // BuildParty's own games never move.
  assert.ok(!store.exists("smoke"));
  // The temporary refs are gone from the source repo.
  assert.equal(git(["for-each-ref", "refs/buildparty-migrate/"], { cwd: repo }), "");
});

test("running the migration again changes nothing", () => {
  const repo = fixtureMonorepo();
  const { store } = newStore();
  migrateFromMonorepo(store, { repo });
  const heads = store.list().map((m) => store.resolve(m.id));
  const again = migrateFromMonorepo(store, { repo });
  assert.ok(again.every((i) => i.status === "skipped"), JSON.stringify(again));
  assert.deepEqual(store.list().map((m) => store.resolve(m.id)), heads);
});

test("dry run reports and writes nothing", () => {
  const repo = fixtureMonorepo();
  const { store } = newStore();
  const r = migrateFromMonorepo(store, { repo, dryRun: true });
  assert.equal(r.filter((i) => i.status === "migrated").length, 3);
  assert.equal(store.list().length, 0);
});

test("party game folders (plain and T-16 repos) are adopted in place; BuildParty's own data is left alone", () => {
  const { store, root } = newStore();
  write(join(root, "plain-game"), "project.godot", "config_version=5\n");
  const played = join(root, "played-game");
  write(played, "project.godot", "config_version=5\n");
  freeze(played, 1, "Version 1: playtest");
  mkdirSync(join(root, "callouts"), { recursive: true }); // not a game
  writeFileSync(join(root, "callouts", "x.json"), "{}");
  const r = adoptFolders(store);
  assert.deepEqual(r.map((i) => [i.id, i.status]), [["plain-game", "migrated"], ["played-game", "migrated"]]);
  assert.deepEqual(store.listVersions("played-game").map((v) => v.version), ["bp-v1"]);
  assert.ok(existsSync(join(root, "callouts", "x.json")));
  assert.ok(adoptFolders(store).every((i) => i.status === "skipped"));
  assert.equal(readFileSync(join(store.workspace("plain-game"), "project.godot"), "utf8"), "config_version=5\n");
});
