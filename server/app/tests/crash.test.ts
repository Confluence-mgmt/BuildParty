/**
 * A real process restart: `npm start`'s entry point in a child process is
 * killed with SIGKILL (no clean shutdown), then started again on the same
 * SQLite file. Members rejoin with their member token and see the same Board.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Friend, freePort, postJson, tmpDb, until } from "./helpers.ts";

const appDir = fileURLToPath(new URL("..", import.meta.url));

async function start(port: number, db: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: appDir,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATABASE_PATH: db, SNAPSHOT_EVERY: "2" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  await until(() => out.includes("party server on"), `server start (output: ${out})`, 20000);
  return child;
}

test("SIGKILL then restart restores the Board", async () => {
  const port = await freePort();
  const db = tmpDb();
  const base = `http://127.0.0.1:${port}`;
  const ws = `ws://127.0.0.1:${port}`;
  let child = await start(port, db);
  try {
    const { json: p } = await postJson(base, "/parties", { hostName: "Ana" });
    const ana = await (await Friend.join(ws, p.partyId, { name: "Ana", hostToken: p.hostToken })).ready();
    const ben = await (await Friend.join(ws, p.partyId, { name: "Ben", inviteToken: p.inviteToken })).ready();
    ana.send({ type: "start-phase", phase: "ideate" });
    ana.send({ type: "set-mode", mode: "leader", leaderId: ben.welcome!.memberId });
    ana.send({ type: "set-mode", mode: "inspire" });
    ana.send({ type: "set-mode", mode: "leader", leaderId: ben.welcome!.memberId });
    await until(() => ben.board!.party.mode === "leader" && ben.board!.party.phase === "ideate", "mode and phase");
    // The Director's status line follows the mode change asynchronously: snapshot only once it has (a race seen in CI).
    await until(() => ben.board!.status.some((l) => /the base for this game/.test(l.text)), "Director status for leader mode");
    const before = structuredClone(ben.board!);

    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    child = await start(port, db);

    const ben2 = await (await Friend.join(ws, p.partyId, { memberToken: ben.welcome!.memberToken })).ready();
    assert.equal(ben2.welcome!.memberId, ben.welcome!.memberId);
    for (const m of before.members) m.connected = m.id === ben.welcome!.memberId;
    assert.deepEqual(ben2.board, before);
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.parties, 1);
    await ben2.room.leave(true);
  } finally {
    child.kill("SIGKILL");
  }
});
