/**
 * T-15: three friends through the real party server with the real agents
 * (buddies, Director, realize together, dry build): pitches, merge, vote,
 * GameSoul, realize votes, style frames, lanes, plan approval, a dry harness
 * run on a kit, a play link. party-flow.test.ts runs it with scripted fake
 * models; tests/live/party.live.test.ts with real Claude (`make party-live`).
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "@buildparty/protocol";
import { partyAgents } from "../src/agents.ts";
import type { ModelMode } from "../src/config.ts";
import { createPartyServer } from "../src/server.ts";
import { Friend, postJson, testConfig, until } from "./helpers.ts";

export type F = Friend & { session?: Session };

export function watchSession(f: Friend): F {
  const g = f as F;
  f.room.onMessage("session", (m: { session: Session }) => (g.session = m.session));
  return g;
}

/** Chat with the buddy until it has posted this friend's pitch: the warm-up, the pitch, defaults, then yes to consent. */
export async function pitch(f: F, idea: string, k: number): Promise<void> {
  const me = f.welcome!.memberId;
  const script = ["I like cozy games", idea, "ok", "ok", "ok", "ok", "ok", "ok"];
  for (let i = 0; i < 20; i++) {
    if (f.board!.cards.some((c) => c.authorId === me && c.kind === "pitch")) return;
    const last = f.buddy.filter((b) => b.memberId === me).at(-1)?.text ?? "";
    const n = f.buddy.length;
    f.send({ type: "chat-to-buddy", text: /May I post|post it/i.test(last) ? "yes" : script.shift() ?? "ok" });
    await until(() => f.buddy.length > n || f.board!.cards.some((c) => c.authorId === me && c.kind === "pitch"), "a buddy reply", 10_000 * k);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no pitch from ${me}: ${f.buddy.map((b) => b.text).join(" | ")}`);
}

/** The buddy's latest line to this friend. */
const lastLine = (f: F) => f.buddy.filter((b) => b.memberId === f.welcome!.memberId).at(-1)?.text ?? "";

/** Answers the buddy's playtest questions in chat, one line at a time, waiting for each reply. */
async function answer(f: F, lines: string[], k: number): Promise<void> {
  for (const line of lines) {
    const n = f.buddy.length;
    f.send({ type: "chat-to-buddy", text: line });
    await until(() => f.buddy.length > n, `a buddy reply to "${line}"`, 10_000 * k);
  }
}

/**
 * T-16: the host starts a playtest (version 1 frozen with its own link),
 * ends the play time; Ana and Ben answer their buddies in chat (mixed scores,
 * two notes about the jump), Cy uses the feedback form. The Director's
 * next sprint (3 to 6 tasks linked to notes) is approved by a majority and
 * queued: a second build runs. A friend cannot roll back; the host can.
 */
/** T-32a: a play link without the member's ticket segment. */
const plainPlay = (url: string | undefined) => (url ?? "").replace(/\/_t\/[^/]+\//, "/");

async function playtestRound(friends: [F, F, F], base: string, gamesDir: string, slug: string, k: number): Promise<void> {
  const [ana, ben, cy] = friends;
  ben.send({ type: "playtest-start", minutes: 1 });
  await until(() => ben.notices.some((n) => /host/.test(n.text)), "a friend cannot start a playtest");
  ana.send({ type: "playtest-start", minutes: 1 });
  const pt = await until(() => (ana.session?.playtest?.stage === "playing" ? ana.session.playtest : undefined), "the playtest starts", 15_000 * k);
  assert.equal(pt.version, 1);
  // T-32a: each member's link carries their own /play ticket (guests open private games' builds with it).
  assert.match(pt.playUrl, new RegExp(`^/play/${slug}--v1/_t/bpt1\\.[^/]+/$`));
  const frozen = await fetch(base + pt.playUrl);
  assert.equal(frozen.status, 200, "the frozen version is served");
  await until(() => friends.every((f) => f.buddy.some((b) => /Playtest time!/.test(b.text) && b.text.includes(`/play/${slug}--v1/`))), "everyone gets the playtest link");
  assert.equal(ana.session!.versions?.[0]?.tag, "bp-v1");

  ana.send({ type: "playtest-end" });
  await until(() => friends.every((f) => /Fun 1 to 5/.test(lastLine(f))), "every buddy asks for a fun score", 10_000 * k);
  await answer(ana, ["4"], k);
  assert.match(lastLine(ana), /One thing to change/);
  await answer(ana, ["the jump feels too short, make it floatier", "yes"], k);
  await answer(ben, ["meh, a two", "jump is too short on the ledges", "sure"], k);
  cy.send({ type: "playtest", fun: 5, note: "more glowing mushrooms in the caves" });

  const sprint = await until(() => ana.session?.sprint, "the Director's next sprint", 20_000 * k);
  assert.ok(sprint.tasks.length >= 3 && sprint.tasks.length <= 6, `3 to 6 tasks, got ${sprint.tasks.length}`);
  const ids = new Set(sprint.notes.map((n) => n.id));
  assert.equal(ids.size, 3, "three notes stored for version 1");
  for (const t of sprint.tasks) assert.ok(t.noteIds.length && t.noteIds.every((n) => ids.has(n)), `task ${t.taskId} links notes`);
  const jump = sprint.clusters.find((c) => c.noteIds.length === 2);
  assert.ok(jump, `the two jump notes cluster together: ${JSON.stringify(sprint.clusters)}`);
  assert.deepEqual(new Set(jump.noteIds), new Set(sprint.notes.filter((n) => /jump/.test(n.text)).map((n) => n.id)));
  assert.equal(sprint.notes.find((n) => n.memberId === ben.welcome!.memberId)?.fun, 2);
  const v1 = await until(() => ana.session?.versions?.find((v) => v.n === 1 && v.notes === 3), "version 1 has three notes");
  assert.equal(v1.avgFun, 3.7, "average fun of 4, 2 and 5");

  // The same approval flow as the first plan: tasks on the Board, then a majority approves.
  await until(() => ana.session?.stage === "approval", "the next sprint waits for approval", 15_000 * k);
  for (const t of sprint.tasks) assert.equal(ana.board!.tasks.find((x) => x.id === t.taskId)?.status, "todo", `${t.taskId} on the Board`);
  ana.send({ type: "approve-plan" });
  cy.send({ type: "approve-plan" });
  await until(() => sprint.tasks.every((t) => ana.board!.tasks.find((x) => x.id === t.taskId)?.status !== "todo"), "the sprint's tasks are queued and run", 120_000 * k);
  const rebuilt = await until(() => (ana.session?.stage === "built" ? ana.session.build : undefined), "the sprint is built", 120_000 * k);
  assert.equal(plainPlay(rebuilt.playUrl), `/play/${slug}/`);

  // Rollback: host only, and the session's history says which version the files are.
  ben.send({ type: "rollback", version: 1, confirm: true });
  await until(() => ben.notices.some((n) => /Only the host can roll/.test(n.text)), "a friend cannot roll back");
  ana.send({ type: "rollback", version: 1, confirm: true });
  await until(() => ana.session?.build?.detail === "rolled back to version 1" && ana.session.versions?.find((v) => v.n === 1)?.current, "rolled back to version 1");
  assert.equal(ana.session!.build!.playUrl, pt.playUrl);
  assert.ok(existsSync(join(gamesDir, slug, ".git")), "the game is a git repo");
}

export interface PartyRun {
  models: ModelMode;
  budgetUsd: number;
  /** Multiplies every wait (real models are slower than fakes). */
  slow?: number;
  log?: (line: string) => void;
}

/** The whole three-friend flow; throws on the first broken step. */
export async function runThreeFriends(o: PartyRun): Promise<void> {
  const k = o.slow ?? 1;
  const root = mkdtempSync(join(tmpdir(), "bp-party-"));
  const config = await testConfig({
    gamesDir: join(root, "games"),
    playDir: join(root, "play"),
    models: o.models,
    waits: { pitchMs: 60_000, voteMs: 60_000, reviewMs: 60_000, questionMs: 60_000 },
  });
  const base = `http://127.0.0.1:${config.port}`;
  const ws = `ws://127.0.0.1:${config.port}`;
  const app = createPartyServer(config, {
    agents: (store) => partyAgents({ config, store, publicUrl: base, log: o.log ?? (() => undefined) }),
    chatRate: { perSecond: 100, burst: 100 },
    rate: { perSecond: 100, burst: 100 },
  });
  await app.listen();
  const friends: F[] = [];
  try {
    const created = await postJson(base, "/parties", { hostName: "Ana", budgetUsd: o.budgetUsd, mode: "everyone" });
    const { partyId, hostToken, inviteToken } = created.json;
    const ana = watchSession(await Friend.join(ws, partyId, { name: "Ana", hostToken }));
    const ben = watchSession(await Friend.join(ws, partyId, { name: "Ben", inviteToken }));
    const cy = watchSession(await Friend.join(ws, partyId, { name: "Cy", inviteToken }));
    friends.push(ana, ben, cy);
    for (const f of friends) await f.ready();
    await until(() => friends.every((f) => f.session), "a session message on join");

    // --- ideate: everyone pitches through their buddy
    ana.send({ type: "start-phase", phase: "ideate" });
    await until(() => friends.every((f) => f.board?.party.phase === "ideate"), "ideate");
    await pitch(ana, "A cozy co-op game where we grow glowing mushrooms in a cave", k);
    await pitch(ben, "A top-down arena where we hold off a swarm of tiny robots", k);
    await pitch(cy, "A puzzle game where we push crates onto plates to open doors", k);

    // --- the Director merges; everyone votes for the first merged card
    const merged = await until(() => ana.board!.cards.filter((c) => c.kind === "merged" && c.authorId === "director"), "merged cards", 20_000 * k).then(async () => {
      await until(() => ana.session?.director?.stage === "vote", "the Director's vote", 20_000 * k);
      return ana.board!.cards.filter((c) => c.kind === "merged");
    });
    assert.ok(merged.length >= (o.models === "fake" ? 2 : 1) && merged.length <= 3, `2 or 3 merged cards, got ${merged.length}`);
    for (const f of friends) f.send({ type: "vote", cardId: merged[0].id, value: 1 });

    // --- GameSoul written, party in realize, game named on the Board
    await until(() => ana.board!.party.phase === "realize" && ana.board!.party.gameSlug, "realize with a game slug", 30_000 * k);
    const slug = ana.board!.party.gameSlug!;
    assert.ok(existsSync(join(config.gamesDir, slug, ".buildparty", "GameSoul.md")), "GameSoul.md written");

    // --- realize: every question by vote ("ok" = recommended; Ben picks b once)
    let styleSeen = false;
    for (let i = 0; i < 12; i++) {
      const q = await until(() => (ana.session?.stage !== "questions" ? "done" : ana.session?.question), "a realize question or the plan", 30_000 * k);
      if (q === "done") break;
      if (q.step === "artStyle") {
        styleSeen = true;
        assert.equal(ana.session!.styleOptions?.length, 3, "three style options");
        await until(() => ana.board!.cards.filter((c) => c.id.startsWith("style-") && c.imageUrl).length === 3, "three style frame cards");
        const frame = ana.board!.cards.find((c) => c.id.startsWith("style-"))!;
        const img = await fetch(frame.imageUrl!);
        assert.equal(img.status, 200, `style frame served: ${frame.imageUrl}`);
        assert.equal(img.headers.get("content-type"), "image/png");
      }
      for (const f of friends) f.send({ type: "realize-vote", answer: f === ben && q.step === "audioMood" ? "b" : "ok" });
      await until(() => ana.session?.question?.step !== q.step, `question ${q.step} settled`, 15_000 * k);
    }
    assert.ok(styleSeen, "the style question was asked");
    await until(() => ana.session?.stage === "approval", "the plan waits for approval", 30_000 * k);
    assert.ok((ana.session!.answers?.length ?? 0) >= 5, "realize answers recorded");
    assert.ok(ana.board!.lanes.length >= 3 && ana.board!.tasks.length >= 1, "lanes and tasks on the Board");

    // --- lanes: Cy claims a lane the Director still holds (or releases and reclaims one of theirs)
    const free = ana.board!.lanes.find((l) => l.ownerId === "director");
    // The fake Producer leaves lanes with the Director, so with fakes the claim must happen.
    if (o.models === "fake") assert.ok(free, "a lane is free to claim");
    if (free) {
      cy.send({ type: "claim-lane", laneId: free.id });
      await until(() => ana.board!.lanes.find((l) => l.id === free.id)?.ownerId === cy.welcome!.memberId, "Cy owns a lane");
    }
    // A taken lane is a friendly conflict, not a crash.
    const taken = ana.board!.lanes.find((l) => l.ownerId && l.ownerId !== "director" && l.ownerId !== ben.welcome!.memberId);
    if (o.models === "fake") assert.ok(taken, "a lane someone else owns");
    if (taken) {
      ben.send({ type: "claim-lane", laneId: taken.id });
      await until(() => ben.buddy.some((b) => /already owns/.test(b.text)), "Ben hears the lane is taken");
    }

    // --- UI-4 ready-check (everyone mode): the host locks it in once everyone is in
    ana.send({ type: "lock-plan" });
    assert.match((await ana.lastNotice("not-ready")).text, /Waiting for Ben and Cy/);
    ben.send({ type: "lock-plan" });
    await ben.lastNotice("not-allowed");
    for (const f of [ben, cy]) f.send({ type: "ready", ready: true });
    await until(() => ana.board!.party.ready?.length === 2, "Ben and Cy are in");
    assert.equal(ana.board!.party.planApproved, false, "everyone in is not a lock by itself");
    ana.send({ type: "lock-plan" });
    await until(() => ana.board!.party.planApproved, "plan locked in", 15_000 * k);
    assert.deepEqual(new Set(ana.board!.party.ready), new Set(friends.map((f) => f.welcome!.memberId)));

    // --- dry build: the harness runs each task; everyone gets the play link
    const build = await until(() => (["built", "failed"].includes(ana.session?.stage ?? "") ? ana.session!.build : undefined), "the build", 180_000 * k);
    assert.equal(build.status, "done", JSON.stringify(build));
    assert.equal(plainPlay(build.playUrl), `/play/${slug}/`);
    // T-32a: everyone has the link, each with their own ticket.
    await until(() => friends.every((f) => plainPlay(f.session?.build?.playUrl ?? "") === `/play/${slug}/`), "everyone has the play link");
    assert.equal(new Set(friends.map((f) => f.session!.build!.playUrl)).size, friends.length, "one ticket per member");
    assert.ok(ana.board!.tasks.filter((t) => t.status === "done").length >= 1, "tasks done on the Board");
    assert.equal(ana.board!.party.phase, "play");
    const page = await fetch(base + build.playUrl);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Dry build/);
    assert.ok(friends.every((f) => f.buddy.some((b) => /play link/.test(b.text))), "every buddy announces the play link");

    const unknown = await fetch(`${base}/play/no-such-game/`);
    assert.equal(unknown.status, 404, "an unknown play link is a 404");

    // --- T-16 playtest: freeze version 1, play, buddies ask, notes become the next sprint
    await playtestRound(friends as [F, F, F], base, config.gamesDir, slug, k);

    // --- a second game in the same party starts a fresh round (no old plan or play link)
    ana.send({ type: "start-phase", phase: "ideate" });
    // (The Director may pick straight away from the cards already on the Board: then round 2 is in realize.)
    await until(() => ana.board!.party.phase !== "play" && !!ana.session && !ana.session.build && !ana.session.plan && ana.session.stage !== "built", "round 2 starts clean", 15_000 * k);

    // Buddy memory is in SQLite.
    const saved = app.store.loadBuddy(partyId, ben.welcome!.memberId) as { data: { posted: string[] } };
    assert.ok(saved.data.posted.length >= 1, "Ben's buddy memory saved");
    assert.equal(friends.reduce((n, f) => n + f.invalid.length, 0), 0, "every server message is protocol-valid");
    assert.ok(readFileSync(join(config.gamesDir, slug, ".buildparty", "plan.json"), "utf8").includes('"lanes"'));
  } finally {
    for (const f of friends) await f.room.leave().catch(() => undefined);
    await app.close();
  }
}
