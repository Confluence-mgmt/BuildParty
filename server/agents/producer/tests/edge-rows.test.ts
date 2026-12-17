/**
 * T-32b: spec "Edge cases" rows whose behaviour lives in other packages
 * (merge queue T-23, game host T-22, remix T-30), checked end to end here so
 * every row has a scenario test that names it. Mocked everything, $0. The
 * rows the agents own (mid-session join, friend leaves, solo, scope creep,
 * cost runaway...) are in edge-cases.test.ts here and in buddy and director.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MergeQueue } from "../../../mergequeue/src/queue.ts";
import { DirectorResolver, type OwnerQuestion } from "../../../mergequeue/src/director.ts";
import { change, FakeGates, FakeWorld, read, tmp, writeTree } from "../../../mergequeue/tests/helpers.ts";
import { Player, rig, until, type Rig } from "../../../gamehost/tests/helpers.ts";
import { newStore, tinyKit, write } from "../../../gamestore/tests/helpers.ts";
import { creditChain, createRemix, FilePublications } from "../../../remix/src/index.ts";

const PLAYER = 'extends Node\nconst SPEED := 200\n\n\n\nconst HEARTS := 3\nfunc hit():\n\tpass\n';

test("Two friends ask for opposite changes: the lane owner wins inside their lane; across lanes the Director asks both, then the leader or a vote decides", async () => {
  const root = tmp();
  try {
    const live = writeTree(join(root, "live"), { "project.godot": '[application]\nconfig/name="q"\n', "scripts/player.gd": PLAYER });
    const v0 = join(root, "v0");
    cpSync(live, v0, { recursive: true });
    const world = new FakeWorld(["ana", "ben"]);
    world.start(live, "v0");
    const asked: { owner: string; q: OwnerQuestion }[] = [];
    // Ana directs Movement; Ben directs Enemies. Each wants their own version.
    const leaderAsked: string[] = [];
    // T-51: leader mode, Cy leads (and owns neither lane).
    const director = new DirectorResolver({
      ask: async (owner, q) => {
        asked.push({ owner, q });
        return "mine";
      },
      party: () => ({ mode: "leader", leaderId: "cy", members: ["ana", "ben", "cy"] }),
      leaderPick: async (leader) => (leaderAsked.push(leader), "change"),
    });
    const q = new MergeQueue({ game: "g", liveDir: live, liveVersion: "v0", workDir: join(root, "work"), gates: new FakeGates(2), live: world, director, patchSafe: () => true });
    const speed = (n: number) => PLAYER.replace("200", String(n));

    // Inside Ana's lane: her faster hero goes live, nobody else is asked.
    assert.equal((await q.enqueue(change(v0, "v0", "ana-faster", "movement", { "scripts/player.gd": speed(260) }, { ownerId: "ana", title: "Faster hero" }))).status, "merged");
    assert.equal(asked.length, 0, "a lane's own change needs no vote");

    // Ben's lane asks for the opposite (a slower hero) on the same line: the Director asks both owners.
    const ben = await q.enqueue(change(v0, "v0", "ben-slower", "enemies", { "scripts/player.gd": speed(150) }, { ownerId: "ben", title: "Slower hero" }));
    assert.deepEqual(asked.map((a) => a.owner).sort(), ["ana", "ben"], "both friends are asked");
    assert.match(asked[0]!.q.text, /Which version should the game keep: yours, theirs, or either\?/);
    // They disagree: the leader decides (Ben's slower hero), and Ana's version is parked, not dropped.
    assert.deepEqual(leaderAsked, ["cy"]);
    assert.equal(ben.status, "merged");
    assert.match(read(live, "scripts/player.gd"), /SPEED := 150/);
    const d = director.decisions.at(-1)!;
    assert.equal(d.by, "leader");
    assert.match(d.why, /the owners disagreed and cy \(the leader\) picked it/);
    assert.equal(director.parking.get(d.undo!)!.taskId, "ana-faster");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const rigs: Rig[] = [];
after(async () => {
  await Promise.all(rigs.map((r) => r.close()));
});

test("Live world crashes: the world server restarts on the same version, and players rejoin with the same ticket", async () => {
  // The first launch crashes half a second in; the restart stays up.
  const r = await rig({ env: (_id, n) => (n === 1 ? { FAKE_EXIT_AFTER_MS: "500" } : {}) });
  rigs.push(r);
  const { token } = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "bp-v3" });
  await until("running", () => r.manager.view("p1")?.status === "running");
  const first = r.host.pid("p1");
  await until("restarted", () => r.manager.view("p1")?.restarts === 1 && r.manager.view("p1")?.status === "running", 10_000);
  assert.notEqual(r.host.pid("p1"), first, "a new server process");
  assert.equal(r.manager.view("p1")?.version, "bp-v3", "the last good version, not a newer untested one");
  assert.equal(r.manager.view("p1")?.token, token, "the party's ticket still works");
  const p = await Player.join(r.port, "p1", token);
  assert.equal(await p.bump(), 1, "a player is back in the world");
  p.close();
  assert.equal(r.notices.length, 0, "one crash is not news");
});

test("Remixed game deleted by its owner: the remix keeps its own copy and the credit link shows original removed", () => {
  const { store, root } = newStore();
  const pubs = new FilePublications(root);
  store.create("crate-quest", { fromKit: tinyKit(), kitName: "tiny" }, { credits: ["Ana"] });
  write(store.workspace("crate-quest"), ".buildparty/GameSoul.md", "# Crate Quest\n\n**Pitch:** Push crates onto plates\n");
  store.commit("crate-quest", "GameSoul");
  store.tag("crate-quest", "bp-v1");
  pubs.publish("crate-quest", { version: "bp-v1", title: "Crate Quest", visibility: "public" });
  const remix = createRemix(store, pubs.get, { gameId: "crate-quest" });
  store.tag(remix.gameId, "bp-v1");

  store.delete("crate-quest");
  pubs.unpublish("crate-quest");
  assert.deepEqual(creditChain(store, remix.gameId, pubs.get), [{ authors: ["Ana"], status: "removed" }]);
  assert.ok(store.files(remix.gameId, "bp-v1").includes("project.godot"), "the remix's own copy is intact");
  assert.ok(store.checkout(remix.gameId, "bp-v1"));
});
