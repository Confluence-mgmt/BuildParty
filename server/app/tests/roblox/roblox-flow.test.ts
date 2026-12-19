/**
 * T-38 acceptance: a group builds a Roblox game through the real party server
 * with scripted fake models. Two friends pitch, the Director merges, they vote
 * Roblox as the target and the obby kit, the Producer gives Roblox lanes, the
 * plan is locked in, and the build runs on the Roblox adapter: two lane tasks
 * (gameplay and world) go through the real harness with a scripted worker,
 * the real Roblox build check as the build gate and a scripted reviewer; the
 * rest are T-15's dry stand-ins. Then the play page offers the .rbxl, the
 * download is a real place file, and the live world is refused.
 *
 * Needs the Roblox tools (BP_ROBLOX_BIN): `make roblox-test` (the CI `roblox` job).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Session } from "@buildparty/protocol";
import { robloxEngine } from "../../../engines/roblox/adapter.ts";
import { FakeJudge, FakeLead, FakeWorker } from "../../../harness/src/fake.ts";
import { runHarness } from "../../../harness/src/harness.ts";
import type { GateRunner } from "../../../harness/src/types.ts";
import { ROBLOX_KITS } from "../../../flow/src/kits.ts";
import { cliHarnessRunner, type HarnessCall, type HarnessOutcome } from "../../../agents/producer/src/index.ts";
import { partyAgents, REPO_ROOT } from "../../src/agents.ts";
import { NO_LIVE_WORLD, RobloxPlayBuilder } from "../../src/robloxbuild.ts";
import { createPartyServer } from "../../src/server.ts";
import { Friend, postJson, testConfig, until } from "../helpers.ts";

type F = Friend & { session?: Session };
const watch = (f: Friend): F => {
  const g = f as F;
  f.room.onMessage("session", (m: { session: Session }) => (g.session = m.session));
  return g;
};

async function pitch(f: F, idea: string): Promise<void> {
  const me = f.welcome!.memberId;
  const script = ["I like building obby courses", idea, "ok", "ok", "ok", "ok", "ok", "ok"];
  for (let i = 0; i < 20; i++) {
    if (f.board!.cards.some((c) => c.authorId === me && c.kind === "pitch")) return;
    const last = f.buddy.filter((b) => b.memberId === me).at(-1)?.text ?? "";
    const n = f.buddy.length;
    f.send({ type: "chat-to-buddy", text: /May I post|post it/i.test(last) ? "yes" : script.shift() ?? "ok" });
    await until(() => f.buddy.length > n || f.board!.cards.some((c) => c.authorId === me && c.kind === "pitch"), "a buddy reply", 10_000);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no pitch from ${me}`);
}

/** The two lane tasks that run for real: what the scripted worker writes, and what the scripted reviewer looks for. */
const REAL: Record<string, { lane: string; files: Record<string, string> }> = {
  "Make the kit yours": {
    lane: "gameplay",
    files: {
      "src/shared/Title.luau": '--!strict\n-- The game\'s title (T-38 scenario).\nreturn "Sky Hop"\n',
      "tests/Title.spec.luau": 'describe("title", function()\n\tit("is the group\'s game", function()\n\t\texpect(rbx.require("src/shared/Title.luau")).toBe("Sky Hop")\n\tend)\nend)\n',
    },
  },
  "World layout": {
    lane: "world",
    files: {
      "tests/BPIds.spec.luau":
        'describe("course ids", function()\n\tit("gives every key part a unique BPId", function()\n\t\tlocal place = rbx.place()\n\t\tlocal folder = place.require("src/shared/Course.luau").build(place.game.Workspace)\n\t\tlocal seen = {}\n\t\tfor _, part in folder:GetChildren() do\n\t\t\tlocal id = part:GetAttribute("BPId")\n\t\t\texpect(seen[id]).toBeNil()\n\t\t\tseen[id] = true\n\t\tend\n\tend)\nend)\n',
    },
  },
};

test("a group picks Roblox, then the obby kit; 2 lane tasks pass the gates; the .rbxl download works", { timeout: 300_000 }, async () => {
  // Like the T-35/T-37 Roblox suites: CI runners have no user namespaces, so the checks run unisolated here.
  const engine = robloxEngine({ allowUnisolated: true });
  assert.ok(engine.available(), "needs the Roblox tools: run under make roblox-test (BP_ROBLOX_BIN)");
  // The flow's Roblox kits are the adapter's multiplayer kits.
  assert.deepEqual(ROBLOX_KITS.map((k) => k.slug).sort(), engine.kits().filter((k) => k.multiplayer).map((k) => k.slug).sort());

  // Never under /tmp: the Roblox check's sandbox has a private /tmp (T-35).
  mkdirSync(join(REPO_ROOT, "build"), { recursive: true });
  const root = mkdtempSync(join(REPO_ROOT, "build", "t38-roblox-flow-"));
  const ran: { title: string; lane: string; status: string; gates: string }[] = [];
  const dry = cliHarnessRunner({ fake: true });
  const gates: GateRunner = {
    async run(i) {
      const t0 = Date.now();
      const build = await engine.checks().run(i.copyDir, join(i.outDir, "build-gate"));
      const key = Object.keys(REAL).find((k) => i.task.startsWith(`${k}:`));
      const want = Object.keys(key ? REAL[key].files : {}).filter((f) => f.startsWith("tests/"));
      const seen = want.every((f) => existsSync(join(i.copyDir, f)));
      const gs = [
        { gate: "build" as const, ok: build.ok, reason: build.ok ? `Roblox checks passed in ${Date.now() - t0} ms` : build.logTail.slice(-800) },
        { gate: "playtest" as const, ok: true, skipped: true, reason: "no headless Roblox: the specs are the evidence" },
        { gate: "reviewer" as const, ok: build.ok && seen, reason: seen ? "scripted reviewer: the named spec is there and passes" : "scripted reviewer: the named spec is missing" },
      ];
      const failed = gs.find((g) => !g.ok);
      return { accepted: !failed, ...(failed ? { failedGate: failed.gate, reason: failed.reason } : {}), gates: gs, screenshots: [], usage: { costUsd: 0, turns: 0 } };
    },
  };
  const harness = async (call: HarnessCall): Promise<HarnessOutcome> => {
    const key = Object.keys(REAL).find((k) => call.task.startsWith(`${k}:`));
    if (!key) return dry(call);
    const worker = new FakeWorker([(t) => {
      for (const [f, body] of Object.entries(REAL[key].files)) t.write(f, body);
    }]);
    const r = await runHarness(
      { gameDir: call.gameDir, task: call.task, acceptance: call.acceptance, taskId: call.taskId, artifactsDir: call.out, workRoot: join(root, "work"), attemptsDir: null },
      { lead: new FakeLead(), worker, judge: new FakeJudge(), checks: engine.checks({ quick: true }), gates, engine },
    );
    ran.push({ title: key, lane: call.laneId, status: r.status, gates: (r.attempts.at(-1)?.gates ?? []).map((g) => `${g.gate}:${g.ok}`).join(",") });
    return r as unknown as HarnessOutcome;
  };

  // "Publish to Roblox": T-37's publishPlace stands in here (no network); it records the place file.
  const published: string[] = [];
  const robloxPublisher = async (file: string) => {
    published.push(file);
    return { status: "published" as const, universeId: "1", placeId: "123", version: 7, url: "https://www.roblox.com/games/123" };
  };
  const config = await testConfig({
    gamesDir: join(root, "games"), playDir: join(root, "play"), models: "fake",
    waits: { pitchMs: 60_000, voteMs: 60_000, reviewMs: 60_000, questionMs: 60_000 },
  });
  const base = `http://127.0.0.1:${config.port}`;
  const app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, publicUrl: base, harness, robloxBuilder: new RobloxPlayBuilder({ workRoot: join(root, "rbxl"), allowUnisolated: true }), robloxPublisher, log: () => undefined }),
    chatRate: { perSecond: 100, burst: 100 },
    rate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
  const friends: F[] = [];
  try {
    const { partyId, hostToken, inviteToken } = (await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 10, mode: "everyone" })).json;
    const ws = `ws://127.0.0.1:${config.port}`;
    const ana = watch(await Friend.join(ws, partyId, { name: "Ana", hostToken }));
    const ben = watch(await Friend.join(ws, partyId, { name: "Ben", inviteToken }));
    friends.push(ana, ben);
    for (const f of friends) await f.ready();

    ana.send({ type: "start-phase", phase: "ideate" });
    await until(() => friends.every((f) => f.board?.party.phase === "ideate"), "ideate");
    await pitch(ana, "An obby where we jump across floating sky islands to reach the top");
    await pitch(ben, "A platformer race up a tower of moving platforms");
    await until(() => ana.session?.director?.stage === "vote", "the Director's vote", 30_000);
    const merged = ana.board!.cards.filter((c) => c.kind === "merged");
    for (const f of friends) f.send({ type: "vote", cardId: merged[0].id, value: 1 });
    await until(() => ana.board!.party.phase === "realize" && ana.board!.party.gameSlug, "realize", 30_000);
    const slug = ana.board!.party.gameSlug!;
    const gameDir = join(config.gamesDir, slug);

    // Realize: "ok" everywhere, Roblox for the target, the obby kit after it.
    const steps: string[] = [];
    for (let i = 0; i < 14; i++) {
      const q = await until(() => (ana.session?.stage !== "questions" ? "done" : ana.session?.question), "a realize question", 30_000);
      if (q === "done") break;
      steps.push(q.step);
      if (q.step === "target") {
        const opt = q.options.find((o) => o.id === "roblox");
        assert.ok(opt, "Roblox is a target option");
        assert.match(opt.label, /Roblox Studio/);
        assert.equal(q.recommended, "web", "web stays the recommended target");
      }
      if (q.step === "robloxKit") assert.deepEqual(q.options.map((o) => o.id), ["obby", "arena", "tycoon"]);
      const answer = q.step === "target" ? "roblox" : q.step === "robloxKit" ? "obby" : "ok";
      for (const f of friends) f.send({ type: "realize-vote", answer });
      await until(() => ana.session?.question?.step !== q.step, `${q.step} settled`, 15_000);
    }
    assert.deepEqual(steps.slice(-2), ["target", "robloxKit"], "the Roblox kit question comes right after the target");
    await until(() => ana.session?.stage === "approval", "the plan waits for approval", 30_000);
    assert.equal(ana.session!.engine, "roblox", "the target badge");
    const plan = JSON.parse(readFileSync(join(gameDir, ".buildparty", "plan.json"), "utf8"));
    assert.equal(plan.engine, "roblox");
    assert.equal(plan.kit.slug, "obby");
    assert.deepEqual(ana.board!.lanes.map((l) => l.id).sort(), ["data", "gameplay", "ui", "world"]);
    assert.match(readFileSync(join(gameDir, ".buildparty", "GameSoul.md"), "utf8"), /- \*\*Engine:\*\* roblox/);

    for (const f of [ben]) f.send({ type: "ready", ready: true });
    await until(() => ana.board!.party.ready?.length === 1, "Ben is in");
    ana.send({ type: "lock-plan" });
    await until(() => ana.board!.party.planApproved, "plan locked in", 15_000);

    const build = await until(() => (["built", "failed"].includes(ana.session?.stage ?? "") ? ana.session!.build : undefined), "the build", 240_000);
    assert.equal(build.status, "done", JSON.stringify(build));
    // The build ran on the Roblox adapter: the obby kit was copied, and 2 lane tasks passed the real gates.
    assert.ok(existsSync(join(gameDir, "default.project.json")), "the Roblox kit is the game");
    assert.ok(existsSync(join(gameDir, "src/shared/Course.luau")), "the obby kit");
    assert.deepEqual(
      ran.map((r) => [r.title, r.lane, r.status]),
      [["Make the kit yours", "gameplay", "passed"], ["World layout", "world", "passed"]],
      JSON.stringify(ran),
    );
    for (const r of ran) assert.equal(r.gates, "build:true,playtest:true,reviewer:true");
    assert.ok(existsSync(join(gameDir, "tests/Title.spec.luau")) && existsSync(join(gameDir, "tests/BPIds.spec.luau")), "both changes merged");
    assert.ok(ana.board!.tasks.filter((t) => t.status === "done").length >= 2);

    // The play page: Download .rbxl, the 3-step guide, publish off without the key.
    assert.equal(build.engine, "roblox");
    assert.equal(build.publish?.on, false);
    assert.equal(build.download?.file, `${slug}.rbxl`);
    const page = await fetch(base + build.playUrl);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Download [a-z0-9-]+\.rbxl/);
    assert.equal((html.match(/<li>/g) ?? []).length, 3, "the 3-step guide");
    assert.match(html, /Roblox Studio/);
    const rbxl = await fetch(base + build.download!.url);
    assert.equal(rbxl.status, 200);
    const bytes = Buffer.from(await rbxl.arrayBuffer());
    assert.equal(bytes.subarray(0, 8).toString("latin1"), "<roblox!", "a binary Roblox place");
    assert.ok(bytes.length > 1000);
    assert.ok(friends.every((f) => f.buddy.some((b) => /Roblox Studio/.test(b.text))), "every buddy says how to open it");

    // No live world for a Roblox game.
    ben.send({ type: "join-world" });
    assert.equal((await ben.lastNotice("no-live-world")).text, NO_LIVE_WORLD);

    // Publish to Roblox: host only, refused without the Open Cloud keys, then publishes the built .rbxl.
    ben.notices.length = 0;
    ben.send({ type: "publish-roblox", confirm: true });
    assert.match((await ben.lastNotice("not-allowed")).text, /Only the host/);
    ana.notices.length = 0;
    ana.send({ type: "publish-roblox", confirm: true });
    assert.match((await ana.lastNotice("not-allowed")).text, /missing ROBLOX_API_KEY/);
    assert.equal(published.length, 0, "nothing is sent without the keys");
    const keys = { ROBLOX_API_KEY: "test-key", ROBLOX_UNIVERSE_ID: "1", ROBLOX_PLACE_ID: "123" };
    Object.assign(process.env, keys);
    try {
      ana.send({ type: "publish-roblox", confirm: true });
      const pub = await until(() => (ana.session?.build?.publish?.url ? ana.session.build.publish : undefined), "the publish", 10_000);
      assert.equal(pub.version, 7);
      assert.equal(pub.url, "https://www.roblox.com/games/123");
      assert.deepEqual(published, [join(config.playDir, slug, `${slug}.rbxl`)]);
      await until(() => friends.every((f) => f.buddy.some((b) => /live on Roblox \(version 7\)/.test(b.text))), "everyone hears it is live");
    } finally {
      for (const k of Object.keys(keys)) delete process.env[k];
    }
    assert.equal(friends.reduce((k, f) => k + f.invalid.length, 0), 0, "every server message is protocol-valid");
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
