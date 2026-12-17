/**
 * T-51b acceptance: lane disagreements in a live party. Three friends on the
 * real party server with the real agents (fake models, $0) and the real
 * merge queue; a scripted harness plays two lanes that change the same line
 * of scripts/player.gd at the same time. Ana's lane ("Faster hero") merges
 * first; Ben's ("Slower hero") then clashes with it, so the party's
 * Director posts the conflict card. No Godot: the queue's parse check is
 * skipped and there is no running world, so "live" is the game folder plus
 * the Board's queue line (the world e2e covers the Godot side).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ConflictCard, Session } from "@buildparty/protocol";
import type { HarnessCall, HarnessOutcome, HarnessRunner } from "../../agents/producer/src/adapter.ts";
import { partyAgents, PartyAgents } from "../src/agents.ts";
import { excerpts } from "../src/conflicts.ts";
import { LiveWorlds } from "../src/live.ts";
import { createPartyServer, type PartyServer } from "../src/server.ts";
import { Friend, postJson, sleep, testConfig, until } from "./helpers.ts";

const TIMEOUT_MS = 5000;
let app: PartyServer;
let base = "";
let ws = "";
let gamesDir = "";
const agents = new Map<string, PartyAgents>();
const PLAYER = "extends Node\nconst SPEED := 200.0\n\nconst JUMP := -560.0\n";

/** What each task does to the game (by task id), and how long it "works". */
const script = new Map<string, { from: string; to: string; ms: number }>();
const harness: HarnessRunner = async (call: HarnessCall): Promise<HarnessOutcome> => {
  const s = script.get(call.taskId) ?? { from: "-560.0", to: "-600.0", ms: 0 };
  const f = join(call.gameDir, "scripts/player.gd");
  const was = readFileSync(f, "utf8");
  await sleep(s.ms);
  writeFileSync(f, was.replace(s.from, s.to));
  return { status: "passed" };
};

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "bp-conflicts-"));
  gamesDir = join(root, "games");
  const config = await testConfig({ gamesDir, playDir: join(root, "play"), models: "fake" });
  base = `http://127.0.0.1:${config.port}`;
  ws = `ws://127.0.0.1:${config.port}`;
  const live = new LiveWorlds({ godot: "godot-not-needed", gamesDir, workDir: join(root, "live"), patchDir: join(root, "patches"), log: () => undefined });
  app = createPartyServer(config, {
    agents: (store) => (partyId) => {
      const a = partyAgents({ config, store, live, harness, publicUrl: base, conflicts: { timeoutMs: TIMEOUT_MS, voteMs: 3000 }, log: () => undefined })(partyId) as PartyAgents;
      agents.set(partyId, a);
      return a;
    },
    games: null,
    chatRate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
});

after(async () => {
  await app?.close();
});

interface Seat {
  f: Friend;
  id: string;
  session?: Session;
}

/** A party of three (Ana hosts, Ben, Cy), its game "slug", Ana's lane "hero" and Ben's lane "feel". */
async function party(slug: string, mode: "everyone" | "leader" = "everyone") {
  const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: 5 });
  const { partyId, hostToken, inviteToken } = created.json as { partyId: string; hostToken: string; inviteToken: string };
  const seat = async (name: string, opts: Record<string, unknown>): Promise<Seat> => {
    const f = await (await Friend.join(ws, partyId, { name, ...opts })).ready();
    const s: Seat = { f, id: f.welcome!.memberId };
    f.room.onMessage("session", (m: { session: Session }) => (s.session = m.session));
    return s;
  };
  const ana = await seat("Ana", { hostToken });
  const ben = await seat("Ben", { inviteToken });
  const cy = await seat("Cy", { inviteToken });
  if (mode === "leader") {
    ana.f.send({ type: "set-mode", mode: "leader", leaderId: cy.id });
    await until(() => ana.f.board?.party.mode === "leader", "leader mode");
  }
  const a = agents.get(partyId)!;
  const link = (a as unknown as { link: { act: (n: string, i: unknown) => { ok: boolean } } }).link;
  const gameDir = join(gamesDir, slug);
  mkdirSync(join(gameDir, "scripts"), { recursive: true });
  writeFileSync(join(gameDir, "project.godot"), "config_version=5\n");
  writeFileSync(join(gameDir, "scripts/player.gd"), PLAYER);
  assert.ok(link.act("setGameSlug", { slug }).ok);
  assert.ok(
    link.act("proposeTasks", {
      lanes: [{ id: "hero", name: "Hero" }, { id: "feel", name: "Feel" }],
      tasks: [
        { id: `${slug}-fast`, laneId: "hero", title: "Faster hero", acceptance: ["the hero runs faster"], agent: "worker" },
        { id: `${slug}-slow`, laneId: "feel", title: "Slower hero", acceptance: ["the hero walks slower"], agent: "worker" },
      ],
    }).ok,
  );
  assert.ok(link.act("claimLane", { memberId: ana.id, laneId: "hero" }).ok);
  assert.ok(link.act("claimLane", { memberId: ben.id, laneId: "feel" }).ok);
  script.set(`${slug}-fast`, { from: "200.0", to: "300.0", ms: 50 });
  script.set(`${slug}-slow`, { from: "200.0", to: "120.0", ms: 400 });
  const run = (a as unknown as { harness: HarnessRunner }).harness;
  const call = (taskId: string, laneId: string, task: string): HarnessCall => ({ gameDir, taskId, laneId, task, acceptance: ["it works"], out: join(gamesDir, "..", "out", taskId) });
  // Both lanes start from the same version; Ana's lands first, Ben's clashes with it.
  const runs = Promise.all([run(call(`${slug}-fast`, "hero", "Faster hero")), run(call(`${slug}-slow`, "feel", "Slower hero"))]);
  const seats = [ana, ben, cy];
  const card = async (stage: ConflictCard["stage"]) =>
    until(() => {
      const cs = seats.map((s) => s.session?.conflicts?.at(-1));
      return cs.every((c) => c && c.stage === stage && c.id === cs[0]!.id) ? cs[0] : undefined;
    }, `the conflict card at ${stage} for all three`, 8000);
  const speed = () => readFileSync(join(gameDir, "scripts/player.gd"), "utf8").match(/SPEED := ([\d.]+)/)![1];
  return { partyId, a, ana, ben, cy, seats, runs, card, speed, slug };
}

const statusOf = (f: Friend, taskId: string) => f.board?.status.find((l) => l.agent === `queue:${taskId}`)?.text;

/** Every friend's Board shows the same queue line for the task, and it is live. */
async function converged(seats: Seat[], taskId: string): Promise<string> {
  return until(() => {
    const lines = seats.map((s) => statusOf(s.f, taskId));
    return lines.every((l) => l && l === lines[0]) && /Live in version|kept|parked|lost/i.test(lines[0]!) ? lines[0] : undefined;
  }, `all three Boards agree on ${taskId}`, 8000);
}

test("both owners agree: the card reaches both owners (and Cy), their pick applies, the other version is parked", { timeout: 60_000 }, async () => {
  const p = await party("agree");
  const c = await p.card("asking-owners");
  // Plain words, both sides, each side's lines as its before/after.
  assert.match(c.text, /Ben wants "Slower hero", Ana wants "Faster hero"/);
  assert.deepEqual(c.files, ["scripts/player.gd"]);
  assert.equal(c.sides.find((s) => s.pick === "change")?.lines, "const SPEED := 120.0");
  assert.equal(c.sides.find((s) => s.pick === "live")?.lines, "const SPEED := 300.0");
  assert.equal(c.before, "const SPEED := 200.0");
  assert.deepEqual([...c.waitingFor].sort(), [p.ana.id, p.ben.id].sort(), "the two owners are asked first");
  assert.ok(c.deadlineAt > Date.now(), "a countdown");
  // Each owner's own buddy asks them.
  for (const s of [p.ana, p.ben]) await until(() => s.f.buddy.some((b) => /Which version should the game keep/.test(b.text)), `${s.id}'s buddy asks`);
  assert.ok(!p.cy.f.buddy.some((b) => /Which version/.test(b.text)), "Cy is not an owner");
  // Cy can't pick yet.
  p.cy.f.send({ type: "conflict-pick", cardId: c.id, pick: "live" });
  await p.cy.f.lastNotice("not-allowed");
  // Ana taps "Keep theirs" on the card; Ben answers his buddy in chat.
  p.ana.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  await until(() => p.seats.every((s) => s.session?.conflicts?.at(-1)?.answered.includes(p.ana.id)), "Ana answered");
  p.ben.f.send({ type: "chat-to-buddy", text: "mine please" });
  const d = await p.card("decided");
  assert.equal(d.decided?.pick, "change");
  assert.equal(d.decided?.by, "owners");
  assert.equal(d.decided?.undoable, false, "the friends decided: no undo");
  const [fast, slow] = await p.runs;
  assert.equal(fast.status, "passed");
  assert.equal(slow.status, "passed", slow.error);
  assert.equal(p.speed(), "120.0", "Ben's version is in the game");
  await converged(p.seats, `${p.slug}-slow`);
  // Ana's version is parked, and the decision is in the party's history.
  const parked = p.a.conflicts.parking.list();
  assert.equal(parked.length, 1);
  assert.equal(parked[0]!.title, "Faster hero");
  assert.match(parked[0]!.files.get("scripts/player.gd")!.toString(), /300\.0/);
  const hist = p.a.conflicts.decisions();
  assert.equal(hist.length, 1);
  assert.equal(hist[0]!.by, "owners");
  assert.deepEqual(hist[0]!.answers, { [p.ana.id]: "theirs", [p.ben.id]: "mine" });
  for (const s of p.seats) assert.deepEqual(s.f.invalid, [], "every server message fits the protocol");
});

test("leader mode: the owners disagree, Cy (the leader) decides; the loser is parked and Ben is offered a rework task", { timeout: 60_000 }, async () => {
  const p = await party("leader", "leader");
  const c = await p.card("asking-owners");
  p.ana.f.send({ type: "conflict-pick", cardId: c.id, pick: "live" });
  p.ben.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  const l = await p.card("leader");
  assert.deepEqual(l.waitingFor, [p.cy.id]);
  await until(() => p.cy.f.buddy.some((b) => /you lead, so you decide/.test(b.text)), "Cy's buddy asks the leader");
  // Ben can't decide for the leader.
  p.ben.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  await p.ben.f.lastNotice("not-allowed");
  p.cy.f.send({ type: "conflict-pick", cardId: c.id, pick: "live" });
  const d = await p.card("decided");
  assert.equal(d.decided?.by, "leader");
  assert.equal(d.decided?.pick, "live");
  const [, slow] = await p.runs;
  assert.equal(slow.status, "failed", "Ben's change lost (it is parked, not merged)");
  assert.equal(p.speed(), "300.0", "Ana's version stays");
  const parked = p.a.conflicts.parking.list();
  assert.equal(parked.length, 1);
  assert.equal(parked[0]!.title, "Slower hero");
  // Ben's buddy offers to rework it as a new task; a yes puts it on the Board.
  await until(() => p.a.callouts.list().some((x) => x.memberId === p.ben.id && x.status === "confirming" && /Rework my version "Slower hero"/.test(x.text)), "the rework offer");
  p.ben.f.send({ type: "chat-to-buddy", text: "yes" });
  const task = await until(() => p.ben.f.board?.tasks.find((t) => /Rework|Slower hero|slower/i.test(t.title) && t.id.startsWith("t-")), "the rework task on the Board");
  assert.equal(task.status === "todo" || task.status === "doing" || task.status === "done" || task.status === "review", true);
});

test("everyone mode: the owners disagree and a quick vote decides (picks stay hidden until then)", { timeout: 60_000 }, async () => {
  const p = await party("vote");
  const c = await p.card("asking-owners");
  p.ana.f.send({ type: "conflict-pick", cardId: c.id, pick: "live" });
  p.ben.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  const v = await p.card("vote");
  assert.deepEqual([...v.waitingFor].sort(), [p.ana.id, p.ben.id, p.cy.id].sort());
  p.cy.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  p.ana.f.send({ type: "conflict-pick", cardId: c.id, pick: "live" });
  const mid = await until(() => {
    const x = p.ana.session?.conflicts?.at(-1);
    return x?.stage === "vote" && x.answered.length === 2 ? x : undefined;
  }, "two votes in");
  assert.ok(!JSON.stringify(mid).includes('"votes"'), "who voted for what stays hidden");
  p.ben.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  const d = await p.card("decided");
  assert.equal(d.decided?.by, "vote");
  assert.equal(d.decided?.pick, "change");
  assert.match(d.decided!.why, /2 of 3/);
  const [, slow] = await p.runs;
  assert.equal(slow.status, "passed", slow.error);
  assert.equal(p.speed(), "120.0");
  await converged(p.seats, `${p.slug}-slow`);
});

test("timeout: nobody answers, the Director's pick applies, and one tap on Undo brings the other version back", { timeout: 60_000 }, async () => {
  const p = await party("timeout");
  await p.card("asking-owners");
  const d = await until(() => {
    const cs = p.seats.map((s) => s.session?.conflicts?.at(-1));
    return cs.every((x) => x?.stage === "timed-out") ? cs[0] : undefined;
  }, "the timeout for all three", TIMEOUT_MS + 8000);
  assert.equal(d.decided?.by, "timeout");
  assert.equal(d.decided?.pick, "live", "the default Director keeps what players have");
  assert.equal(d.decided?.undoable, true);
  await p.runs;
  assert.equal(p.speed(), "300.0");
  await until(() => p.seats.every((s) => s.f.notices.some((n) => n.code === "conflict" && /One tap undoes it/.test(n.text))), "the announcement");
  // Cy is neither an owner, the host nor the leader.
  p.cy.f.send({ type: "conflict-undo", decisionId: d.decided!.decisionId });
  await p.cy.f.lastNotice("not-allowed");
  p.ben.f.send({ type: "conflict-undo", decisionId: d.decided!.decisionId });
  await until(() => p.seats.every((s) => s.session?.conflicts?.at(-1)?.stage === "undone"), "undone on every card");
  assert.equal(p.speed(), "120.0", "Ben's version is back in the game");
  // Nothing lost: the undo parked Ana's version too.
  assert.deepEqual(p.a.conflicts.parking.list().map((x) => x.title).sort(), ["Faster hero", "Slower hero"]);
  assert.ok(p.a.conflicts.decisions()[0]!.undoneAt, "the history records the undo");
  // A second tap has nothing left to undo.
  p.ben.f.send({ type: "conflict-undo", decisionId: d.decided!.decisionId });
  await until(() => p.ben.f.notices.filter((n) => n.code === "not-allowed").length >= 1, "a second undo is refused");
});

test("excerpts: each side's changed lines and what they replaced", () => {
  const b = (s: string) => Buffer.from(s);
  const e = excerpts({
    change: { id: "a", laneId: "x", title: "A" },
    live: { id: "b", laneId: "y", title: "B" },
    files: [{ path: "p.gd", base: b("x\nconst S := 1\n"), live: b("x\nconst S := 2\n"), change: b("x\nconst S := 3\n") }, { path: "i.png", base: b("\0png"), live: b("\0a"), change: b("\0b") }],
  });
  assert.deepEqual(e, { change: "const S := 3", live: "const S := 2", before: "const S := 1" });
});
