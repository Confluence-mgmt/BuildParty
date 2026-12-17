/**
 * T-22 x T-24: the launcher behind the lobby's "Continue a world" and
 * "Restore". Continue starts the party's server on that world's game; it
 * never replaces another running game (only the host switches games, via
 * Join world); restore restarts only a running server of that game.
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { rig, until, type Rig } from "../../gamehost/tests/helpers.ts";
import { worldLauncher } from "../src/game.ts";

const open: Rig[] = [];
after(async () => {
  await Promise.all(open.map((r) => r.close()));
});

describe("world launcher", () => {
  test("off when the server has no game worlds", async () => {
    await assert.rejects(worldLauncher(null)({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: false }), /off/);
  });

  test("continue starts, is idempotent, and never replaces another game", async () => {
    const r = await rig();
    open.push(r);
    const launch = worldLauncher(r.manager);
    const a = await launch({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: false });
    assert.equal(a.url, "/play/p1");
    await until("running", () => r.manager.view("p1")?.status === "running");
    const token = r.manager.view("p1")!.token;
    const again = await launch({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: false });
    assert.deepEqual(again, { url: "/play/p1", status: "running" });
    assert.equal(r.manager.view("p1")!.token, token, "same server");
    await assert.rejects(launch({ partyId: "p1", gameSlug: "other" }, { restart: false }), /another game \(mp-smoke\)/);
    assert.equal(r.manager.view("p1")!.gameSlug, "mp-smoke");
  });

  test("restore restarts a running world of that game only", async () => {
    const r = await rig();
    open.push(r);
    const launch = worldLauncher(r.manager);
    await assert.rejects(launch({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: true }), /not running/);
    assert.equal(r.manager.view("p1"), undefined, "a stopped world stays off");
    await launch({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: false });
    await until("running", () => r.manager.view("p1")?.status === "running");
    await assert.rejects(launch({ partyId: "p1", gameSlug: "other" }, { restart: true }), /not running/);
    const token = r.manager.view("p1")!.token;
    const v = await launch({ partyId: "p1", gameSlug: "mp-smoke" }, { restart: true });
    assert.equal(v.url, "/play/p1");
    assert.notEqual(r.manager.view("p1")!.token, token, "a fresh server loads the restored save");
  });
});
