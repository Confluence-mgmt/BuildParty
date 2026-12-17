// T-28: the T-05 harness runs on a store workspace (fake models and checks, $0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness } from "../../harness/src/harness.ts";
import { createWorkerCopy, listFiles } from "../../harness/src/workspace.ts";
import { newStore, SMOKE, tmp } from "./helpers.ts";

test("the harness edits a store workspace; the passing change becomes a commit and a version", async () => {
  const { store } = newStore();
  store.create("smoke-copy", { fromKit: SMOKE, kitName: "smoke" });
  const ws = store.workspace("smoke-copy");
  const before = store.resolve("smoke-copy");
  const worker = new FakeWorker([
    (t, i) => {
      assert.notEqual(i.copyDir, ws, "the worker gets a copy, not the workspace");
      assert.ok(!existsSync(join(i.copyDir, ".git")), "a worker copy has no link to the game's history");
      t.write("speed.gd", "extends Node\nconst SPEED = 400\n");
      // A worker that tries to repoint the copy at another repo changes nothing in the store.
      t.write(".git", "gitdir: /tmp/elsewhere\n");
      // ... and a nested repo whose config would run a command is never merged.
      t.write("evil/.git/config", "[core]\n\tfsmonitor = touch /tmp/bp-harness-pwned\n");
      t.write("evil/.git/HEAD", "ref: refs/heads/main\n");
    },
  ]);
  const work = tmp();
  const r = await runHarness(
    { gameDir: ws, task: "make the player faster", artifactsDir: join(work, "out"), workRoot: join(work, "work") },
    { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: new FakeChecks() },
  );
  assert.equal(r.status, "passed", r.failureReport);
  assert.equal(r.merged, true);
  assert.deepEqual(r.attempts[0].changedFiles, ["speed.gd"]);
  assert.ok(!existsSync(join(ws, "evil", ".git")), "a nested .git from a worker is not merged");
  assert.ok(store.isWorkspace("smoke-copy"), "the workspace is still linked to its repo");
  assert.match(readFileSync(join(ws, ".git"), "utf8"), /smoke-copy\.git/);
  const after = store.commit("smoke-copy", "Harness: make the player faster");
  assert.notEqual(after, before);
  store.tag("smoke-copy", "bp-v1");
  assert.match(store.read("smoke-copy", "speed.gd", "bp-v1").toString(), /SPEED = 400/);
});

test("worker copies and tree listings skip .git", () => {
  const { store } = newStore();
  store.create("listing", { fromKit: SMOKE });
  const ws = store.workspace("listing");
  assert.ok(!listFiles(ws).some((f) => f === ".git" || f.startsWith(".git/")));
  const copy = createWorkerCopy(ws, join(tmp(), "copy"));
  assert.ok(!existsSync(join(copy, ".git")));
  assert.ok(existsSync(join(copy, "project.godot")));
});
