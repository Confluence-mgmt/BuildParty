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
import { answerOf, excerpts, PartyConflicts } from "../src/conflicts.ts";
import { LiveWorlds } from "../src/live.ts";
import { directorFor } from "../src/queue.ts";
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
async function party(slug: string, mode: "everyone" | "leader" = "everyone", slow: { from: string; to: string } = { from: "200.0", to: "120.0" }) {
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
  script.set(`${slug}-slow`, { ...slow, ms: 400 });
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
  // Ordinary chat never decides: a question naming the other friend is not an answer.
  p.ben.f.send({ type: "chat-to-buddy", text: "what did Ana change?" });
  p.ben.f.send({ type: "chat-to-buddy", text: "I like bananas and my own ideas" });
  await sleep(300);
  assert.equal(p.ben.session?.conflicts?.at(-1)?.stage, "asking-owners");
  assert.deepEqual(p.ben.session?.conflicts?.at(-1)?.answered, []);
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

test("the kept change fails its checks: nothing is announced as kept, the live version stays, and its own owner is offered the rework", { timeout: 60_000 }, async () => {
  // Ben's version adds editor code (@tool), which the queue's gate refuses after the friends pick it.
  const p = await party("fails", "everyone", { from: "extends Node\nconst SPEED := 200.0", to: "@tool\nextends Node\nconst SPEED := 120.0" });
  const c = await p.card("asking-owners");
  p.ana.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  p.ben.f.send({ type: "conflict-pick", cardId: c.id, pick: "change" });
  const [, slow] = await p.runs;
  assert.equal(slow.status, "failed", "Ben's change was refused by the gate");
  assert.equal(p.speed(), "300.0", "Ana's version is still live");
  const d = await until(() => {
    const x = p.ana.session?.conflicts?.at(-1);
    return x?.decided && /did not go live/.test(x.decided.why) ? x : undefined;
  }, "the card says the kept version did not go live");
  assert.equal(d.decided!.undoable, false);
  // History: one record, marked failed; never a plain "Ben's version was kept".
  const hist = p.a.conflicts.decisions();
  assert.equal(hist.length, 1);
  assert.ok(hist[0]!.failed, JSON.stringify(hist[0]));
  // Ana's version was never lost: her copy in the lot is marked back, and she gets no rework offer.
  const parked = p.a.conflicts.parking.list();
  const anas = parked.find((x) => x.title === "Faster hero")!;
  assert.ok(anas.recovered, "Ana's parked copy is marked as still live");
  await until(() => p.a.callouts.list().some((x) => x.memberId === p.ben.id && /Rework my version "Slower hero"/.test(x.text)), "Ben is offered the rework");
  assert.ok(!p.a.callouts.list().some((x) => x.memberId === p.ana.id), "Ana is not offered a rework of a live version");
  assert.ok(!p.ana.f.notices.some((n) => n.code === "conflict" && /kept "Slower hero"/.test(n.text)), "no notice that Ben's version was kept");
  await until(() => p.ana.f.notices.some((n) => n.code === "conflict" && /didn't pass its checks/.test(n.text)), "the failure notice");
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

test("answerOf: only short whole answers count", () => {
  const card = {
    sides: [{ pick: "change" as const, name: "Ben", title: "S", taskId: "a" }, { pick: "live" as const, name: "Ana", title: "F", taskId: "b" }],
    options: [{ pick: "change" as const, label: "x" }, { pick: "live" as const, label: "y" }],
  };
  const merged = { ...card, options: [...card.options, { pick: "merged" as const, label: "m" }] };
  assert.equal(answerOf("mine please", card, "change"), "change");
  assert.equal(answerOf("Keep theirs!", card, "change"), "live");
  assert.equal(answerOf("either is fine", card, "change"), "either");
  assert.equal(answerOf("both are fine", merged, "change"), "either", "'both are fine' means either, not the mix");
  assert.equal(answerOf("the mix", merged, "live"), "merged");
  assert.equal(answerOf("the mix", card, "live"), undefined, "no mix offered");
  assert.equal(answerOf("Ana's", card), "live");
  assert.equal(answerOf("keep Ana's version", card), "live");
  assert.equal(answerOf("what did Ana change?", card, "change"), undefined);
  assert.equal(answerOf("banana", card, "change"), undefined);
  assert.equal(answerOf("is mine better", card, "change"), undefined);
  assert.equal(answerOf("tell the director thanks", card, "change"), undefined);
});

test("a long party: old decisions leave memory (history keeps them); a failed case closes its card", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-conflicts-unit-"));
  const board = { party: { id: "p", mode: "everyone", hostId: "h" }, members: [{ id: "h", name: "Hal" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  let changed = 0;
  const notices: string[] = [];
  const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => void changed++, queue: () => undefined, dir, timeoutMs: 2000, notice: (_m, _l, t) => notices.push(t) });
  const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
  const kase = (i: number) => ({
    change: { id: `c${i}`, laneId: "a", ownerId: "gone1", title: `C${i}` },
    live: { id: `l${i}`, laneId: "b", ownerId: "gone2", title: `L${i}` },
    files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b("3") }],
  });
  // Owners who are not in the party don't mind: each case is decided at once.
  for (let i = 0; i < 25; i++) await pc.director.resolve(kase(i));
  assert.equal(pc.resolver.decisions.length, 20);
  assert.ok(pc.resolver.cards.size <= 20);
  assert.equal(pc.decisions().length, 25, "the history file keeps every decision");
  assert.ok(pc.session().length <= 6);
  // A case that throws after its card is up: the card goes, nobody waits on it.
  const real = pc.resolver.resolve.bind(pc.resolver);
  let seen = false;
  pc.resolver.resolve = async (c) => {
    (pc as unknown as { onCard: (v: unknown) => void }).onCard({ id: "conflict-x", text: "t", files: ["p.gd"], sides: [{ pick: "change", name: "A", title: "A", taskId: c.change.id }, { pick: "live", name: "B", title: "B", taskId: c.live.id }], options: [{ pick: "change", label: "a" }, { pick: "live", label: "b" }], recommended: "live", recommendedWhy: "w", stage: "asking-owners", deadlineAt: Date.now() + 1000 });
    seen = pc.session().some((x) => x.id === "conflict-x");
    throw new Error("disk full");
  };
  await assert.rejects(pc.director.resolve(kase(99)), /disk full/);
  assert.ok(seen, "the card was up");
  assert.ok(!pc.session().some((c) => c.id === "conflict-x"));
  assert.ok(notices.some((n) => /couldn't settle/.test(n)));
  pc.resolver.resolve = real;
  pc.close();
});

test("closing the party's agents mid-case decides nothing for the friends: the case ends on the timeout, undoable", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-conflicts-close-"));
  const board = { party: { id: "p", mode: "everyone", hostId: "a" }, members: [{ id: "a", name: "Ana" }, { id: "b", name: "Ben" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 600 });
  const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
  const kase = (i: number) => ({
    change: { id: `c${i}`, laneId: "x", ownerId: "b", title: "Slower" },
    live: { id: `l${i}`, laneId: "y", ownerId: "a", title: "Faster" },
    files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b("3") }],
  });
  // T-51c: close unrefs the case timers (a stopping server never waits on them); this test keeps its own loop alive.
  const hold = setInterval(() => undefined, 1000);
  try {
    const open = pc.director.resolve(kase(1));
    await until(() => pc.session().some((c) => c.stage === "asking-owners" && c.waitingFor.length === 2), "both owners asked");
    pc.close();
    // A case that opens after close is not decided for anyone either.
    const late = pc.director.resolve(kase(2));
    const [r1, r2] = await Promise.all([open, late]);
    for (const r of [r1, r2]) {
      assert.equal(r.decision?.by, "timeout", JSON.stringify(r.decision?.by));
      assert.equal(r.decision?.undoable, true);
    }
    assert.ok(!pc.decisions().some((d) => d.by === "owners" || d.by === "vote"));
  } finally {
    clearInterval(hold);
  }
});

test("a vote whose case already closed ends at once with no votes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-conflicts-vote-"));
  const board = { party: { id: "p", mode: "everyone", hostId: "a" }, members: [{ id: "a", name: "Ana" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, voteMs: 60_000 });
  const ac = new AbortController();
  ac.abort();
  const t0 = Date.now();
  const votes = await (pc as unknown as { vote: (q: unknown, v: string[], s: AbortSignal) => Promise<Record<string, string>> }).vote({ cardId: "x", text: "t", options: [], recommended: "live" }, ["a"], ac.signal);
  assert.deepEqual(votes, {});
  assert.ok(Date.now() - t0 < 1000);
});

test("undo rights and the 20-decision window: a shown card loses Undo, a decision mid-undo is kept, the leader undoes only in leader mode", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-conflicts-window-"));
  const board = { party: { id: "p", mode: "everyone", hostId: "h", leaderId: "l" }, members: [{ id: "h", name: "Hal" }, { id: "l", name: "Lu" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  let release: (() => void) | undefined;
  let restores = 0;
  const queue = {
    restore: () => {
      restores++;
      return new Promise((r) => (release = () => r({ status: "merged", version: "m9", batch: [], ms: 1, cached: [] })));
    },
  };
  const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => queue as never, dir, timeoutMs: 30 });
  const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
  // Owners are party members who never answer: each case times out (the Director's pick, undoable).
  const kase = (i: number) => ({
    change: { id: `c${i}`, laneId: "x", ownerId: "l", title: `C${i}` },
    live: { id: `l${i}`, laneId: "y", ownerId: "h", title: `L${i}` },
    files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b(String(i + 3)) }],
  });
  const first = await pc.director.resolve(kase(0));
  const id = first.decision!.id;
  assert.equal(first.decision?.by, "timeout");
  // The leader (an owner here too) is refused in everyone mode only when not an owner: use a non-owner leader.
  board.members.push({ id: "z", name: "Zed" });
  (board.party as { leaderId: string }).leaderId = "z";
  assert.match((await pc.undo("z", id)).note ?? "", /Only the two owners/);
  // Two taps at once: the second is told it's on its way; the first holds the decision through 25 more decisions.
  const tap1 = pc.undo("h", id);
  const tap2 = await pc.undo("l", id);
  assert.match(tap2.note ?? "", /already on its way/);
  for (let i = 1; i <= 25; i++) await pc.director.resolve(kase(i));
  assert.ok(pc.resolver.decisions.some((d) => d.id === id), "a decision mid-undo is not forgotten");
  release!();
  assert.deepEqual(await tap1, { ok: true });
  assert.equal(restores, 1);
  // A card still on screen whose decision left the window shows no Undo: 20 clean merges (no card) push it out.
  const shownId = (await pc.director.resolve(kase(50))).decision!.id;
  const clean = (i: number) => ({
    change: { id: `cc${i}`, laneId: "x", ownerId: "l", title: "a" },
    live: { id: `cl${i}`, laneId: "y", ownerId: "h", title: "b" },
    files: [{ path: "q.gd", base: Buffer.from("1\n2\n3\n4\n5\n"), live: Buffer.from("x\n2\n3\n4\n5\n"), change: Buffer.from("1\n2\n3\n4\ny\n") }],
  });
  for (let i = 0; i < 20; i++) {
    const d = (await pc.director.resolve(clean(i))).decision!;
    assert.equal(d.by, "clean-merge");
    // The queue reports the merged change live (a kept change is final only then).
    pc.director.settled!(d.id, "live", `m${i}`);
  }
  assert.ok(!pc.resolver.decisions.some((d) => d.id === shownId), "forgotten");
  const card = pc.session().find((c) => c.decided?.decisionId === shownId);
  assert.ok(card, "its card is still shown");
  assert.equal(card.decided!.undoable, false);
  // Leader mode: the leader may undo.
  (board.party as { mode: string }).mode = "leader";
  const last = (await pc.director.resolve(kase(60))).decision!;
  const leaderTap = pc.undo("z", last.id);
  release!();
  assert.deepEqual(await leaderTap, { ok: true });
});

test("a kept change waiting to go live: Undo says so, and works once the queue reports it live", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-conflicts-pending-"));
  const board = { party: { id: "p", mode: "everyone", hostId: "h", leaderId: "l" }, members: [{ id: "h", name: "Hal" }, { id: "l", name: "Lu" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  const recommender = { recommend: async () => ({ pick: "change" as const, why: "it fixes a report" }) };
  const pc = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir, timeoutMs: 30, recommender });
  const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
  const keep = { change: { id: "c70", laneId: "x", ownerId: "l", title: "C70" }, live: { id: "l70", laneId: "y", ownerId: "h", title: "L70" }, files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b("73") }] };
  const kept = (await pc.director.resolve(keep)).decision!;
  assert.equal(kept.pick, "change");
  assert.match((await pc.undo("h", kept.id)).note ?? "", /once the kept version is live/);
  assert.equal(pc.session().find((c) => c.decided?.decisionId === kept.id)?.decided?.undoable, false);
  pc.director.settled!(kept.id, "live", "m70");
  assert.equal(pc.session().find((c) => c.decided?.decisionId === kept.id)?.decided?.undoable, true);
  pc.close();
});

test("the game's queue settles each decision with the Director that made it, even after a new party took the game over", async () => {
  const board = { party: { id: "p", mode: "everyone", hostId: "h", leaderId: "l" }, members: [{ id: "h", name: "Hal" }, { id: "l", name: "Lu" }], lanes: [], tasks: [], cards: [], claims: [], status: [] };
  const recommender = { recommend: async () => ({ pick: "change" as const, why: "it fixes a report" }) };
  const mk = (tag: string) => new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: mkdtempSync(join(tmpdir(), `bp-conflicts-${tag}-`)), timeoutMs: 30, recommender });
  const old = mk("old");
  const fresh = mk("new");
  let current = old.director;
  // directorFor is the wrapper queueFor puts on the game's one queue.
  const queueDirector = directorFor(() => current);
  const b = (x: string) => Buffer.from(`extends Node\nconst S := ${x}\n`);
  const kase = { change: { id: "c1", laneId: "x", ownerId: "l", title: "C1" }, live: { id: "l1", laneId: "y", ownerId: "h", title: "L1" }, files: [{ path: "p.gd", base: b("1"), live: b("2"), change: b("3") }] };
  const d = (await queueDirector.resolve(kase)).decision!;
  assert.ok(old.resolver.isPending(d.id));
  // The room is disposed and recreated while the kept change is still in the queue.
  current = fresh.director;
  queueDirector.settled!(d.id, "live", "m2");
  assert.ok(!old.resolver.isPending(d.id), "the old Director settled it");
  assert.equal(old.decisions().at(-1)?.id, d.id, "recorded in the old party's history");
  assert.equal(fresh.decisions().length, 0);
  // Settling again goes nowhere (forgotten by the wrapper, ignored by the resolver).
  queueDirector.settled!(d.id, "failed", "late");
  assert.ok(!old.decisions().at(-1)?.failed);
  assert.equal(queueDirector.waiting(), 0);
  // A decision that keeps the live version is final at once: the wrapper does not hold on to it.
  const keepLive = new PartyConflicts({ board: () => board as never, say: () => undefined, changed: () => undefined, queue: () => undefined, dir: mkdtempSync(join(tmpdir(), "bp-conflicts-live-")), timeoutMs: 30 });
  current = keepLive.director;
  const kl = await queueDirector.resolve({ ...kase, change: { ...kase.change, id: "c2" }, live: { ...kase.live, id: "l2" } });
  assert.equal("winner" in kl && kl.winner, "live");
  assert.equal(queueDirector.waiting(), 0);
  keepLive.close();
  old.close();
  fresh.close();
});
