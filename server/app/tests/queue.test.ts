// T-26: the party's harness runs through the game's merge queue
// (src/queue.ts) and buddy change requests (changeRequest). No Godot: the
// queue's parse check is skipped and there is no running world, so a merge
// only lands in the game folder (the world e2e covers the live part).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { HarnessCall, HarnessOutcome } from "../../agents/producer/src/adapter.ts";
import { changeRequest } from "../src/agents.ts";
import { LiveWorlds } from "../src/live.ts";
import { queuedRunner } from "../src/queue.ts";

const root = mkdtempSync(join(tmpdir(), "bp-app-queue-"));
after(() => rmSync(root, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(name: string) {
  const gamesDir = join(root, name, "games");
  const gameDir = join(gamesDir, "jumpy");
  mkdirSync(join(gameDir, "scripts"), { recursive: true });
  writeFileSync(join(gameDir, "project.godot"), "config_version=5\n");
  writeFileSync(join(gameDir, "scripts/player.gd"), "extends Node\nconst SPEED := 200.0\n\nconst JUMP := -560.0\n");
  writeFileSync(join(gameDir, "scripts/critter.gd"), "extends Node\nconst SPEED := 55.0\n");
  const live = new LiveWorlds({ godot: "godot-not-needed", gamesDir, workDir: join(root, name, "live"), patchDir: join(root, name, "patches"), log: () => undefined });
  const status: string[] = [];
  const claims: { laneId: string; taskId: string; path: string }[] = [];
  const merged: string[][] = [];
  return { gamesDir, gameDir, live, status, claims, merged };
}

function runner(s: ReturnType<typeof setup>, inner: (call: HarnessCall) => Promise<HarnessOutcome>, extra: { partyId?: string; godot?: string } = {}) {
  return queuedRunner({
    partyId: extra.partyId ?? "p_test", live: s.live, inner, workDir: join(s.gamesDir, "..", "queue"),
    ...(extra.godot ? { godot: extra.godot } : {}),
    kind: (c) => (c.taskId.startsWith("t-") ? "callout" : "feature"),
    owner: (laneId) => (laneId === "enemies" ? "m_cy" : undefined),
    who: (laneId) => ({ enemies: "Cy", callouts: "Director" })[laneId],
    claims: () => s.claims.map((c) => ({ ...c })),
    status: (agent, text) => s.status.push(`${agent}: ${text}`),
    claim: (laneId, taskId, path) => s.claims.push({ laneId, taskId, path }),
    onMerged: (ids) => s.merged.push(ids),
  });
}

const call = (gameDir: string, taskId: string, laneId: string, task: string): HarnessCall => ({ gameDir, taskId, laneId, task, acceptance: ["it works"], out: join(gameDir, "..", "..", "out", taskId) });

test("two lanes at once: each run works on its own copy, both changes land in the folder, files are claimed for their lane", async () => {
  const s = setup("two-lanes");
  const seenDirs: string[] = [];
  const run = runner(s, async (c) => {
    seenDirs.push(c.gameDir);
    const f = join(c.gameDir, c.laneId === "enemies" ? "scripts/critter.gd" : "scripts/player.gd");
    const before = readFileSync(f, "utf8");
    await sleep(200);
    writeFileSync(f, c.laneId === "enemies" ? before.replace("55.0", "27.5") : before.replace("-560.0", "-700.0"));
    return { status: "passed" };
  });
  const [a, b] = await Promise.all([run(call(s.gameDir, "t-c1", "callouts", "make jumps higher")), run(call(s.gameDir, "t-c2", "enemies", "make the critter slower"))]);
  assert.equal(a.status, "passed", a.error);
  assert.equal(b.status, "passed", b.error);
  assert.ok(seenDirs.every((d) => d !== s.gameDir), "the harness never works in the live folder");
  assert.match(readFileSync(join(s.gameDir, "scripts/player.gd"), "utf8"), /JUMP := -700\.0/);
  assert.match(readFileSync(join(s.gameDir, "scripts/critter.gd"), "utf8"), /SPEED := 27\.5/);
  assert.deepEqual(s.claims.map((c) => `${c.laneId}:${c.path}`).sort(), ["callouts:scripts/player.gd", "enemies:scripts/critter.gd"]);
  assert.deepEqual(s.merged.flat().sort(), ["t-c1", "t-c2"]);
  assert.ok(s.status.some((l) => /^merge queue: Live version m\d/.test(l)), s.status.join("\n"));
  assert.ok(s.status.some((l) => /^queue:t-c2: Live in version m\d/.test(l)), s.status.join("\n"));
  assert.equal(s.live.queues.has("jumpy"), true, "one queue for the game");
});

test("a run that changed nothing passes with nothing to put live", async () => {
  const s = setup("none");
  const run = runner(s, async () => ({ status: "passed" }));
  const r = (await run(call(s.gameDir, "P-01", "player", "make the kit yours"))) as HarnessOutcome & { live?: { none?: boolean } };
  assert.equal(r.status, "passed");
  assert.equal(r.live?.none, true);
  assert.deepEqual(s.claims, []);
});

test("a failed run never touches the folder", async () => {
  const s = setup("failed");
  const run = runner(s, async (c) => {
    writeFileSync(join(c.gameDir, "scripts/player.gd"), "broken");
    return { status: "failed", error: "the reviewer said no" };
  });
  const r = await run(call(s.gameDir, "P-02", "player", "jump"));
  assert.equal(r.status, "failed");
  assert.match(readFileSync(join(s.gameDir, "scripts/player.gd"), "utf8"), /JUMP := -560\.0/);
});

test("the same lines from two lanes: the second is redone on the new version and lands on top", async () => {
  const s = setup("rework");
  let runs = 0;
  const run = runner(s, async (c) => {
    runs++;
    const f = join(c.gameDir, "scripts/player.gd");
    const before = readFileSync(f, "utf8");
    await sleep(c.taskId === "t-b" ? 400 : 100);
    // Each lane scales what it found (a real worker reads the file it edits).
    writeFileSync(f, before.replace(/SPEED := ([\d.]+)/, (_m, n: string) => `SPEED := ${(Number(n) * (c.taskId === "t-a" ? 2 : 1.5)).toFixed(1)}`));
    return { status: "passed" };
  });
  const [a, b] = await Promise.all([run(call(s.gameDir, "t-a", "callouts", "run faster")), run(call(s.gameDir, "t-b", "player", "run a bit faster"))]);
  assert.equal(a.status, "passed", a.error);
  assert.equal(b.status, "passed", b.error);
  assert.equal(runs, 3, "the second lane's agent ran again on the new version");
  assert.match(readFileSync(join(s.gameDir, "scripts/player.gd"), "utf8"), /SPEED := 600\.0/, "200 x 2, then x 1.5 on top: neither change lost");
});

test("changeRequest: change requests said to a buddy, not questions or small talk", () => {
  assert.equal(changeRequest("make jumps higher"), "make jumps higher");
  assert.equal(changeRequest("Can you make the critters slower please"), "make the critters slower please");
  assert.equal(changeRequest("please add more coins!"), "add more coins");
  assert.equal(changeRequest("ok, let's double the jump height"), "double the jump height");
  assert.equal(changeRequest("I want you to remove the spikes."), "remove the spikes");
  for (const no of ["can you make jumps higher?", "this is fun", "yes", "lol", "what does the door do", "makeup is great", "make"]) {
    assert.equal(changeRequest(no), undefined, no);
  }
});


test("a party's agents made again: the game's queue reports to the new ones, not the closed ones", async () => {
  const s = setup("recreated");
  const edit = (from: string, to: string) => async (c: HarnessCall): Promise<HarnessOutcome> => {
    const f = join(c.gameDir, "scripts/player.gd");
    writeFileSync(f, readFileSync(f, "utf8").replace(from, to));
    return { status: "passed" };
  };
  assert.equal((await runner(s, edit("-560.0", "-700.0"))(call(s.gameDir, "t-a", "callouts", "make jumps higher"))).status, "passed");
  const old = { status: s.status.length, merged: s.merged.length, claims: s.claims.length };
  // The room was disposed and recreated: new Board link, new call-out router.
  const fresh = { ...s, status: [] as string[], claims: [] as typeof s.claims, merged: [] as string[][] };
  assert.equal((await runner(fresh, edit("200.0", "260.0"))(call(s.gameDir, "t-b", "callouts", "make the hero run faster"))).status, "passed");
  assert.deepEqual(fresh.merged.flat(), ["t-b"], "onMerged reaches the new router");
  assert.ok(fresh.status.length > 0, "status lines reach the new Board link");
  assert.deepEqual({ status: s.status.length, merged: s.merged.length, claims: s.claims.length }, old, "nothing goes to the closed ones");
});

const jumpEdit = (from: string, to: string) => async (c: HarnessCall): Promise<HarnessOutcome> => {
  const f = join(c.gameDir, "scripts/player.gd");
  writeFileSync(f, readFileSync(f, "utf8").replace(from, to));
  return { status: "passed" };
};

test("a gate rejection that mentions the world is not a live failure; a failed live step is", async () => {
  const { chmodSync } = await import("node:fs");
  const s = setup("went-live");
  // A stand-in Godot whose parse check fails with words that used to look like a live failure.
  const fakeGodot = join(root, "went-live", "godot.sh");
  writeFileSync(fakeGodot, '#!/bin/sh\ncase "$*" in *--check-only*) echo "SCRIPT ERROR: Parse Error: the world reload script is broken";; esac\n');
  chmodSync(fakeGodot, 0o755);
  const gate = (await runner(s, jumpEdit("-560.0", "-700.0"), { godot: fakeGodot })(call(s.gameDir, "t-g", "callouts", "make jumps higher"))) as HarnessOutcome & { live?: { ok: boolean } };
  assert.equal(gate.status, "failed");
  assert.equal(gate.live, undefined, "a parse-gate rejection says nothing about the live world");

  const t = setup("live-fails");
  (t.live as unknown as { liveTarget: () => unknown }).liveTarget = () => ({ apply: async () => ({ ok: false, error: "the world rolled back" }) });
  const lv = (await runner(t, jumpEdit("-560.0", "-700.0"))(call(t.gameDir, "t-l", "callouts", "make jumps higher"))) as HarnessOutcome & { live?: { ok: boolean; error?: string } };
  assert.equal(lv.status, "failed");
  assert.equal(lv.live?.ok, false, "the live step failed: the call-out hears it could not go live");
  assert.match(lv.live?.error ?? "", /^could not go live: the world rolled back/);
});

test("one party at a time changes a game: another party waits while the first one has a run in flight", async () => {
  const s = setup("two-parties");
  const a = { ...s, status: [] as string[], claims: [] as typeof s.claims, merged: [] as string[][] };
  const b = { ...s, status: [] as string[], claims: [] as typeof s.claims, merged: [] as string[][] };
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  const aRun = runner(a, async (c) => {
    await slow;
    return jumpEdit("-560.0", "-700.0")(c);
  }, { partyId: "p_a" })(call(s.gameDir, "t1", "callouts", "make jumps higher"));
  await sleep(50);
  // Party A has no world (still building), but its change is in flight: B must wait.
  const refused = await runner(b, jumpEdit("200.0", "260.0"), { partyId: "p_b" })(call(s.gameDir, "t1", "callouts", "run faster"));
  assert.equal(refused.status, "failed");
  assert.match(refused.error ?? "", /being changed by another party/);
  release();
  assert.equal((await aRun).status, "passed");
  assert.deepEqual(a.merged.flat(), ["t1"], "A's change reports to A");
  assert.deepEqual(b.merged, [], "B heard nothing of A's change");
  // A's world was stopped or A left: nothing in flight, so B takes the game over, and only B hears about it.
  const before = { status: a.status.length, merged: a.merged.length };
  assert.equal((await runner(b, jumpEdit("200.0", "260.0"), { partyId: "p_b" })(call(s.gameDir, "t2", "callouts", "run faster"))).status, "passed");
  assert.deepEqual(b.merged.flat(), ["t2"]);
  assert.deepEqual({ status: a.status.length, merged: a.merged.length }, before, "party A hears nothing of B's changes");
});

test("the parse gate runs at most 4 Godots at once, and imports when the class cache lacks a class", async () => {
  const { chmodSync, cpSync, mkdirSync: mk } = await import("node:fs");
  const { rebaseGate } = await import("../src/queue.ts");
  const dir = join(root, "gate-cap");
  const liveDir = join(dir, "live");
  mk(join(liveDir, "scripts"), { recursive: true });
  writeFileSync(join(liveDir, "project.godot"), "config_version=5\n");
  writeFileSync(join(liveDir, "scripts/util.gd"), "class_name Util\nextends RefCounted\n");
  for (let i = 0; i < 10; i++) writeFileSync(join(liveDir, `scripts/s${i}.gd`), "extends Node\n");
  const copyDir = join(dir, "copy");
  cpSync(liveDir, copyDir, { recursive: true });
  for (let i = 0; i < 10; i++) writeFileSync(join(copyDir, `scripts/s${i}.gd`), "extends Node\n# changed\n");
  // A stand-in Godot that counts how many checks run at once and logs imports. T-26c: each run is sandboxed and may
  // write only its project copy, so its notes go there (in a folder no check reads).
  const fake = join(dir, "godot.sh");
  const notes = join(copyDir, "gate-notes");
  const runs = join(notes, "runs");
  mk(runs, { recursive: true });
  writeFileSync(fake, `#!/bin/sh\ncase "$*" in *--import*) echo import >> ${notes}/imports;; *) f=${runs}/$$-$(od -An -N4 -tu4 /dev/urandom | tr -d ' '); touch $f; ls ${runs} | wc -l >> ${notes}/counts; sleep 0.2; rm -f $f;; esac\n`);
  chmodSync(fake, 0o755);
  const cache = join(dir, "cache.cfg");
  writeFileSync(cache, 'list=[{ "class": &"Other", "path": "res://other.gd" }]\n');
  const r = await rebaseGate(fake, liveDir, () => cache).run({ copyDir, outDir: join(dir, "out") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(r.accepted, true);
  const counts = readFileSync(join(notes, "counts"), "utf8").trim().split("\n").map(Number);
  assert.equal(counts.length, 10, "every changed script checked");
  assert.ok(Math.max(...counts) <= 4, `at most 4 at once: ${counts}`);
  assert.equal(readFileSync(join(notes, "imports"), "utf8").trim(), "import", "the cache lacks Util: the copy is imported once");
  // With a cache that knows every class, no import.
  writeFileSync(cache, 'list=[{ "class": &"Util", "path": "res://scripts/util.gd" }]\n');
  rmSync(join(notes, "imports"));
  rmSync(join(copyDir, ".godot"), { recursive: true, force: true });
  await rebaseGate(fake, liveDir, () => cache).run({ copyDir, outDir: join(dir, "out2") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(existsSyncLocal(join(notes, "imports")), false, "a complete cache is copied, nothing imported");
});

function existsSyncLocal(p: string): boolean {
  try {
    readFileSync(p);
    return true;
  } catch {
    return false;
  }
}
