/**
 * T-22 with the real engine: two parties, each with its own headless Godot
 * mp-smoke server started by the local host, players joining through the
 * /play/:partyId proxy as headless Godot clients (T-18's ci driver). Needs
 * Godot ($GODOT or scripts/ci/install-godot.sh); `make gamehost-test` runs it.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { attachPlayProxy, GameManager, godotLaunch, LocalGameHost, PortPool } from "../../src/index.ts";
import { freeRange, until } from "../helpers.ts";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const godot = process.env.GODOT || execFileSync(join(ROOT, "scripts/ci/install-godot.sh"), { encoding: "utf8" }).trim();
const worlds = mkdtempSync(join(tmpdir(), "bp-worlds-"));
const procs: ChildProcess[] = [];
let manager: GameManager;
let proxyPort = 0;
const http = createServer((_q, r) => r.writeHead(404).end());

before(async () => {
  execFileSync(join(ROOT, "deploy/build-worlds.sh"), [worlds, join(ROOT, "games/mp-smoke")], { stdio: "inherit", env: { ...process.env, GODOT: godot } });
  const range = await freeRange(4);
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    launch: godotLaunch(godot, worlds),
    dataRoot: join(worlds, ".data"),
    readyTimeoutMs: 60_000,
  });
  manager = new GameManager(host, { idleMs: 0 });
  attachPlayProxy(http, { target: (id) => manager.target(id), opened: (id) => manager.playerOpened(id), closed: (id) => manager.playerClosed(id) });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  proxyPort = (http.address() as { port: number }).port;
});

after(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  await manager?.close();
  http.closeAllConnections();
  http.close();
});

function client(partyId: string, token: string, out: string, mode: "--ci-hold" | "--ci-expect-reject"): ChildProcess {
  const url = `ws://127.0.0.1:${proxyPort}/play/${partyId}?token=${token}`;
  const p = spawn(godot, ["--headless", "--path", join(worlds, "mp-smoke/project"), "--", `--url=${url}`, `--ci-out=${out}`, mode], {
    env: { ...process.env, XDG_DATA_HOME: join(out, "user") },
    stdio: "ignore",
  });
  procs.push(p);
  return p;
}

const state = (dir: string) => (existsSync(join(dir, "state.json")) ? JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) : undefined);

test("two parties get two separate Godot worlds through /play/:partyId", { timeout: 180_000 }, async () => {
  const a = await manager.start({ partyId: "pa", gameSlug: "mp-smoke", version: "main" });
  const b = await manager.start({ partyId: "pb", gameSlug: "mp-smoke", version: "main" });
  await until("both worlds running", () => manager.view("pa")?.status === "running" && manager.view("pb")?.status === "running", 90_000);
  assert.notEqual(manager.target("pa")!.port, manager.target("pb")!.port);

  const out = mkdtempSync(join(tmpdir(), "bp-clients-"));
  client("pa", a.token, join(out, "a"), "--ci-hold");
  client("pb", b.token, join(out, "b"), "--ci-hold");
  await until("both players joined", () => state(join(out, "a"))?.joined === true && state(join(out, "b"))?.joined === true, 60_000);
  await until("players counted", () => manager.view("pa")?.players === 1 && manager.view("pb")?.players === 1, 10_000);

  // Party A's token does not open party B's world: B's server refuses it.
  const intruder = client("pb", a.token, join(out, "x"), "--ci-expect-reject");
  await until("intruder done", () => intruder.exitCode !== null, 60_000);
  assert.equal(intruder.exitCode, 0, "the client saw itself refused");
  assert.equal(state(join(out, "x"))?.reason, "refused");
  await until("B logged the refusal", () => manager.logs("pb").some((l) => /refused peer \d+: bad token/.test(l.line)), 10_000);

  const joinedA = manager.logs("pa").filter((l) => /joined/.test(l.line)).length;
  const joinedB = manager.logs("pb").filter((l) => /joined/.test(l.line)).length;
  assert.equal(joinedA, 1, `party A's world has exactly its own player:\n${manager.logs("pa").map((l) => l.line).join("\n")}`);
  assert.equal(joinedB, 1, "party B's world has exactly its own player");
  assert.ok(!manager.logs("pa").some((l) => /bad token/.test(l.line)), "the intruder never reached party A's world");
});

/** Opens a TCP connection; resolves "open" or the error code. */
function probe(host: string, port: number): Promise<string> {
  return new Promise((r) => {
    const s = connect({ host, port, timeout: 3000 });
    s.once("connect", () => {
      s.destroy();
      r("open");
    });
    s.once("timeout", () => {
      s.destroy();
      r("timeout");
    });
    s.once("error", (e: NodeJS.ErrnoException) => r(e.code ?? "error"));
  });
}

// T-32a: a game server binds 127.0.0.1 by default, so only the /play proxy
// (same machine) reaches it, whatever ports a container publishes.
test("T-32a: a world is not reachable on a non-loopback interface", { timeout: 180_000 }, async (t) => {
  await manager.start({ partyId: "pbind", gameSlug: "mp-smoke", version: "main" });
  await until("world running", () => manager.view("pbind")?.status === "running", 90_000);
  const port = manager.target("pbind")!.port;
  assert.equal(await probe("127.0.0.1", port), "open", "loopback reaches the world");
  const others = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal && a.family === "IPv4")
    .map((a) => a!.address);
  if (!others.length) return t.skip("this machine has no non-loopback IPv4 interface");
  for (const ip of others) assert.notEqual(await probe(ip, port), "open", `the world answered on ${ip}:${port}`);
  assert.ok(manager.logs("pbind").some((l) => /server on 127\.0\.0\.1 port/.test(l.line)), "Net logged its bind address");
  await manager.stop("pbind", "test done");
});
