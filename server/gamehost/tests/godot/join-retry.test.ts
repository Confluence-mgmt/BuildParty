/**
 * T-24e with the real engine: a client whose auth step stalls (the "Cy"
 * world-e2e flake: a busy browser missed the auth window and never came back)
 * tries once more on a freshly fetched ticket and gets in; when the second try
 * fails too it stops with a clear error. Every try fetches its own ticket
 * (never the link's again), and the /play proxy logs the stalled one as an
 * auth timeout.
 *
 * Rig: Godot client -> stall shim (holds the client's bytes for the
 * connections it is told to) -> /play proxy (authorize = the world ticket) ->
 * real mp-smoke world with a ticket key. Fresh tickets come from a stand-in
 * of POST /parties/<id>/ticket (Bearer member token), as in the party server.
 */
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createTcp, connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { attachPlayProxy, GameManager, godotLaunch, LocalGameHost, PortPool, type PlayClose } from "../../src/index.ts";
import { Tickets } from "../../../auth/src/ticket.ts";
import { freeRange, until } from "../helpers.ts";
import { worldTicket } from "../world-ticket.ts";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const godot = process.env.GODOT || execFileSync(join(ROOT, "scripts/ci/install-godot.sh"), { encoding: "utf8" }).trim();
const worlds = mkdtempSync(join(tmpdir(), "bp-retry-worlds-"));
const procs: ChildProcess[] = [];
const key = randomBytes(32);
const tickets = new Tickets(key);
let manager: GameManager;
const closes: PlayClose[] = [];

const http = createHttp((_q, r) => r.writeHead(404).end());
let proxyPort = 0;

/** What the shim does with each new connection, in order: "stall" swallows everything the client sends after its handshake. */
const plan: ("stall" | "pass")[] = [];
const shim = createTcp((client: Socket) => {
  const mode = plan.shift() ?? "pass";
  const up = connect({ host: "127.0.0.1", port: proxyPort });
  let head = Buffer.alloc(0);
  let headDone = false;
  client.on("data", (d: Buffer) => {
    if (headDone) {
      if (mode === "pass") up.write(d);
      return;
    }
    head = Buffer.concat([head, d]);
    const at = head.indexOf("\r\n\r\n");
    if (at < 0) return;
    headDone = true;
    up.write(head.subarray(0, at + 4));
    if (mode === "pass" && head.length > at + 4) up.write(head.subarray(at + 4));
  });
  up.pipe(client);
  const end = () => {
    client.destroy();
    up.destroy();
  };
  up.on("close", end);
  up.on("error", end);
  client.on("close", end);
  client.on("error", end);
});
let shimPort = 0;

/** Stand-in for POST /parties/:id/ticket: a fresh two-minute world ticket per request, for the Bearer's member. */
const handed: string[] = [];
const ticketServer = createHttp((req, res) => {
  const m = /^Bearer tok-(m-[a-z]+)$/.exec(req.headers.authorization ?? "");
  if (req.method !== "POST" || !m) return void res.writeHead(401).end("{}");
  const t = tickets.issue("pk", m[1]!, 120, "test", "world").ticket;
  handed.push(t);
  res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ ticket: t, memberId: m[1], expiresAt: 0 }));
});
let ticketPort = 0;

const listen = (s: { listen: (port: number, host: string, cb: () => void) => unknown; address: () => unknown }) =>
  new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as { port: number }).port)));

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
  assert.equal(manager.setTicketKey(key), true);
  attachPlayProxy(http, {
    target: (id) => manager.target(id),
    opened: (id) => manager.playerOpened(id),
    closed: (id) => manager.playerClosed(id),
    authorize: (party, t) => {
      const v = tickets.verify(t, party);
      return v.ok ? v.ticket.memberId : false;
    },
    onClose: (e) => closes.push(e),
  });
  proxyPort = await listen(http);
  shimPort = await listen(shim);
  ticketPort = await listen(ticketServer);
});

after(async () => {
  for (const p of procs) if (p.exitCode === null) p.kill("SIGKILL");
  await manager?.close();
  http.closeAllConnections();
  http.close();
  shim.close();
  ticketServer.close();
});

function client(member: string, out: string, mode: "--ci-hold" | "--ci-expect-reject", bearer = `tok-${member}`): { proc: ChildProcess; log: () => string } {
  // The link's own ticket: what the party page put in the URL (a retry must never reuse it).
  const linkTicket = worldTicket(key, "pk", member, 120);
  const url = `ws://127.0.0.1:${shimPort}/play/pk?ticket=${encodeURIComponent(linkTicket)}`;
  let log = "";
  const proc = spawn(
    godot,
    [
      "--headless", "--path", join(worlds, "mp-smoke/project"), "--",
      `--url=${url}`, `--ticket-from=http://127.0.0.1:${ticketPort}/parties/pk/ticket`, `--ticket-token=${bearer}`,
      "--auth-timeout=3", `--ci-out=${out}`, mode,
    ],
    { env: { ...process.env, XDG_DATA_HOME: join(out, "user") }, stdio: ["ignore", "pipe", "pipe"] },
  );
  proc.stdout!.on("data", (d) => (log += String(d)));
  proc.stderr!.on("data", (d) => (log += String(d)));
  procs.push(proc);
  return { proc, log: () => log };
}

const state = (dir: string) => (existsSync(join(dir, "state.json")) ? JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) : undefined);

test("a stalled auth recovers on one retry with a freshly fetched ticket", { timeout: 180_000 }, async () => {
  await manager.start({ partyId: "pk", gameSlug: "mp-smoke", version: "main" });
  await until("world running", () => manager.view("pk")?.status === "running", 90_000);
  const out = mkdtempSync(join(tmpdir(), "bp-retry-ana-"));
  handed.length = 0;
  closes.length = 0;
  plan.push("stall", "pass");
  const ana = client("m-ana", out, "--ci-hold");
  await until("Ana joined on the retry", () => state(out)?.joined === true, 60_000).catch((e) => {
    throw new Error(`${(e as Error).message}\nclient log:\n${ana.log()}\ncloses: ${JSON.stringify(closes)}\nworld: ${manager.logs("pk", 40).map((l) => l.line).join("\n")}`);
  });
  assert.equal(handed.length, 2, `a fresh ticket before the first try and another before the retry\n${ana.log()}`);
  assert.notEqual(handed[0], handed[1], "the retry's ticket is a new one");
  assert.match(ana.log(), /Net: join failed \(\w+\); trying once more on a fresh ticket/);
  await until("Ana counted", () => manager.view("pk")?.players === 1, 10_000);
  // The proxy logged the stalled first try as an auth timeout.
  await until("the stalled try was logged", () => closes.length >= 1, 10_000);
  assert.equal(closes[0]!.reason, "auth timeout", JSON.stringify(closes[0]));
  assert.equal(closes[0]!.member, "m-ana");
  ana.proc.kill("SIGKILL");
  await until("Ana gone", () => manager.view("pk")?.players === 0, 20_000);
});

test("a second failure stops with a clear error, and no ticket is used twice", { timeout: 180_000 }, async () => {
  await until("world running", () => manager.view("pk")?.status === "running", 90_000);
  const out = mkdtempSync(join(tmpdir(), "bp-retry-ben-"));
  handed.length = 0;
  closes.length = 0;
  plan.push("stall", "stall");
  const ben = client("m-ben", out, "--ci-expect-reject");
  await until("Ben gave up", () => ben.proc.exitCode !== null, 60_000).catch((e) => {
    throw new Error(`${(e as Error).message}\nclient log:\n${ben.log()}\ncloses: ${JSON.stringify(closes)}`);
  });
  assert.equal(ben.proc.exitCode, 0, ben.log());
  const s = state(out);
  assert.equal(s?.rejected, true);
  assert.match(String(s?.text), /tried twice\): open the world again from the party page/);
  assert.equal(handed.length, 2, "two tries, two fresh tickets, then no more");
  assert.equal(new Set(handed).size, 2);
  assert.equal((ben.log().match(/trying once more/g) ?? []).length, 1, "exactly one retry");
  assert.match(ben.log(), /Net: could not join/);
  await until("both stalled tries logged", () => closes.length >= 2, 10_000);
  assert.deepEqual(closes.map((c) => c.reason), ["auth timeout", "auth timeout"], `${JSON.stringify(closes)}\n${ben.log()}`);
  assert.equal(manager.view("pk")?.players, 0);
});

test("no fresh ticket for the retry: it stops rather than reuse the link's ticket", { timeout: 180_000 }, async () => {
  await until("world running", () => manager.view("pk")?.status === "running", 90_000);
  const out = mkdtempSync(join(tmpdir(), "bp-retry-cy-"));
  handed.length = 0;
  closes.length = 0;
  plan.push("stall", "pass");
  // Cy's token is refused by the ticket route: the first try falls back to the link's ticket; the retry has none.
  const cy = client("m-cy", out, "--ci-expect-reject", "tok-REVOKED");
  await until("Cy gave up", () => cy.proc.exitCode !== null, 60_000);
  assert.equal(cy.proc.exitCode, 0, cy.log());
  assert.equal(state(out)?.reason, "no ticket");
  assert.match(String(state(out)?.text), /could not get a new ticket/);
  assert.match(cy.log(), /no fresh ticket; joining with the link's/);
  await until("the one try logged", () => closes.length >= 1, 10_000);
  assert.equal(closes.length, 1, "the link's ticket was used once, never again");
  assert.equal(plan.length, 1, "no second connection was made");
  plan.length = 0;
});
