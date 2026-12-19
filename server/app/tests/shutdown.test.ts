/**
 * T-44: graceful shutdown. Health drains first (Fly stops routing), the
 * party server closes (each running world saves and quits), the world store
 * closes, then the final backup runs, inside Fly's kill_timeout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { gracefulShutdown } from "../src/shutdown.ts";
import { createPartyServer } from "../src/server.ts";
import { freePort, testConfig } from "./helpers.ts";

function steps(log: string[], fail?: string) {
  const step = (name: string) => async () => {
    log.push(name);
    if (name === fail) throw new Error(`${name} failed`);
  };
  return {
    drain: () => void log.push("drain"),
    closeApp: step("app"),
    closeWorlds: () => void log.push("worlds"),
    finalBackup: async (timeoutMs: number) => {
      log.push(`backup<=${timeoutMs}`);
    },
  };
}

test("drain, close the app (worlds save), close worlds, then the final backup", async () => {
  const log: string[] = [];
  const r = await gracefulShutdown(steps(log), { budgetMs: 27_000, drainMs: 0, now: () => 0 });
  assert.equal(r.ok, true);
  assert.deepEqual(log, ["drain", "app", "worlds", "backup<=27000"]);
});

test("the backup still runs when closing the app fails, and the result says so", async () => {
  const log: string[] = [];
  const r = await gracefulShutdown(steps(log, "app"), { budgetMs: 27_000, drainMs: 0, now: () => 0 });
  assert.equal(r.ok, false);
  assert.deepEqual(log, ["drain", "app", "worlds", "backup<=27000"]);
});

test("the backup gets what is left of the budget, at least 1 s", async () => {
  const log: string[] = [];
  let t = 0;
  const s = steps(log);
  const closeApp = s.closeApp;
  s.closeApp = async () => { await closeApp(); t = 30_000; };
  await gracefulShutdown(s, { budgetMs: 27_000, drainMs: 0, now: () => t });
  assert.equal(log.at(-1), "backup<=1000");
});

test("a hanging close times out before the deadline and the backup still runs", async () => {
  const log: string[] = [];
  const s = steps(log);
  s.closeApp = () => new Promise<void>(() => log.push("app (hangs)"));
  const t0 = Date.now();
  const r = await gracefulShutdown(s, { budgetMs: 700, backupReserveMs: 400, drainMs: 0, log: () => {} });
  assert.equal(r.ok, false);
  assert.ok(Date.now() - t0 < 1_500, "moved on at the reserve, not waiting forever");
  assert.deepEqual(log.slice(0, 3), ["drain", "app (hangs)", "worlds"]);
  assert.match(log[3]!, /^backup<=/);
});

test("drain waits drainMs before closing", async () => {
  const log: string[] = [];
  const s = steps(log);
  const t0 = Date.now();
  await gracefulShutdown(s, { budgetMs: 27_000, drainMs: 200 });
  assert.ok(Date.now() - t0 >= 180);
  assert.deepEqual(log.slice(0, 2), ["drain", "app"]);
});

test("/health answers 503 once the server is draining", async () => {
  const app = createPartyServer(await testConfig({ port: await freePort() }));
  const port = await app.listen();
  try {
    const ok = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { ok: boolean };
    assert.equal(body.ok, true);
    app.drain();
    const draining = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(draining.status, 503);
    assert.deepEqual(await draining.json(), { ok: false, draining: true });
  } finally {
    await app.close();
  }
});
