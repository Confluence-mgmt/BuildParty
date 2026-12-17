import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeNative, makeSave } from "../src/save.ts";
import type { GameProcess } from "../src/session.ts";
import { gameWrites, tempStore } from "./helpers.ts";

/** A pretend game server: obeys "quit" requests unless `stubborn`. */
class FakeGame extends EventEmitter implements GameProcess {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed: NodeJS.Signals[] = [];
  constructor(private outDir: string, private stubborn = false) {
    super();
  }
  poll(): void {
    const req = join(this.outDir, "request");
    if (!this.stubborn && existsSync(req) && readFileSync(req, "utf8") === "quit") {
      writeFileSync(join(this.outDir, "save-9999999999999-1.json"), makeSave({ counter: 42 }, { reason: "stop" }));
      this.exit(0, null);
    }
  }
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.killed.push(signal);
    this.exit(null, signal);
    return true;
  }
  exit(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.exitCode !== null || this.signalCode) return;
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
  }
}

test("a session collects what a crashed run left behind before the next start", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    t.store.prepareLaunch(w.id);
    gameWrites(t.store, w.id, { counter: 5 }); // written, then the server died before anyone ingested
    const s = t.store.session("p1", "mp-smoke", { gameVersion: "v2" });
    assert.equal(t.store.saves(w.id).length, 1);
    assert.equal(s.launch.candidates.length, 1);
    assert.ok(s.args().includes("--game-version=v2"));
  } finally {
    t.done();
  }
});

test("attach collects on an interval and on exit; notices are emitted", async () => {
  const t = tempStore();
  try {
    const s = t.store.session("p1", "mp-smoke", { ingestEveryMs: 20 });
    const saved: number[] = [];
    const notices: string[] = [];
    s.on("saved", (row) => saved.push((decodeNative(JSON.parse(t.store.readSave(row.id)).state) as { counter: number }).counter));
    s.on("notice", (n) => notices.push(n));
    const game = new FakeGame(s.launch.outDir);
    s.attach(game);
    gameWrites(t.store, s.world.id, { counter: 1 });
    writeFileSync(join(s.launch.outDir, "loaded.json"), JSON.stringify({ ok: true, file: "", migrated_from: 1, game_version: "", saved_at: 0, skipped: [], notice: "The save was upgraded from world state 1." }));
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(saved, [1]);
    assert.deepEqual(notices, ["The save was upgraded from world state 1."]);
    gameWrites(t.store, s.world.id, { counter: 2 });
    game.exit(null, "SIGKILL");
    assert.deepEqual(saved, [1, 2], "collected on exit");
  } finally {
    t.done();
  }
});

test("stop asks the game to save and quit; a stuck game is killed", async () => {
  const t = tempStore();
  try {
    const s = t.store.session("p1", "mp-smoke", { ingestEveryMs: 1000 });
    const game = new FakeGame(s.launch.outDir);
    s.attach(game);
    const timer = setInterval(() => game.poll(), 10);
    await s.stop(game, 2000);
    clearInterval(timer);
    assert.equal(game.exitCode, 0);
    assert.deepEqual(game.killed, []);
    assert.equal(t.store.saves(s.world.id)[0].reason, "stop");

    const s2 = t.store.session("p1", "mp-smoke");
    const stuck = new FakeGame(s2.launch.outDir, true);
    s2.attach(stuck);
    await s2.stop(stuck, 50);
    assert.deepEqual(stuck.killed, ["SIGKILL"]);
  } finally {
    t.done();
  }
});

test("requestSave drops a request file for the game", () => {
  const t = tempStore();
  try {
    const s = t.store.session("p1", "mp-smoke");
    s.requestSave();
    assert.equal(readFileSync(join(s.launch.outDir, "request"), "utf8"), "save");
  } finally {
    t.done();
  }
});

test("a host restore while the world runs survives the running server's later saves", async () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const old = t.store.addSave(w.id, makeSave({ counter: 1 }))!;
    t.store.addSave(w.id, makeSave({ counter: 2 }));
    const s = t.store.session("p1", "mp-smoke", { ingestEveryMs: 1000 });
    const game = new FakeGame(s.launch.outDir);
    s.attach(game);
    t.store.restore(w.id, old.id, { isHost: true });
    // Restart: the old server obeys "quit" with a stop save of its own state (42).
    const timer = setInterval(() => game.poll(), 10);
    await s.stop(game, 2000);
    clearInterval(timer);
    assert.equal(t.store.saves(w.id)[0]?.reason, "restore");
    const next = t.store.session("p1", "mp-smoke");
    assert.deepEqual(decodeNative(JSON.parse(readFileSync(join(next.launch.loadDir, "00.json"), "utf8")).state), { counter: 1 });
  } finally {
    t.done();
  }
});

test("a collect error is reported, not thrown out of the timer", async () => {
  const t = tempStore();
  try {
    const s = t.store.session("p1", "mp-smoke", { ingestEveryMs: 10 });
    const errors: Error[] = [];
    s.on("failed", (e) => errors.push(e));
    t.store.ingest = () => {
      throw new Error("EACCES: permission denied");
    };
    const game = new FakeGame(s.launch.outDir);
    s.attach(game);
    await new Promise((r) => setTimeout(r, 50));
    game.exit(0, null);
    assert.ok(errors.length >= 2, `got ${errors.length} errors`);
    assert.match(errors[0]!.message, /EACCES/);
  } finally {
    t.done();
  }
});

test("requests are written whole (temp file and rename)", () => {
  const t = tempStore();
  try {
    const s = t.store.session("p1", "mp-smoke");
    s.requestSave();
    assert.equal(existsSync(join(s.launch.outDir, "request.tmp")), false);
    assert.equal(readFileSync(join(s.launch.outDir, "request"), "utf8"), "save");
  } finally {
    t.done();
  }
});

test("stop still stops a server whose out dir a newer launch removed", async () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const old = t.store.addSave(w.id, makeSave({ counter: 1 }))!;
    const s = t.store.session("p1", "mp-smoke");
    const game = new FakeGame(s.launch.outDir, true);
    s.attach(game);
    t.store.restore(w.id, old.id, { isHost: true });
    t.store.session("p1", "mp-smoke"); // new launch first: removes the old out dir
    await s.stop(game, 2000);
    assert.equal(game.exitCode !== null || game.signalCode !== null, true);
    assert.equal(game.killed.length <= 1, true);
  } finally {
    t.done();
  }
});

test("a failed restore leaves the launch generation alone", () => {
  const t = tempStore();
  try {
    const w = t.store.world("p1", "mp-smoke");
    const out = t.store.outDir(w.id);
    assert.throws(() => t.store.restore(w.id, "s_0000000000000000", { isHost: true }));
    assert.equal(t.store.outDir(w.id), out);
  } finally {
    t.done();
  }
});
