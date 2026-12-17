/**
 * T-24 acceptance with real Godot and the real mp-smoke game server:
 * - round trip: a stopped server's world comes back exactly;
 * - the last player leaving saves;
 * - kill -9 mid-session: the world restores within one autosave interval;
 * - an old state shape is migrated on load;
 * - a save the game can't read falls back to the last compatible one, with a notice;
 * - the host restores an old save and the game starts on it, also while the
 *   world is running (the running server's later saves don't bury it).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeNative, makeSave } from "../../src/save.ts";
import { WorldStore } from "../../src/store.ts";
import type { WorldSession } from "../../src/session.ts";
import { exited, freePort, gameCopy, killAll, lastBump, removeGame, run, skip, waitFor, waitPort, type Running } from "./helpers.ts";

const AUTOSAVE_S = 1;
const BUMP_S = 0.2;

describe("persistent worlds on a real game server", { skip }, () => {
  let game = "";
  let data = "";
  let store: WorldStore;

  before(() => {
    game = gameCopy("mp-smoke");
    data = mkdtempSync(join(tmpdir(), "bp-worlds-data-"));
    store = new WorldStore({ dataDir: data });
  });
  after(() => {
    store?.close();
    if (game) removeGame(game);
    if (data) rmSync(data, { recursive: true, force: true });
  });

  async function server(s: WorldSession, extra: string[] = []): Promise<{ srv: Running; port: number; token: string }> {
    const port = await freePort();
    const token = randomBytes(8).toString("hex");
    const srv = run(game, `server-${port}`, ["--server", `--port=${port}`, `--token=${token}`, ...s.args(), ...extra]);
    s.attach(srv.proc);
    await waitPort(port);
    return { srv, port, token };
  }

  function client(port: number, token: string): Running {
    return run(game, `client-${port}`, [`--url=ws://127.0.0.1:${port}`, `--token=${token}`]);
  }

  /** Start the world, stop it, return the state the game holds and the load report. */
  async function whatLoads(party: string) {
    const s = store.session(party, "mp-smoke", { gameVersion: "check", ingestEveryMs: 100 });
    let loaded: unknown;
    const notices: string[] = [];
    s.on("loaded", (r) => (loaded = r));
    s.on("notice", (n) => notices.push(n));
    const { srv } = await server(s);
    try {
      await waitFor("load report", () => loaded !== undefined);
      // Stop saves what the game holds now (the store keeps one copy of an unchanged state).
      await s.stop(srv.proc);
      const top = store.saves(s.world.id)[0];
      const state = decodeNative(JSON.parse(store.readSave(top.id)).state) as Record<string, number>;
      return { state, top, loaded: loaded as { ok: boolean; saveId?: string; migrated_from: number; notice: string }, notices, log: srv.log(), world: s.world };
    } finally {
      await killAll(srv);
    }
  }

  test("round trip: stop saves the exact world, the next start loads it", async () => {
    const party = "p-roundtrip";
    const s = store.session(party, "mp-smoke", { gameVersion: "build-1", autosaveSeconds: 30, ingestEveryMs: 100 });
    const { srv, port, token } = await server(s, [`--ci-bump-every=${BUMP_S}`]);
    const c = client(port, token);
    try {
      await waitFor("a few bumps", () => lastBump(srv.log()) >= 5);
      await s.stop(srv.proc);
      const atStop = lastBump(srv.log());
      const top = store.saves(s.world.id)[0];
      assert.equal(top.reason, "stop");
      assert.equal(top.gameVersion, "build-1");
      assert.equal(top.stateVersion, 2);
      assert.deepEqual(decodeNative(JSON.parse(store.readSave(top.id)).state), { counter: atStop });
    } finally {
      await killAll(c, srv);
    }
    const again = await whatLoads(party);
    assert.equal(again.loaded.ok, true);
    assert.equal(again.state.counter, lastBump(srv.log()));
    assert.equal(again.notices.length, 0);
  });

  test("the last player leaving saves the world", async () => {
    const s = store.session("p-leave", "mp-smoke", { autosaveSeconds: 30, ingestEveryMs: 100 });
    const { srv, port, token } = await server(s, [`--ci-bump-every=${BUMP_S}`]);
    const c = client(port, token);
    try {
      await waitFor("client joined", () => /joined/.test(srv.log()));
      await waitFor("a bump", () => lastBump(srv.log()) >= 2);
      c.proc.kill("SIGKILL");
      await exited(c.proc);
      await waitFor("last-leave save", () => store.saves(s.world.id).some((x) => x.reason === "last-leave"));
    } finally {
      await killAll(c, srv);
    }
  });

  test("kill -9 mid-session: the world restores within one autosave interval", async () => {
    const party = "p-crash";
    const s = store.session(party, "mp-smoke", { gameVersion: "build-1", autosaveSeconds: AUTOSAVE_S, ingestEveryMs: 100 });
    const { srv, port, token } = await server(s, [`--ci-bump-every=${BUMP_S}`]);
    const c = client(port, token);
    let atKill = 0;
    try {
      await waitFor("client joined", () => /joined/.test(srv.log()));
      await waitFor("two autosaves", () => (srv.log().match(/\(autosave\)/g) ?? []).length >= 2);
      // Pull the plug at a random point between two autosaves (the worst case is just before the next).
      await new Promise((r) => setTimeout(r, Math.random() * AUTOSAVE_S * 1000));
      srv.proc.kill("SIGKILL");
      await exited(srv.proc);
      atKill = lastBump(srv.log());
    } finally {
      await killAll(c, srv);
    }
    assert.ok(atKill >= 10, `counter only reached ${atKill}`);
    const back = await whatLoads(party);
    assert.equal(back.loaded.ok, true);
    const lost = atKill - back.state.counter;
    const perInterval = AUTOSAVE_S / BUMP_S;
    assert.ok(back.state.counter > 0, "something was restored");
    assert.ok(lost >= 0, `restored ${back.state.counter} > ${atKill} at kill`);
    // One interval of bumps, plus one for timer jitter between the two loops.
    assert.ok(lost <= perInterval + 1, `lost ${lost} bumps, more than one ${AUTOSAVE_S} s autosave interval (${perInterval})`);
  });

  test("an old state shape is migrated on load (state 1 -> 2)", async () => {
    const w = store.world("p-migrate", "mp-smoke");
    store.addSave(w.id, makeSave({ bumps: 7 }, { stateVersion: 1, gameVersion: "old-build" }));
    const r = await whatLoads("p-migrate");
    assert.equal(r.loaded.ok, true);
    assert.equal(r.loaded.migrated_from, 1);
    assert.deepEqual(r.state, { counter: 7 });
    assert.equal(r.top.stateVersion, 2);
    assert.match(r.notices[0] ?? "", /upgraded from world state 1/);
  });

  test("a save the game can't read falls back to the last compatible one, with a notice", async () => {
    const w = store.world("p-fallback", "mp-smoke");
    const good = store.addSave(w.id, makeSave({ counter: 3 }, { stateVersion: 2, gameVersion: "build-2" }))!;
    store.addSave(w.id, makeSave({ counter: 99 }, { stateVersion: 3, gameVersion: "build-3" }));
    const r = await whatLoads("p-fallback");
    assert.equal(r.loaded.ok, true);
    assert.equal(r.loaded.saveId, good.id);
    assert.deepEqual(r.state, { counter: 3 });
    assert.match(r.notices[0] ?? "", /latest save could not load .*newer/);
    assert.match(store.listWorlds("p-fallback")[0].notice, /older save/);
  });

  test("the host restores an old save and the game starts on it", async () => {
    const w = store.world("p-restore", "mp-smoke");
    const first = store.addSave(w.id, makeSave({ counter: 1 }, { stateVersion: 2 }))!;
    store.addSave(w.id, makeSave({ counter: 2 }, { stateVersion: 2 }));
    store.addSave(w.id, makeSave({ counter: 3 }, { stateVersion: 2 }));
    store.restore(w.id, first.id, { isHost: true });
    const r = await whatLoads("p-restore");
    assert.deepEqual(r.state, { counter: 1 });
    assert.equal(store.saves(w.id).length, 4);
  });

  test("a restore while the world runs wins over the running server's later saves", async () => {
    const party = "p-restore-live";
    const w = store.world(party, "mp-smoke");
    const old = store.addSave(w.id, makeSave({ counter: 1000 }, { stateVersion: 2 }))!;
    const s = store.session(party, "mp-smoke", { autosaveSeconds: AUTOSAVE_S, ingestEveryMs: 100 });
    const { srv, port, token } = await server(s, [`--ci-bump-every=${BUMP_S}`]);
    const c = client(port, token);
    try {
      await waitFor("client joined", () => /joined/.test(srv.log()));
      await waitFor("an autosave", () => /\(autosave\)/.test(srv.log()));
      store.restore(w.id, old.id, { isHost: true });
      // The running world keeps bumping and autosaving, then the host's restart stops it.
      await waitFor("another autosave", () => (srv.log().match(/\(autosave\)/g) ?? []).length >= 2);
      await s.stop(srv.proc);
      assert.match(srv.log(), /\(stop\)/);
      assert.doesNotMatch(srv.log(), /could not write/);
    } finally {
      await killAll(c, srv);
    }
    assert.equal(store.saves(w.id)[0]?.reason, "restore");
    const r = await whatLoads(party);
    assert.equal(r.state.counter, 1000);
  });
});
