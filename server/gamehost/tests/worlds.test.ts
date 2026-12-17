/**
 * T-22 x T-24: the local host runs every world through a world session (save
 * args, attach, save-and-quit on stop, notices) and GameManager.restart
 * restarts only a running world. Uses a fake WorldsHook; the real WorldStore
 * is tested in server/worlds and through the party server's launcher.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { after, describe, test } from "node:test";
import type { WorldSessionLike, WorldsHook } from "../src/index.ts";
import { rig, until, type Rig } from "./helpers.ts";

const open: Rig[] = [];
after(async () => {
  await Promise.all(open.map((r) => r.close()));
});

interface FakeSession extends WorldSessionLike {
  partyId: string;
  gameSlug: string;
  gameVersion?: string;
  attached: ChildProcess[];
  stops: number;
  emit(text: string): void;
}

function fakeWorlds(opts: { failSession?: boolean } = {}) {
  const sessions: FakeSession[] = [];
  const hook: WorldsHook = {
    session(partyId, gameSlug, o) {
      if (opts.failSession) throw new Error("disk full");
      const listeners: ((t: string) => void)[] = [];
      const s: FakeSession = {
        partyId,
        gameSlug,
        gameVersion: o.gameVersion,
        attached: [],
        stops: 0,
        args: () => [`--world-dir=/tmp/w-${partyId}`],
        attach(proc) {
          s.attached.push(proc);
        },
        async stop(proc) {
          s.stops++;
          proc.kill("SIGTERM");
        },
        on(_e, l) {
          listeners.push(l);
          return s;
        },
        emit: (t) => listeners.forEach((l) => l(t)),
      };
      sessions.push(s);
      return s;
    },
  };
  return { hook, sessions };
}

describe("world saves on the local host", () => {
  test("each launch gets a session: save args, attach, notices, save-and-quit on stop", async () => {
    const { hook, sessions } = fakeWorlds();
    const notices: string[] = [];
    const r = await rig({ worlds: hook, onNotice: (_p, t) => notices.push(t) });
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "v7" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    assert.equal(sessions.length, 1);
    const s = sessions[0];
    assert.deepEqual([s.partyId, s.gameSlug, s.gameVersion], ["p1", "mp-smoke", "v7"]);
    assert.equal(s.attached.length, 1);
    assert.ok(s.attached[0].spawnargs.includes("--world-dir=/tmp/w-p1"), "session args reach the game server");

    s.emit("loaded an older save");
    assert.deepEqual(notices, ["loaded an older save"]);
    assert.ok(r.manager.logs("p1").some((l) => l.line.includes("loaded an older save")));

    await r.manager.stop("p1", "test");
    assert.equal(s.stops, 1, "stop goes through the session so the game saves first");
    assert.equal(r.manager.view("p1")?.status, "stopped");
  });

  test("restart: a running world stops and starts again on the same game; a stopped one stays off", async () => {
    const { hook, sessions } = fakeWorlds();
    const r = await rig({ worlds: hook });
    open.push(r);
    assert.equal(await r.manager.restart("nobody"), undefined);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const before = r.manager.view("p1")!;
    const v = await r.manager.restart("p1", "restore");
    assert.equal(v?.gameSlug, "mp-smoke");
    assert.equal(sessions.length, 2, "a new session loads the restored save");
    assert.equal(sessions[0].stops, 1);
    assert.notEqual(v?.token, before.token);
    await r.manager.stop("p1");
    const off = await r.manager.restart("p1", "restore");
    assert.equal(off?.status, "stopped");
    assert.equal(sessions.length, 2);
  });

  test("a broken save store never blocks the world", async () => {
    const { hook } = fakeWorlds({ failSession: true });
    const r = await rig({ worlds: hook });
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    assert.ok(r.manager.logs("p1").some((l) => l.line.includes("world saves unavailable")));
  });
});
