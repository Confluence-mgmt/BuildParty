/**
 * T-22 x T-24: the local host runs every world through a world session (save
 * args, attach, save-and-quit on stop, notices) and GameManager.restart
 * restarts only a running world. Uses a fake WorldsHook; the real WorldStore
 * is tested in server/worlds and through the party server's launcher.
 */
import assert from "node:assert/strict";
import type { GodotProcess } from "../../sandbox/src/run.ts";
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
  attached: GodotProcess[];
  stops: number;
  detaches: number;
  emit(text: string): void;
}

/** `deafToQuit`: like a game without the save addon, the quit request is never answered (real sessions SIGKILL after 5 s). */
function fakeWorlds(opts: { failSession?: boolean; deafToQuit?: boolean } = {}) {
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
        detaches: 0,
        args: () => [`--world-dir=/tmp/w-${partyId}`],
        attach(proc) {
          s.attached.push(proc);
        },
        async stop(proc) {
          s.stops++;
          if (proc.exitCode !== null || proc.signalCode) return;
          const exited = new Promise<void>((r) => proc.once("exit", () => r()));
          if (opts.deafToQuit) {
            const t = setTimeout(() => proc.kill("SIGKILL"), 5_000);
            await exited;
            clearTimeout(t);
          } else {
            proc.kill("SIGTERM");
            await exited;
          }
        },
        detach() {
          s.detaches++;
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

  test("a launch that never spawns (missing binary) releases its session", async () => {
    const { hook, sessions } = fakeWorlds();
    const r = await rig({ worlds: hook, maxRestarts: 1, launch: (i) => ({ cmd: "/nonexistent/godot-" + i.partyId, args: [] }) });
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => r.manager.view("p1")?.status === "crashed");
    assert.equal(sessions.length, 2, "first launch plus one restart");
    for (const s of sessions) assert.ok(s.detaches >= 1, "every session's collector is released");
  });

  test("a game without the save addon gets SIGTERM after the grace time, not a 5 s SIGKILL", async () => {
    const { hook } = fakeWorlds({ deafToQuit: true });
    const r = await rig({ worlds: hook, saveGraceMs: 200 });
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const t0 = Date.now();
    await r.manager.stop("p1");
    assert.ok(Date.now() - t0 < 2_000, `stopped in ${Date.now() - t0} ms`);
  });

  test("a restore restart racing the host's game switch never brings the old game back", async () => {
    const r = await rig();
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const restart = r.manager.restart("p1", "restore", "mp-smoke");
    await new Promise((res) => setImmediate(res));
    const sw = r.manager.start({ partyId: "p1", gameSlug: "other", version: "main" });
    await Promise.all([restart, sw]);
    assert.equal(r.manager.view("p1")?.gameSlug, "other");
    // The other order: the switch lands first, the restore of the old game does nothing.
    const sw2 = r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    const v = await r.manager.restart("p1", "restore", "other");
    await sw2;
    assert.equal(r.manager.view("p1")?.gameSlug, "mp-smoke");
    assert.equal(v?.gameSlug, "mp-smoke");
  });

  test("continue (startIfIdle) never replaces a running game, even racing", async () => {
    const r = await rig();
    open.push(r);
    const sw = r.manager.start({ partyId: "p1", gameSlug: "other", version: "main" });
    const cont = r.manager.startIfIdle({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await sw;
    await assert.rejects(cont, /another game \(other\)/);
    assert.equal(r.manager.view("p1")?.gameSlug, "other");
    const same = await r.manager.startIfIdle({ partyId: "p1", gameSlug: "other", version: "main" });
    assert.equal(same?.gameSlug, "other");
  });

  test("a Stop during a restore restart wins: the world stays off", async () => {
    const r = await rig();
    open.push(r);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const restart = r.manager.restart("p1", "restore", "mp-smoke");
    await new Promise((res) => setImmediate(res));
    await Promise.all([restart, r.manager.stop("p1", "host stop")]);
    assert.equal(r.manager.view("p1")?.status, "stopped");
  });

  test("a Stop before the restart runs, or one still saving, also wins", async () => {
    const r = await rig();
    open.push(r);
    // (a) restart queued behind a start that has reached the host, then Stop.
    const st = r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("starting", () => r.manager.view("p1") !== undefined);
    const rs = r.manager.restart("p1", "restore", "mp-smoke");
    const sp = r.manager.stop("p1", "host stop");
    await Promise.allSettled([st, rs, sp]);
    await until("stopped (a)", () => r.manager.view("p1")?.status === "stopped");
    await new Promise((res) => setTimeout(res, 300));
    assert.equal(r.manager.view("p1")?.status, "stopped");
    // (b) Stop under way, then Restore.
    await r.manager.start({ partyId: "p2", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p2")?.status === "running");
    const sp2 = r.manager.stop("p2", "host stop");
    const rs2 = r.manager.restart("p2", "restore", "mp-smoke");
    await Promise.all([sp2, rs2]);
    assert.equal(r.manager.view("p2")?.status, "stopped");
  });

  test("close during a restart leaves no world running and refuses new starts", async () => {
    const r = await rig();
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const rs = r.manager.restart("p1", "restore", "mp-smoke");
    await new Promise((res) => setImmediate(res));
    await r.close();
    await rs.catch(() => undefined);
    assert.notEqual(r.manager.view("p1")?.status, "running");
    assert.notEqual(r.manager.view("p1")?.status, "starting");
    await assert.rejects(r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" }), /shutting down/);
  });
});
