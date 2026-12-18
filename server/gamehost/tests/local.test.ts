/**
 * T-22 acceptance: start, connect, idle stop, crash and restart, two parties
 * isolated, caps, the /play proxy. Uses a fake game server process
 * (tests/fixtures/fake-game-server.mjs) with Godot's flags; the real Godot
 * run is tests/godot/ and deploy/worlds-check.sh.
 */
import assert from "node:assert/strict";
import { TEST_WORLD_KEY_ENV, TEST_WORLD_VERIFY_KEY } from "./world-ticket.ts";
import { after, describe, test } from "node:test";
import { FAKE, Player, rig, until, upgradeHold, upgradeStatus, type Rig } from "./helpers.ts";
import { LocalGameHost, PortPool } from "../src/index.ts";

const open: Rig[] = [];
after(async () => {
  await Promise.all(open.map((r) => r.close()));
});
async function make(...a: Parameters<typeof rig>): Promise<Rig> {
  const r = await rig(...a);
  open.push(r);
  return r;
}

describe("local game host", () => {
  test("start, then running, then a player connects through /play/:partyId", async () => {
    const r = await make();
    const seen: string[] = [];
    r.manager.onChange((v) => seen.push(v.status));
    const { url, token } = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    assert.equal(url, "/play/p1");
    assert.ok(token.length >= 20);
    assert.equal(r.manager.view("p1")?.status, "starting");
    await until("running", () => r.manager.view("p1")?.status === "running");
    assert.deepEqual(seen.slice(0, 2), ["starting", "running"]);

    const p = await Player.join(r.port, "p1", token);
    assert.equal(await p.bump(), 1);
    await until("player counted", () => r.manager.view("p1")?.players === 1);
    p.close();
    await until("player gone", () => r.manager.view("p1")?.players === 0);

    // Same game and version again: same server, same token.
    const again = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    assert.equal(again.token, token);
    assert.equal(r.manager.view("p1")?.restarts, 0);
  });

  test("the game server refuses a wrong token", async () => {
    const r = await make();
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const p = new Player(`ws://127.0.0.1:${r.port}/play/p1`);
    await p.opened();
    p.ws.send(JSON.stringify({ token: "wrong" }));
    assert.deepEqual(await p.next(), { ok: false });
    await until("closed", () => p.closed);
  });

  test("structured logs keep the server's stdout and stderr per party", async () => {
    const r = await make();
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    await until("stderr line", () => r.manager.logs("p1").some((l) => l.stream === "stderr"));
    const lines = r.manager.logs("p1");
    assert.ok(lines.some((l) => l.stream === "stdout" && l.line.includes("party p1")));
    assert.ok(lines.some((l) => l.stream === "host" && l.line.startsWith("start mp-smoke main")));
    for (const l of lines) {
      assert.equal(l.partyId, "p1");
      assert.equal(typeof l.t, "number");
    }
    assert.deepEqual(r.manager.logs("other"), []);
  });

  test("idle stop: a world with nobody in it stops after the idle time; a player keeps it up", async () => {
    const r = await make({}, { idleMs: 400 });
    const { token } = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const p = await Player.join(r.port, "p1", token);
    await new Promise((res) => setTimeout(res, 700));
    assert.equal(r.manager.view("p1")?.status, "running", "stays up with a player in it");
    p.close();
    await until("idle stop", () => r.manager.view("p1")?.status === "stopped", 3_000);
    assert.ok(r.manager.logs("p1").some((l) => l.line.startsWith("stop: idle")));
    assert.equal(await upgradeStatus(r.port, "/play/p1"), 503);
    assert.equal(r.notices.length, 0);
  });

  test("a crash restarts the world, and players can come back", async () => {
    // Only the first launch crashes.
    const r = await make({ env: (_id, n) => (n === 1 ? { FAKE_EXIT_AFTER_MS: "500" } : {}) });
    const { token } = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const firstPid = r.host.pid("p1");
    await until("restarted", () => r.manager.view("p1")?.restarts === 1 && r.manager.view("p1")?.status === "running");
    assert.notEqual(r.host.pid("p1"), firstPid);
    assert.equal(r.manager.view("p1")?.token, token, "token survives a restart");
    const p = await Player.join(r.port, "p1", token);
    assert.equal(await p.bump(), 1);
    p.close();
    assert.equal(r.notices.length, 0);
  });

  test("after 3 restarts the world is crashed, the port is freed and the party gets a notice", async () => {
    const r = await make({ env: () => ({ FAKE_EXIT_AFTER_MS: "200" }), portCount: 1 });
    const statuses: string[] = [];
    r.manager.onChange((v) => statuses.push(`${v.status}:${v.restarts}`));
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => r.manager.view("p1")?.status === "crashed", 15_000);
    const v = r.manager.view("p1")!;
    assert.equal(v.restarts, 3);
    assert.match(v.error ?? "", /gave up after 3 restarts/);
    assert.ok(statuses.includes("starting:3"));
    assert.equal(r.notices.length, 1);
    assert.equal(r.notices[0]!.partyId, "p1");
    assert.match(r.notices[0]!.text, /crashed/);
    // The one-port pool is free again: a new start works.
    await r.manager.start({ partyId: "p2", gameSlug: "mp-smoke", version: "main" });
    await until("p2 starting or running", () => ["starting", "running"].includes(r.manager.view("p2")?.status ?? ""));
  });

  test("two parties run side by side, isolated: own process, own port, own state, own token", async () => {
    const r = await make();
    const a = await r.manager.start({ partyId: "pa", gameSlug: "mp-smoke", version: "main" });
    const b = await r.manager.start({ partyId: "pb", gameSlug: "mp-smoke", version: "main" });
    await until("both running", () => r.manager.view("pa")?.status === "running" && r.manager.view("pb")?.status === "running");
    assert.notEqual(a.token, b.token);
    assert.notEqual(r.host.pid("pa"), r.host.pid("pb"));
    assert.notEqual(r.manager.target("pa")!.port, r.manager.target("pb")!.port);

    const pa = await Player.join(r.port, "pa", a.token);
    const pb = await Player.join(r.port, "pb", b.token);
    assert.equal(await pa.bump(), 1);
    assert.equal(await pa.bump(), 2);
    assert.equal(await pb.bump(), 1, "party B's world does not see party A's changes");

    // Party A's token does not open party B's world.
    const intruder = new Player(`ws://127.0.0.1:${r.port}/play/pb`);
    await intruder.opened();
    intruder.ws.send(JSON.stringify({ token: a.token }));
    assert.deepEqual(await intruder.next(), { ok: false });

    // Stopping A leaves B running.
    await r.manager.stop("pa");
    assert.equal(r.manager.view("pa")?.status, "stopped");
    assert.equal(r.manager.view("pb")?.status, "running");
    assert.equal(await pb.bump(), 2);
    pa.close();
    pb.close();
  });

  test("a new version replaces the running world with a new token", async () => {
    const r = await make();
    const one = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "v1" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const two = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "v2" });
    assert.notEqual(one.token, two.token);
    assert.equal(r.manager.view("p1")?.version, "v2");
    await until("running v2", () => r.manager.view("p1")?.status === "running");
  });

  test("memory cap: a world over its memory cap is killed and counts as a crash", async () => {
    const r = await make({ env: () => ({ FAKE_EAT_MB: "200" }), memoryMb: 100, maxRestarts: 0 });
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => r.manager.view("p1")?.status === "crashed", 10_000);
    assert.match(r.manager.view("p1")?.error ?? "", /memory, over the 100 MB cap/);
  });

  test("CPU cap: a world that burns more CPU than its cap for the window is killed", async () => {
    const r = await make({ env: () => ({ FAKE_BUSY: "1" }), cpuPercent: 40, cpuWindowMs: 1_000, maxRestarts: 0, memoryMb: 0 });
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => r.manager.view("p1")?.status === "crashed", 10_000);
    assert.match(r.manager.view("p1")?.error ?? "", /CPU .* over the 40% cap/);
  });

  test("a server that never listens is a crash after the ready timeout", async () => {
    const r = await make({ env: () => ({ FAKE_NO_LISTEN: "1" }), readyTimeoutMs: 600, maxRestarts: 0 });
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("crashed", () => r.manager.view("p1")?.status === "crashed", 5_000);
    assert.match(r.manager.view("p1")?.error ?? "", /did not accept connections/);
  });

  test("a game that is not installed, a bad id and a full pool are refused", async () => {
    const r = await make({ portCount: 1 });
    await assert.rejects(r.manager.start({ partyId: "p1", gameSlug: "missing", version: "main" }), /not installed/);
    await assert.rejects(r.manager.start({ partyId: "../x", gameSlug: "mp-smoke", version: "main" }), /bad party id/);
    await assert.rejects(r.manager.start({ partyId: "p1", gameSlug: "a b", version: "main" }), /bad game/);
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await assert.rejects(r.manager.start({ partyId: "p2", gameSlug: "mp-smoke", version: "main" }), /no free game server slot/);
    await r.manager.stop("p1");
    await r.manager.start({ partyId: "p2", gameSlug: "mp-smoke", version: "main" });
  });

  test("the proxy answers 404 for a bad party id and 503 when no world runs", async () => {
    const r = await make();
    assert.equal(await upgradeStatus(r.port, "/play/..%2F..%2Fetc"), 404);
    assert.equal(await upgradeStatus(r.port, "/play/nobody"), 503);
  });

  test("friends pressing Join together get one world, not two", async () => {
    const r = await make({ portCount: 3 });
    const starts = await Promise.all([1, 2, 3].map(() => r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" })));
    assert.equal(new Set(starts.map((s) => s.token)).size, 1, "one token");
    // Directly on the host too (no manager in front).
    const direct = await Promise.all([1, 2].map(() => r.host.start({ partyId: "p2", gameSlug: "mp-smoke", version: "main" })));
    assert.equal(direct[0]!.token, direct[1]!.token);
    await until("both running", () => r.manager.view("p1")?.status === "running" && r.manager.view("p2")?.status === "running");
    // 3 ports: p1, p2 and one free; a third party still fits.
    await r.manager.start({ partyId: "p3", gameSlug: "mp-smoke", version: "main" });
    const pids = [r.host.pid("p1"), r.host.pid("p2"), r.host.pid("p3")];
    open.splice(open.indexOf(r), 1);
    await r.close();
    for (const pid of pids) assert.throws(() => process.kill(pid!, 0), "no orphan game server after close");
  });

  test("start right after stop: the new world keeps its status and its data folder", async () => {
    const r = await make({}, { idleMs: 0 });
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    const seen: string[] = [];
    r.manager.onChange((v) => seen.push(v.status));
    const stopping = r.manager.stop("p1");
    const { token } = await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await stopping;
    await until("running again", () => r.manager.view("p1")?.status === "running");
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(r.manager.view("p1")?.status, "running");
    assert.equal(seen.at(-1), "running", `last status is the new world's: ${seen.join(",")}`);
    const p = await Player.join(r.port, "p1", token);
    assert.equal(await p.bump(), 1);
    p.close();
  });

  test("the proxy survives malformed URLs and holds the per-party cap under a burst", async () => {
    const r = await make();
    assert.equal(await upgradeStatus(r.port, "/play/%E0%A4%A"), 404);
    assert.equal(await upgradeStatus(r.port, "/play/%"), 404);
    assert.equal(await upgradeStatus(r.port, "/play/nobody"), 503, "still serving after bad input");
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    // Clients that stay connected (T-32a: a client that hangs up frees its slot at once, so hold them).
    const held = await Promise.all(Array.from({ length: 24 }, () => upgradeHold(r.port, "/play/p1")));
    const codes = held.map((h) => h.status);
    for (const h of held) h.sock.destroy();
    assert.equal(codes.filter((c) => c === 101).length, 16, `cap of 16 holds: ${codes.join(",")}`);
    // T-32a: hanging up frees the slots (half-closed upgrade sockets used to keep them).
    await until("slots freed", () => r.manager.view("p1")?.players === 0, 5000);
    const again = await Promise.all(Array.from({ length: 16 }, () => upgradeHold(r.port, "/play/p1")));
    for (const h of again) h.sock.destroy();
    assert.deepEqual(again.map((h) => h.status), Array(16).fill(101));
  });
});


test("T-20 reload hook: a version's project folder and the Reload flags on every launch", async () => {
  const seen: (string | undefined)[] = [];
  const asked: string[] = [];
  const r = await rig({
    reload: {
      projectDir: (partyId, gameSlug, version) => (version === "v2" ? `/live/${partyId}/${gameSlug}/v2` : undefined),
      args: ({ partyId, version, dataDir }) => {
        asked.push(`${partyId}:${version}`);
        return [`--reload-dir=${dataDir}/reload`, `--reload-base=${version}`];
      },
    },
    launch: (i) => {
      seen.push(i.projectDir);
      return { cmd: process.execPath, args: [FAKE, "--", "--server", `--port=${i.port}`, `--token=${i.token}`] };
    },
  });
  try {
    const one = await r.manager.start({ partyId: "p1", gameSlug: "g", version: "v1" });
    await until("v1 running", () => r.host.status("p1")?.status === "running");
    const two = await r.manager.start({ partyId: "p1", gameSlug: "g", version: "v2", keepToken: true });
    assert.equal(two.token, one.token, "a hot-reload restart keeps the party's game token");
    await until("v2 running", () => r.host.status("p1")?.status === "running" && r.host.status("p1")?.version === "v2");
    assert.deepEqual(seen, [undefined, undefined, "/live/p1/g/v2", "/live/p1/g/v2"], "probe and launch both get the folder");
    assert.deepEqual(asked, ["p1:v1", "p1:v2"], "flags once per launch");
    const lines = r.host.logs("p1").map((l) => l.line).filter((l) => l.startsWith("fake server: args"));
    assert.match(lines.at(-1) ?? "", /--reload-dir=\S+\/reload --reload-base=v2$/);
  } finally {
    await r.close();
  }
});

describe("T-24d: the world ticket key", () => {
  test("goes to the game server in its environment with --party, never on the command line or into the logs", async () => {
    const key = Buffer.from("0123456789abcdef0123456789abcdef-T24d", "utf8");
    // T-26c: the world gets the public key only (still kept out of the logs).
    const world = Buffer.from(TEST_WORLD_VERIFY_KEY, "utf8");
    const forms = [key.toString("base64url"), key.toString("base64"), key.toString("hex"), key.toString("utf8"), TEST_WORLD_KEY_ENV, world.toString("hex")];
    const secretBefore = process.env.TICKET_SECRET;
    process.env.TICKET_SECRET = key.toString("utf8"); // the party server's own env must not leak through either
    try {
      const r = await make({ env: () => ({ FAKE_PRINT_ENV: "BP_WORLD_KEY,BP_TICKET_KEY,TICKET_SECRET" }) });
      r.manager.setWorldVerifyKey(TEST_WORLD_VERIFY_KEY);
      await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
      await until("running", () => r.manager.view("p1")?.status === "running");
      await until("env printed", () => r.manager.logs("p1").some((l) => /as hex/.test(l.line)));
      const lines = r.manager.logs("p1").map((l) => l.line);
      const all = lines.join("\n");
      for (const f of forms) assert.ok(!all.includes(f), `the key (${f.slice(0, 6)}...) is not in the logs`);
      assert.ok(lines.includes("fake server: env BP_WORLD_KEY=[redacted]"), "the game got its world key in its env (shown redacted)");
      assert.ok(!all.includes("PRIVATE KEY"), "no signing key anywhere");
      // T-26b: the ticket key itself never reaches the game server.
      assert.ok(lines.includes("fake server: env BP_TICKET_KEY="), "no BP_TICKET_KEY in the game server's env");
      assert.ok(lines.includes("fake server: env TICKET_SECRET="), "the party server's TICKET_SECRET is not passed on");
      const args = lines.find((l) => l.startsWith("fake server: args "))!;
      assert.match(args, / --party=p1( |$)/);
      assert.ok(!/redacted/.test(args), "nothing secret on the command line");
    } finally {
      if (secretBefore === undefined) delete process.env.TICKET_SECRET;
      else process.env.TICKET_SECRET = secretBefore;
    }
  });

  test("without a key nothing changes (local play, the T-22 token check)", async () => {
    const r = await make({ env: () => ({ FAKE_PRINT_ENV: "BP_WORLD_KEY" }) });
    await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
    await until("running", () => r.manager.view("p1")?.status === "running");
    await until("env printed", () => r.manager.logs("p1").some((l) => /env BP_WORLD_KEY=/.test(l.line)));
    const lines = r.manager.logs("p1").map((l) => l.line);
    assert.ok(lines.includes("fake server: env BP_WORLD_KEY="));
    assert.ok(!lines.find((l) => l.startsWith("fake server: args "))!.includes("--party="));
  });

  test("anything but a PEM public key is refused (T-26c: never a shared or private key)", () => {
    const bad = ["", "0123456789abcdef0123456789abcdef", "-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n"];
    for (const k of bad) assert.throws(() => new LocalGameHost({ ports: new PortPool(1, 2), launch: () => undefined, dataRoot: "/tmp", worldVerifyKey: k || "x" }), /PEM public key/);
  });
});

test("T-24d: a launch spec without `--` still gets --party with the key (fail closed)", async () => {
  const r = await make({ worldVerifyKey: TEST_WORLD_VERIFY_KEY, launch: (i) => ({ cmd: process.execPath, args: [FAKE, `--server`, `--port=${i.port}`, `--token=${i.token}`] }) });
  await r.manager.start({ partyId: "p1", gameSlug: "mp-smoke", version: "main" });
  await until("args logged", () => r.manager.logs("p1").some((l) => l.line.startsWith("fake server: args ")));
  const args = r.manager.logs("p1").find((l) => l.line.startsWith("fake server: args "))!.line;
  assert.match(args, / -- --party=p1$/);
});
