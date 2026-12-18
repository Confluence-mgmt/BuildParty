/**
 * T-24d with the real engine: the local host gives a Godot world the party
 * server's ticket key (T-26b: the party's world key in env BP_WORLD_KEY, plus --party), and the world itself
 * checks every player's world ticket, even when the /play proxy in front
 * does not (defence in depth: here the proxy has no `authorize`). The key
 * never reaches the logs or what clients download (the Web export, .pck
 * included), even when it is in the environment while the worlds are built.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { attachPlayProxy, GameManager, godotLaunch, LocalGameHost, PortPool } from "../../src/index.ts";
import { freeRange, until } from "../helpers.ts";
import { signHmac, TEST_WORLD_KEY_ENV, TEST_WORLD_VERIFY_KEY, worldTicket } from "../world-ticket.ts";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const godot = process.env.GODOT || execFileSync(join(ROOT, "scripts/ci/install-godot.sh"), { encoding: "utf8" }).trim();
const worlds = mkdtempSync(join(tmpdir(), "bp-ticket-worlds-"));
const procs: ChildProcess[] = [];
const key = randomBytes(32);
/** What a careless build machine might hold while it exports (the party server's key, TICKET_SECRET). */
const buildSecret = `T24D-${randomBytes(12).toString("hex")}`;
let manager: GameManager;
let proxyPort = 0;
const http = createServer((_q, r) => r.writeHead(404).end());

const ticket = (party: string, member: string) => worldTicket(key, party, member);
const body = (party: string, member: string, ttl = 120) => ({ p: party, m: member, e: Math.floor(Date.now() / 1000) + ttl, s: "test", u: "world" });

before(async () => {
  // Templates for the Web export (cached; CI's gamehost job installs Godot without them).
  const withTemplates = execFileSync(join(ROOT, "scripts/ci/install-godot.sh"), ["--templates"], { encoding: "utf8" }).trim();
  execFileSync(join(ROOT, "deploy/build-worlds.sh"), [worlds, "--web", join(ROOT, "games/mp-smoke")], {
    stdio: "inherit",
    env: { ...process.env, GODOT: withTemplates, BP_TICKET_KEY: buildSecret, BP_WORLD_KEY: buildSecret, TICKET_SECRET: buildSecret },
  });
  const range = await freeRange(4);
  const host = new LocalGameHost({
    ports: new PortPool(range.from, range.to),
    launch: godotLaunch(godot, worlds),
    dataRoot: join(worlds, ".data"),
    readyTimeoutMs: 60_000,
  });
  manager = new GameManager(host, { idleMs: 0 });
  assert.equal(manager.setWorldVerifyKey(TEST_WORLD_VERIFY_KEY), true);
  // No authorize: as if a request got past the proxy's check.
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

function client(query: string, out: string, mode: "--ci-hold" | "--ci-expect-reject"): ChildProcess {
  const url = `ws://127.0.0.1:${proxyPort}/play/pk${query}`;
  const p = spawn(godot, ["--headless", "--path", join(worlds, "mp-smoke/project"), "--", `--url=${url}`, `--ci-out=${out}`, mode], {
    env: { ...process.env, XDG_DATA_HOME: join(out, "user") },
    stdio: "ignore",
  });
  procs.push(p);
  return p;
}

/** A real ticket with another member in its payload and the old signature. */
function forgeMember(t: string, member: string): string {
  const [, payload, sig] = t.split(".");
  const b = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;
  return `bpt1.${Buffer.from(JSON.stringify({ ...b, m: member })).toString("base64url")}.${sig}`;
}

const state = (dir: string) => (existsSync(join(dir, "state.json")) ? JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) : undefined);

test("a ticketed world takes its party's tickets and refuses the rest itself", { timeout: 180_000 }, async () => {
  const { token } = await manager.start({ partyId: "pk", gameSlug: "mp-smoke", version: "main" });
  await until("world running", () => manager.view("pk")?.status === "running", 90_000);
  const out = mkdtempSync(join(tmpdir(), "bp-ticket-clients-"));

  const refused: [string, string, string][] = [
    ["token", `?token=${token}`, "no ticket"],
    ["forged", `?ticket=${signHmac(randomBytes(32), body("pk", "m-ana"))}&token=${token}`, "bad-signature"],
    // T-26c: what a world holding a shared (T-26b HMAC) key could mint is never a seat now.
    ["minted", `?ticket=${signHmac(key, body("pk", "m-ben"))}&token=${token}`, "bad-signature"],
    // Spot-check of PRs 67/68: another member in a real ticket's payload, its signature kept.
    ["forged-member", `?ticket=${forgeMember(ticket("pk", "m-ana"), "m-ben")}&token=${token}`, "bad-signature"],
    ["expired", `?ticket=${worldTicket(key, "pk", "m-ana", -5)}&token=${token}`, "expired"],
    ["too-long", `?ticket=${worldTicket(key, "pk", "m-ana", 86_400)}&token=${token}`, "too-long"],
    // One server key for every party: the party check refuses another party's ticket.
    ["other-party", `?ticket=${ticket("p-other", "m-ana")}&token=${token}`, "wrong-party"],
  ];
  for (const [name, query, reason] of refused) {
    const c = client(query, join(out, name), "--ci-expect-reject");
    await until(`${name} done`, () => c.exitCode !== null, 60_000);
    assert.equal(c.exitCode, 0, `${name}: refused cleanly`);
    assert.equal(state(join(out, name))?.reason, "refused");
    await until(`${name} logged`, () => manager.logs("pk").some((l) => new RegExp(`refused peer \\d+: ${reason}`).test(l.line)), 10_000);
  }
  assert.ok(!manager.logs("pk").some((l) => /player \d+ joined/.test(l.line)), "nobody got in");

  client(`?ticket=${ticket("pk", "m-ana")}`, join(out, "ok"), "--ci-hold");
  await until("the ticket holder joined", () => state(join(out, "ok"))?.joined === true, 60_000);
  await until("counted", () => manager.view("pk")?.players === 1, 10_000);
  assert.ok(manager.logs("pk").some((l) => /world tickets for party pk required/.test(l.line)));

  const logs = manager.logs("pk", 1000).map((l) => l.line).join("\n");
  for (const f of [key.toString("base64url"), key.toString("base64"), key.toString("hex"), TEST_WORLD_KEY_ENV]) assert.ok(!logs.includes(f), "no key is in the world's logs");
});

test("the key is in no file a client downloads, even when the build ran with it in the environment", () => {
  const forms = [buildSecret, Buffer.from(buildSecret).toString("base64url"), Buffer.from(buildSecret).toString("base64").replace(/=+$/, ""), Buffer.from(buildSecret).toString("hex")];
  const web = join(worlds, "mp-smoke/web");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(web);
  walk(join(worlds, "mp-smoke/project"));
  assert.ok(files.some((f) => f.endsWith(".pck")), "the Web export has its .pck");
  assert.ok(files.some((f) => f.endsWith(".wasm")), "and its engine");
  for (const f of files) {
    const bytes = readFileSync(f);
    for (const form of forms) assert.equal(bytes.indexOf(form), -1, `${f} holds the key (${form.slice(0, 8)}...)`);
  }
});
