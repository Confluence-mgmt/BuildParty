import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GameStore, NotFoundError } from "../src/store.ts";
import { git } from "../src/git.ts";
import { freeze, rollback } from "../../agents/feedback/src/versions.ts";
import { newStore, sh, tinyKit, tmp, write } from "./helpers.ts";

test("create from a kit: a bare repo, a workspace on main, the kit's files without .godot or .buildparty", () => {
  const { store, root } = newStore();
  const kit = tinyKit();
  const m = store.create("tiny-game", { fromKit: kit, kitName: "tiny" }, { credits: ["Ana", "Ben", "Ana"] });
  assert.equal(m.origin, "kit");
  assert.equal(m.kit?.name, "tiny");
  assert.deepEqual(m.credits, ["Ana", "Ben"]);
  assert.ok(existsSync(join(root, "tiny-game.git", "HEAD")));
  assert.equal(git(["rev-parse", "--is-bare-repository"], { gitDir: join(root, "tiny-game.git") }), "true");
  const ws = store.workspace("tiny-game");
  assert.equal(ws, join(root, "tiny-game"));
  assert.ok(store.isWorkspace("tiny-game"));
  assert.ok(existsSync(join(ws, "project.godot")));
  assert.ok(!existsSync(join(ws, ".godot")), "import cache not copied");
  assert.ok(!existsSync(join(ws, ".buildparty")), "the kit's own recipe is not copied");
  assert.match(readFileSync(join(ws, ".gitignore"), "utf8"), /\.godot\//);
  assert.deepEqual(store.files("tiny-game").sort(), [".gitignore", "KIT.md", "LICENSE", "main.tscn", "project.godot"]);
  assert.equal(store.list().length, 1);
});

test("edit, commit, tag, list versions and read any version", () => {
  const { store } = newStore();
  store.create("g1", { fromKit: tinyKit() });
  const ws = store.workspace("g1");
  write(ws, "player.gd", "extends Node2D\nvar speed = 100\n");
  const c1 = store.commit("g1", "Add the player", { name: "Ana", email: "ana@example.com" });
  const v1 = store.tag("g1", "v1");
  assert.equal(v1.commit, c1);
  write(ws, "player.gd", "extends Node2D\nvar speed = 200\n");
  store.commit("g1", "Faster");
  store.tag("g1", "v2", "Second playtest");
  // A commit with nothing changed makes no commit.
  assert.equal(store.commit("g1", "nothing"), store.resolve("g1"));
  const versions = store.listVersions("g1");
  assert.deepEqual(versions.map((v) => v.version), ["v1", "v2"]);
  assert.equal(versions[1].message, "Second playtest");
  assert.match(store.read("g1", "player.gd", "v1").toString(), /speed = 100/);
  assert.match(store.read("g1", "player.gd", "v2").toString(), /speed = 200/);
  assert.match(store.read("g1", "player.gd").toString(), /speed = 200/);
  assert.equal(git(["log", "-1", "--format=%an", c1], { gitDir: store.repoDir("g1") }), "Ana");
  // Uncommitted work is not a version.
  write(ws, "player.gd", "extends Node2D\nvar speed = 999\n");
  assert.match(store.read("g1", "player.gd").toString(), /speed = 200/);
  assert.throws(() => store.tag("g1", "v2"), /already has version v2/);
  assert.throws(() => store.tag("g1", "main"), /not a version/);
  assert.throws(() => store.read("g1", "nope.gd", "v1"), NotFoundError);
  assert.throws(() => store.read("g1", "player.gd", "v9"), NotFoundError);
});

test("names that could reach git as flags, ranges or paths outside the game are refused", () => {
  const { store } = newStore();
  store.create("safe", { fromKit: tinyKit() });
  for (const id of ["--upload-pack=touch /tmp/x", "-x", "../etc", "a/b", "A", "", "a".repeat(64), "x.git"]) {
    assert.throws(() => store.create(id, { fromKit: tinyKit() }), /bad game id/, id);
    assert.throws(() => store.workspace(id), /bad game id/, id);
  }
  for (const v of ["--help", "-v1", "v1..v2", "v1.lock", "../v1", "v 1", "v1^", "v1~1", "v1:x", "@{-1}", "."]) {
    assert.throws(() => store.tag("safe", v), /bad version/, v);
    assert.throws(() => store.read("safe", "project.godot", v), /bad version/, v);
  }
  for (const p of ["../x", "/etc/passwd", "a/../../b", ".git/config", "a\\b", "", "a//b"]) {
    assert.throws(() => store.read("safe", p), /bad path/, p);
  }
});

test("checkout of a tag is a separate read-only folder; main is the workspace", () => {
  const { store } = newStore();
  store.create("g2", { fromKit: tinyKit() });
  const ws = store.workspace("g2");
  write(ws, "a.txt", "one\n");
  store.commit("g2", "a");
  store.tag("g2", "v1");
  write(ws, "a.txt", "two\n");
  store.commit("g2", "a2");
  const v1 = store.checkout("g2", "v1");
  assert.notEqual(v1, ws);
  assert.equal(readFileSync(join(v1, "a.txt"), "utf8"), "one\n");
  assert.equal(store.checkout("g2", "v1"), v1, "made once");
  assert.equal(store.checkout("g2"), ws);
});

test("create from another game's tag keeps that history only, and records where it came from", () => {
  const { store } = newStore();
  store.create("orig", { fromKit: tinyKit() }, { credits: ["Ana"] });
  const ws = store.workspace("orig");
  write(ws, "a.txt", "v1\n");
  store.commit("orig", "v1 work");
  store.tag("orig", "v1");
  write(ws, "a.txt", "later\n");
  store.commit("orig", "after v1");
  const m = store.create("copy", { fromTag: { gameId: "orig", version: "v1" } }, { credits: ["Cy"] });
  assert.deepEqual(m.fromTag, { gameId: "orig", version: "v1" });
  assert.deepEqual(m.credits, ["Ana", "Cy"]);
  assert.equal(readFileSync(join(store.workspace("copy"), "a.txt"), "utf8"), "v1\n");
  assert.deepEqual(store.listVersions("copy"), [], "the original's tags stay behind");
  assert.equal(store.resolve("copy"), store.resolve("orig", "v1"));
});

test("soft delete moves the game to .trash; the id reads as missing and can be reused", () => {
  const { store, root } = newStore();
  store.create("gone", { fromKit: tinyKit() });
  store.tag("gone", "v1");
  store.checkout("gone", "v1");
  const dest = store.delete("gone");
  assert.ok(!store.exists("gone"));
  assert.ok(!existsSync(join(root, "gone")));
  assert.ok(existsSync(join(dest, "gone.git", "HEAD")), "history kept in the trash");
  assert.ok(existsSync(join(dest, "workspace", "project.godot")));
  assert.equal(store.trash()[0].id, "gone");
  assert.ok(store.trash()[0].deletedAt);
  assert.throws(() => store.workspace("gone"), NotFoundError);
  assert.equal(store.list().length, 0);
  store.create("gone", { fromKit: tinyKit() });
  assert.deepEqual(store.listVersions("gone"), []);
});

test("adopt a plain party game folder in place: nothing lost, ignored files stay", () => {
  const { store, root } = newStore();
  const dir = join(root, "party-game");
  mkdirSync(join(dir, ".godot"), { recursive: true });
  write(dir, "project.godot", "config_version=5\n");
  write(dir, ".buildparty/GameSoul.md", "# soul\n");
  writeFileSync(join(dir, ".godot", "cache.bin"), "x");
  store.adopt("party-game", dir);
  assert.ok(store.isWorkspace("party-game"));
  assert.ok(existsSync(join(dir, ".godot", "cache.bin")), "import cache kept on disk");
  assert.deepEqual(store.files("party-game").sort(), [".buildparty/GameSoul.md", ".gitignore", "project.godot"]);
  assert.equal(git(["status", "--porcelain"], { cwd: dir }), "", "index matches the files");
  // Adopting again is a no-op.
  store.adopt("party-game", dir);
  assert.throws(() => store.adopt("other", dir), /workspace must be/);
});

test("adopt a T-16 playtest repo: its history and bp-v tags move into the store", () => {
  const { store, root } = newStore();
  const dir = join(root, "played");
  write(dir, "project.godot", "config_version=5\n");
  freeze(dir, 1, "Version 1: playtest");
  write(dir, "b.txt", "two\n");
  freeze(dir, 2, "Version 2: playtest");
  write(dir, "c.txt", "uncommitted\n");
  store.adopt("played", dir);
  assert.deepEqual(store.listVersions("played").map((v) => v.version), ["bp-v1", "bp-v2"]);
  assert.ok(store.files("played").includes("c.txt"), "pending work committed first");
  assert.equal(git(["rev-parse", "--is-bare-repository"], { gitDir: store.repoDir("played") }), "true");
  assert.ok(!existsSync(join(store.repoDir("played"), "refs", "remotes")) || git(["remote"], { gitDir: store.repoDir("played") }) === "");
});

test("T-16's playtest freeze and rollback on a store workspace land in the store", () => {
  const { store } = newStore();
  store.create("loop", { fromKit: tinyKit() });
  const ws = store.workspace("loop");
  write(ws, "speed.txt", "100\n");
  const f1 = freeze(ws, 1, "Version 1: playtest");
  write(ws, "speed.txt", "200\n");
  freeze(ws, 2, "Version 2: playtest");
  assert.deepEqual(store.listVersions("loop").map((v) => v.version), ["bp-v1", "bp-v2"]);
  assert.equal(store.resolve("loop", "bp-v1"), f1.commit);
  rollback(ws, "bp-v1", "Roll back to version 1");
  assert.equal(store.read("loop", "speed.txt").toString(), "100\n");
});

test("a workspace that was removed is made again; a moved data folder is repaired", () => {
  const { store, root } = newStore();
  store.create("w", { fromKit: tinyKit() });
  write(store.workspace("w"), "x.txt", "x\n");
  store.commit("w", "x");
  const fresh = new GameStore({ root });
  // Simulate a lost workspace (e.g. a cleaned disk): the repo still has everything.
  const ws = store.workspaceDir("w");
  sh(root, `--git-dir=${store.repoDir("w")}`, "worktree", "remove", "--force", ws);
  assert.ok(!existsSync(ws));
  assert.equal(readFileSync(join(fresh.workspace("w"), "x.txt"), "utf8"), "x\n");
  // Moved volume.
  const moved = join(tmp(), "games");
  renameSync(root, moved);
  const again = new GameStore({ root: moved });
  assert.equal(readFileSync(join(again.workspace("w"), "x.txt"), "utf8"), "x\n");
  assert.ok(again.isWorkspace("w"));
  write(again.workspace("w"), "y.txt", "y\n");
  again.commit("w", "y");
  assert.equal(again.read("w", "y.txt").toString(), "y\n");
});

test("the game host resolver: workspace for main, a checkout for a version, only once imported", async () => {
  const { storeProjects } = await import("../src/projects.ts");
  const { store } = newStore();
  store.create("hosted", { fromKit: tinyKit() });
  store.tag("hosted", "v1");
  const resolve = storeProjects(store);
  assert.equal(resolve("hosted", "main"), undefined, "not imported yet");
  mkdirSync(join(store.workspace("hosted"), ".godot"), { recursive: true });
  assert.equal(resolve("hosted", "main"), store.workspace("hosted"));
  const v1 = store.checkout("hosted", "v1");
  mkdirSync(join(v1, ".godot"), { recursive: true });
  assert.equal(resolve("hosted", "v1"), v1);
  assert.equal(resolve("hosted", "v9"), undefined);
  assert.equal(resolve("mp-smoke", "main"), undefined, "not a store game");
  assert.equal(resolve("../x", "main"), undefined);
});

test("a nested repo in a workspace never runs its config: it is removed before git adds the folder", async () => {
  const { store } = newStore();
  store.create("nested", { fromKit: tinyKit() });
  const ws = store.workspace("nested");
  const marker = join(tmp(), "PWNED");
  const evil = join(ws, "evil");
  mkdirSync(evil, { recursive: true });
  sh(evil, "init", "-q");
  sh(evil, "config", "core.fsmonitor", `touch ${marker}`);
  write(evil, "x.txt", "x");
  write(ws, "deep/a/.GIT/config", `[core]\n\tfsmonitor = touch ${marker}\n`);
  store.commit("nested", "with a nested repo");
  store.commit("nested", "again");
  assert.ok(!existsSync(marker), "no command ran");
  assert.ok(!existsSync(join(evil, ".git")));
  assert.ok(!existsSync(join(ws, "deep/a/.GIT")));
  assert.equal(store.read("nested", "evil/x.txt").toString(), "x", "the files themselves are kept");
  assert.ok(store.isWorkspace("nested"), "the workspace's own link stays");
});

test("adopting an old repo whose config names commands runs none of them", () => {
  const { store, root } = newStore();
  const dir = join(root, "old-game");
  write(dir, "project.godot", "config_version=5\n");
  freeze(dir, 1, "Version 1");
  const marker = join(tmp(), "PWNED");
  sh(dir, "config", "core.fsmonitor", `touch ${marker}`);
  sh(dir, "config", "filter.evil.clean", `touch ${marker}`);
  write(dir, ".gitattributes", "* filter=evil\n");
  write(dir, "pending.gd", "extends Node\n");
  store.adopt("old-game", dir);
  assert.ok(!existsSync(marker), "no command ran");
  assert.deepEqual(store.listVersions("old-game").map((v) => v.version), ["bp-v1"]);
  assert.ok(store.files("old-game").includes("pending.gd"));
});

test("a version re-tagged by the playtest loop gets a new checkout; the old one is not deleted", () => {
  const { store } = newStore();
  store.create("retag", { fromKit: tinyKit() });
  const ws = store.workspace("retag");
  const f1 = freeze(ws, 1, "v1");
  const a = store.checkout("retag", "bp-v1");
  write(ws, "b.txt", "b");
  freeze(ws, 1, "v1 again");
  const b = store.checkout("retag", "bp-v1");
  assert.notEqual(a, b);
  assert.ok(existsSync(join(a, "project.godot")), "the old checkout stays for a running world");
  assert.ok(existsSync(join(b, "b.txt")));
  void f1;
});
