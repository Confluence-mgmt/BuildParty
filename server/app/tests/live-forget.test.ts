/**
 * T-26 (PR 50 spot-check gap 2): when a party switches games while a reload
 * is still running, LiveWorlds waits for that reload before it drops the
 * party's builds. Dropping them first made a failing reload's revert find no
 * live copy and delete the change's files from the game folder.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LiveReload } from "../../livereload/src/livereload.ts";
import { LiveWorlds } from "../src/live.ts";

const root = mkdtempSync(join(tmpdir(), "bp-live-forget-"));

test("a game switch waits for the running reload before it forgets the party", async () => {
  const live = new LiveWorlds({ godot: "/nonexistent/godot", gamesDir: join(root, "games"), workDir: join(root, "work"), patchDir: join(root, "patches"), log: () => undefined });
  const order: string[] = [];
  let finish!: () => void;
  const reload = new Promise<void>((r) => (finish = r));
  const lr = live.lr as unknown as Record<string, unknown>;
  lr.game = () => "old-game";
  lr.settled = async () => {
    order.push("settled?");
    await reload;
    order.push("reload done");
  };
  lr.forget = () => order.push("forget");
  const switched = live.resolve({ partyId: "p_switch", gameSlug: "another-game" } as Parameters<LiveWorlds["resolve"]>[0]);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(order, ["settled?"], "nothing is dropped while the reload runs");
  finish();
  await switched;
  assert.deepEqual(order, ["settled?", "reload done", "forget"]);
});

test("LiveReload.settled waits for the party's queue, including reloads queued meanwhile", async () => {
  const lr = new LiveReload({ godot: "/nonexistent/godot", workDir: join(root, "lr"), patchDir: join(root, "lr-patches") } as ConstructorParameters<typeof LiveReload>[0]);
  const parties = (lr as unknown as { parties: Map<string, { queue: Promise<unknown> }> }).parties;
  assert.equal(await Promise.race([lr.settled("p_none").then(() => "done"), new Promise((r) => setTimeout(() => r("waiting"), 50))]), "done", "an untracked party is settled");
  let first!: () => void;
  let second!: () => void;
  const party = { queue: new Promise<void>((r) => (first = r)) as Promise<unknown> };
  parties.set("p_busy", party);
  let settled = false;
  const s = lr.settled("p_busy").then(() => (settled = true));
  // A second reload joins the queue while the first runs.
  party.queue = party.queue.then(() => new Promise<void>((r) => (second = r)));
  first();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(settled, false, "still busy with the queued reload");
  second();
  await s;
  assert.equal(settled, true);
});
