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

test("two parties on one game folder: each party hears about its own changes, both worlds get every version", async () => {
  const s = setup("two-parties");
  const applied: string[] = [];
  (s.live as unknown as { liveTarget: (p: string) => unknown }).liveTarget = (p: string) => ({ apply: async (req: { version: string }) => (applied.push(`${p}:${req.version}`), { ok: true, ms: 1 }) });
  const a = { ...s, status: [] as string[], claims: [] as typeof s.claims, merged: [] as string[][] };
  const b = { ...s, status: [] as string[], claims: [] as typeof s.claims, merged: [] as string[][] };
  const runA = runner(a, jumpEdit("-560.0", "-700.0"), { partyId: "p_a" });
  const runB = runner(b, jumpEdit("200.0", "260.0"), { partyId: "p_b" });
  const [ra, rb] = await Promise.all([runA(call(s.gameDir, "t-a", "callouts", "make jumps higher")), runB(call(s.gameDir, "t-b", "callouts", "run faster"))]);
  assert.equal(ra.status, "passed", ra.error);
  assert.equal(rb.status, "passed", rb.error);
  assert.deepEqual(a.merged.flat(), ["t-a"]);
  assert.deepEqual(b.merged.flat(), ["t-b"]);
  assert.deepEqual(a.claims.map((c) => c.taskId), ["t-a"]);
  assert.deepEqual(b.claims.map((c) => c.taskId), ["t-b"]);
  assert.ok(a.status.some((l) => l.startsWith("queue:t-a")) && !a.status.some((l) => l.startsWith("queue:t-b")), a.status.join("\n"));
  for (const p of ["p_a", "p_b"]) assert.ok(applied.filter((x) => x.startsWith(`${p}:`)).length >= 1, `${p}'s world got the new versions: ${applied}`);
  assert.equal(applied.filter((x) => x.startsWith("p_a:")).length, applied.filter((x) => x.startsWith("p_b:")).length);
});
