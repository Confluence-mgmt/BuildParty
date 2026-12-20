import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  BoardState,
  Callout,
  Card,
  Claim,
  ClientMessage,
  Lane,
  Member,
  Party,
  PROTOCOL_VERSION,
  SCHEMAS,
  ServerMessage,
  Session,
  StatusLine,
  Task,
  parseClientMessage,
  parseServerMessage,
} from "../src/index.ts";
import { renderProtocolDoc } from "../src/docs.ts";

const DOC = fileURLToPath(new URL("../../../docs/protocol.md", import.meta.url));

const party = { id: "p1", hostId: "m1", mode: "everyone", phase: "lobby", budgetUsd: 20 } as const;
const member = { id: "m1", name: "Mike", role: "host", buddy: { name: "Pip" }, lanes: [], connected: true } as const;

test("docs/protocol.md matches the schemas (run `npm run docs -w @buildparty/protocol` to fix)", () => {
  assert.equal(readFileSync(DOC, "utf8"), renderProtocolDoc());
});

test("doc lists every schema with its JSON Schema", () => {
  const doc = renderProtocolDoc();
  for (const name of Object.keys(SCHEMAS)) assert.match(doc, new RegExp(`^## ${name}$`, "m"));
  assert.match(doc, new RegExp(`Protocol version: \\*\\*${PROTOCOL_VERSION}\\*\\*`));
});

test("Party defaults planApproved to false and checks the mode", () => {
  assert.equal(Party.parse(party).planApproved, false);
  assert.equal(Party.safeParse({ ...party, mode: "chaos" }).success, false);
  assert.equal(Party.safeParse({ ...party, budgetUsd: -1 }).success, false);
  assert.equal(Party.safeParse({ ...party, id: "has space" }).success, false);
});

test("Member, Lane, Task, Claim, StatusLine, Callout round-trip", () => {
  assert.deepEqual(Member.parse(member), member);
  assert.deepEqual(Lane.parse({ id: "l1", name: "Combat", ownerId: "director" }).ownerId, "director");
  const task = { id: "t1", laneId: "l1", title: "Slime jump", acceptance: ["jumps 2m"], status: "todo", agent: "worker" };
  assert.deepEqual(Task.parse(task), task);
  assert.equal(Task.safeParse({ ...task, acceptance: [] }).success, false, "a task needs acceptance checks");
  assert.equal(Task.safeParse({ ...task, status: "blocked" }).success, false);
  assert.equal(
    Task.parse({ ...task, gate: { build: "pass", playtest: "pending", reviewer: "fail" } }).gate?.reviewer,
    "fail",
  );
  assert.equal(Claim.safeParse({ path: "scenes/slime.tscn", laneId: "l1", taskId: "t1" }).success, true);
  assert.equal(Claim.safeParse({ path: "../etc/passwd", laneId: "l1", taskId: "t1" }).success, false);
  assert.equal(Claim.safeParse({ path: "/abs", laneId: "l1", taskId: "t1" }).success, false);
  assert.equal(StatusLine.safeParse({ agent: "worker", text: "building", pct: 101 }).success, false);
  assert.equal(
    Callout.safeParse({ id: "c1", memberId: "m1", text: "too slow", pos: { x: 1, y: 2, z: 0 }, objectId: "Slime" }).success,
    true,
  );
});

test("Card votes only accept +1 and -1", () => {
  const card = { id: "c1", authorId: "m1", kind: "pitch", title: "Cozy raid", oneLine: "Farm by day, raid by night", refs: [], votes: { m1: 1 } };
  assert.equal(Card.safeParse(card).success, true);
  assert.equal(Card.safeParse({ ...card, votes: { m1: 2 } }).success, false);
  assert.equal(Card.safeParse({ ...card, kind: "rant" }).success, false);
});

test("BoardState caps a party at 6 members", () => {
  const base = { party, members: [member], cards: [], lanes: [], tasks: [], claims: [], status: [] };
  assert.equal(BoardState.safeParse(base).success, true);
  const seven = Array.from({ length: 7 }, (_, i) => ({ ...member, id: `m${i}` }));
  assert.equal(BoardState.safeParse({ ...base, members: seven }).success, false);
});

test("every client message type parses", () => {
  const msgs = [
    { type: "join", name: "Ana", inviteToken: "tok" },
    { type: "chat-to-buddy", text: "make the slime jump higher" },
    { type: "vote", cardId: "c1", value: -1 },
    { type: "vote", cardId: "c1", value: 0 },
    { type: "claim-lane", laneId: "l1" },
    { type: "claim-lane", laneId: "l1", release: true },
    { type: "approve-plan" },
    { type: "ready", ready: true },
    { type: "ready", ready: false },
    { type: "lock-plan" },
    { type: "set-mode", mode: "leader", leaderId: "m2" },
    { type: "start-phase", phase: "ideate" },
    { type: "playtest", fun: 4, note: "more goo" },
    { type: "realize-vote", answer: "b" },
    { type: "reject-plan", reason: "more caves" },
    { type: "skip-wait" },
    { type: "join-world" },
    { type: "playtest-start", minutes: 5 },
    { type: "playtest-end" },
    { type: "rollback", version: 1, confirm: true },
    { type: "conflict-pick", cardId: "conflict-1", pick: "either" },
    { type: "conflict-undo", decisionId: "decision-1" },
    { type: "vote-done" },
    { type: "vote-reveal" },
    { type: "publish-roblox", confirm: true },
  ];
  for (const m of msgs) {
    const r = parseClientMessage({ v: PROTOCOL_VERSION, ...m });
    assert.ok(r.success, `${m.type}: ${r.error?.message}`);
  }
  assert.equal(ClientMessage.options.length, 22);
  assert.equal(parseClientMessage({ v: PROTOCOL_VERSION, type: "publish-roblox" }).success, false, "publish needs the host's confirm");
});

test("client messages need the current version and a known type", () => {
  assert.equal(parseClientMessage({ type: "approve-plan" }).success, false);
  assert.equal(parseClientMessage({ v: 999, type: "approve-plan" }).success, false);
  assert.equal(parseClientMessage({ v: PROTOCOL_VERSION, type: "hack" }).success, false);
  assert.equal(parseClientMessage({ v: PROTOCOL_VERSION, type: "vote", cardId: "c1", value: 2 }).success, false);
  assert.equal(parseClientMessage({ v: PROTOCOL_VERSION, type: "playtest", fun: 6 }).success, false);
});

test("server messages: state (full xor patch), buddy-say, notice", () => {
  const full = { party, members: [member], cards: [], lanes: [], tasks: [], claims: [], status: [] };
  const ok = [
    { type: "state", seq: 0, full },
    { type: "state", seq: 1, patch: [{ op: "replace", path: "/party/phase", value: "ideate" }] },
    { type: "buddy-say", memberId: "m1", buddyName: "Pip", text: "Ana pitched a cozy raid game!" },
    { type: "notice", level: "error", code: "lane-taken", text: "Combat is Ana's lane" },
  ];
  for (const m of ok) {
    const r = parseServerMessage({ v: PROTOCOL_VERSION, ...m });
    assert.ok(r.success, `${m.type}: ${r.error?.message}`);
  }
  assert.equal(ServerMessage.safeParse({ v: PROTOCOL_VERSION, type: "state", seq: 2 }).success, false);
  assert.equal(
    ServerMessage.safeParse({ v: PROTOCOL_VERSION, type: "state", seq: 2, full, patch: [] }).success,
    false,
  );
  assert.equal(ServerMessage.safeParse({ v: PROTOCOL_VERSION, type: "notice", level: "fatal", text: "x" }).success, false);
});

// ------------------------------------------------------------ version 2 (T-15)

test("version 2: cards take typed links; version 1 cards with free-text refs still parse", () => {
  const base = { id: "c1", authorId: "m1", kind: "pitch", title: "Glow", oneLine: "Grow mushrooms", refs: [], votes: {} } as const;
  const typed = { ...base, links: [{ kind: "game", value: "a cozy farm game" }, { kind: "card", value: "c0" }, { kind: "member", value: "m2" }] };
  assert.deepEqual(Card.parse(typed).links, typed.links);
  assert.equal(Card.safeParse({ ...base, links: [{ kind: "file", value: "x" }] }).success, false, "unknown link kinds are refused");
  assert.equal(Card.safeParse({ ...base, links: [{ kind: "url", value: "" }] }).success, false, "empty values are refused");
  assert.equal(Card.safeParse({ ...base, links: Array.from({ length: 21 }, () => ({ kind: "vibe", value: "v" })) }).success, false);
  const v1 = { ...base, refs: ["card:c0", "to:m2", "Stardew-like"] };
  assert.deepEqual(Card.parse(v1).refs, v1.refs, "version 1 refs still load");
  assert.equal(Card.parse(v1).links, undefined);
});

test("version 2: client messages of version 1 and 2 parse, others do not", () => {
  for (const v of [1, 2]) {
    assert.equal(parseClientMessage({ v, type: "vote", cardId: "c1", value: 1 }).success, true, `v${v} vote`);
  }
  assert.equal(parseClientMessage({ v: 99, type: "vote", cardId: "c1", value: 1 }).success, false);
  assert.equal(parseClientMessage({ v: 2, type: "realize-vote", answer: "b" }).success, true);
  assert.equal(parseClientMessage({ v: 2, type: "realize-vote", answer: "ok", lock: true }).success, true);
  assert.equal(parseClientMessage({ v: 2, type: "realize-vote", answer: "" }).success, false);
  assert.equal(parseClientMessage({ v: 2, type: "reject-plan", reason: "more caves" }).success, true);
  assert.equal(parseClientMessage({ v: 2, type: "reject-plan", reason: " " }).success, false);
  assert.equal(parseClientMessage({ v: 2, type: "skip-wait" }).success, true);
  const join = parseClientMessage({ v: 2, type: "join", name: "Ana", memberToken: "tok" });
  assert.equal(join.success && join.data.type === "join" && join.data.memberToken, "tok");
});

test("version 2: welcome and session are server messages", () => {
  const welcome = { v: PROTOCOL_VERSION, type: "welcome", partyId: "p1", memberId: "m1", memberToken: "t", maxMembers: 6 };
  assert.equal(parseServerMessage(welcome).success, true);
  assert.equal(parseServerMessage({ ...welcome, v: 1 }).success, false, "server messages carry the current version");
  const session = {
    v: PROTOCOL_VERSION,
    type: "session",
    session: {
      stage: "questions",
      director: { stage: "done", canSkip: false },
      question: { step: "kit", text: "Which kit?", options: [{ id: "a", label: "Platformer" }], recommended: "a", deadline: 1, votes: { m1: "a" } },
      styleOptions: [{ id: "s1", label: "Soft pastel" }],
      answers: [{ step: "kit", label: "Platformer", how: "votes" }],
      plan: { revision: 1, approvals: ["m1"], rejections: [{ memberId: "m2", reason: "more caves" }], rule: "majority" },
      build: { status: "done", playUrl: "/play/glow/" },
    },
  };
  assert.equal(parseServerMessage(session).success, true);
  assert.equal(parseServerMessage({ ...session, session: { stage: "dancing" } }).success, false);
  assert.equal(parseServerMessage({ v: PROTOCOL_VERSION, type: "session", session: { stage: "idle" } }).success, true);
});

test("version 3 (T-16): playtest, rollback, sprint and versions; older client messages still parse", () => {
  assert.ok(PROTOCOL_VERSION >= 3, "version 3 or later (UI-3 made it 5)");
  for (const v of [1, 2, 3]) assert.equal(parseClientMessage({ v, type: "vote", cardId: "c1", value: 1 }).success, true, `v${v} vote`);
  assert.equal(parseClientMessage({ v: 3, type: "playtest-start" }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "playtest-start", minutes: 5 }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "playtest-start", minutes: 0 }).success, false);
  assert.equal(parseClientMessage({ v: 3, type: "playtest-start", minutes: 61 }).success, false);
  assert.equal(parseClientMessage({ v: 3, type: "playtest-end" }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "playtest", fun: 4, note: "jump higher" }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "playtest", fun: 6 }).success, false);
  assert.equal(parseClientMessage({ v: 3, type: "rollback", version: 2, confirm: true }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "rollback", version: 2 }).success, false, "rollback needs the confirm");
  assert.equal(parseClientMessage({ v: 3, type: "rollback", version: 2, confirm: false }).success, false);
  assert.equal(parseClientMessage({ v: 3, type: "rollback", version: 0, confirm: true }).success, false);
  const session = {
    v: PROTOCOL_VERSION,
    type: "session",
    session: {
      stage: "built",
      playtest: { stage: "feedback", version: 2, playUrl: "/play/glow--v2/", endsAt: 1, responses: [{ memberId: "m1", fun: 4, done: true }] },
      sprint: {
        version: 2,
        clusters: [{ theme: "jump", noteIds: ["n1"] }],
        tasks: [{ taskId: "r2-F-01", title: "Floatier jump", laneId: "L1", noteIds: ["n1"] }],
        notes: [{ id: "n1", memberId: "m1", fun: 4, text: "jump higher" }],
      },
      versions: [{ n: 1, tag: "bp-v1", buildId: "b1", playUrl: "/play/glow--v1/", at: 1, avgFun: 3.5, notes: 2, current: true }],
    },
  };
  assert.equal(parseServerMessage(session).success, true);
  assert.equal(parseServerMessage({ ...session, session: { ...session.session, playtest: { ...session.session.playtest, stage: "dancing" } } }).success, false);
});

test("T-22: join-world and the game message", () => {
  assert.equal(parseClientMessage({ v: 3, type: "join-world" }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "join-world", gameSlug: "mp-smoke" }).success, true);
  assert.equal(parseClientMessage({ v: 3, type: "join-world", gameSlug: "../etc" }).success, false);
  const game = { status: "running", url: "/play/p1", version: "main", gameSlug: "mp-smoke", token: "t", players: 1, restarts: 0 };
  assert.equal(parseServerMessage({ v: PROTOCOL_VERSION, type: "game", game }).success, true);
  assert.equal(parseServerMessage({ v: PROTOCOL_VERSION, type: "game", game: null }).success, true);
  assert.equal(parseServerMessage({ v: PROTOCOL_VERSION, type: "game", game: { ...game, status: "exploded" } }).success, false);
  assert.equal(parseServerMessage({ v: PROTOCOL_VERSION, type: "game", game: { ...game, error: "exited (code 1)", status: "crashed" } }).success, true);
});

test("T-21 call-outs: request body, statuses and the session list", async () => {
  const { CalloutRequest, Session } = await import("../src/index.ts");
  const shot = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const ok = CalloutRequest.safeParse({ text: "the slime is too fast", chips: ["too-fast"], objectId: "enemy_3", scene: "kit/scenes/Enemy.tscn", marker: { x: 0.5, y: 0.25 }, screenshot: shot });
  assert.equal(ok.success, true);
  assert.equal(CalloutRequest.safeParse({ chips: ["broken"] }).success, true, "a chip alone says what's wrong");
  assert.equal(CalloutRequest.safeParse({ text: "" }).success, false, "needs text or a chip");
  assert.equal(CalloutRequest.safeParse({ text: "x", chips: ["too-slow"] }).success, false, "unknown chip");
  assert.equal(CalloutRequest.safeParse({ text: "x", screenshot: "https://evil.example/a.png" }).success, false, "screenshots are data URLs");
  assert.equal(CalloutRequest.safeParse({ text: "x", screenshot: "data:image/svg+xml;base64,PHN2Zz4=" }).success, false, "no SVG");
  assert.equal(CalloutRequest.safeParse({ text: "x", scene: "../../etc/passwd" }).success, false);
  assert.equal(CalloutRequest.safeParse({ text: "x", marker: { x: 2, y: 0 } }).success, false);
  assert.equal(CalloutRequest.safeParse({ text: "x", memberId: "m1" }).success, false, "the server picks the member");
  const c = { id: "co1", memberId: "m1", text: "too fast", status: "open", laneId: "l1", taskId: "co-co1", chips: ["too-fast"], at: 1 };
  assert.equal(Callout.safeParse(c).success, true);
  assert.equal(Callout.safeParse({ ...c, status: "lost" }).success, false);
  assert.equal(Session.safeParse({ stage: "built", callouts: [c] }).success, true);
});

test("UI-3 hidden votes (version 5): vote sessions, vote-done and vote-reveal; older clients still parse", async () => {
  const { BoardState, Session, StatusLine, VoteSession } = await import("../src/index.ts");
  assert.equal(PROTOCOL_VERSION, 5);
  for (const v of [1, 2, 3, 4, 5]) assert.equal(parseClientMessage({ v, type: "vote", cardId: "c1", value: 1 }).success, true, `v${v} vote`);
  assert.equal(parseClientMessage({ v: 5, type: "vote-done" }).success, true);
  assert.equal(parseClientMessage({ v: 5, type: "vote-reveal" }).success, true);
  assert.equal(parseClientMessage({ v: 6, type: "vote-reveal" }).success, false);
  const vs = { id: "v1", kind: "pitches", options: ["c1", "c2"], perPerson: 1, startedAt: 1, endsAt: 2, done: ["m1"], status: "open" };
  assert.equal(VoteSession.safeParse(vs).success, true);
  assert.equal(VoteSession.safeParse({ ...vs, status: "revealed", endedBy: "all-done", result: { kind: "winner", cardIds: ["c1"] } }).success, true);
  assert.equal(VoteSession.safeParse({ ...vs, endedBy: "magic" }).success, false);
  assert.equal(VoteSession.safeParse({ ...vs, options: [] }).success, false);
  assert.equal(VoteSession.safeParse({ ...vs, perPerson: 0 }).success, false);
  const board = { party: { id: "p1", hostId: "m1", mode: "everyone", phase: "ideate", budgetUsd: 1, planApproved: false }, members: [], cards: [], lanes: [], tasks: [], claims: [], status: [] };
  assert.equal(BoardState.safeParse(board).success, true, "a Board without a vote (saved parties) still parses");
  assert.equal(BoardState.safeParse({ ...board, vote: vs }).success, true);
  assert.equal(StatusLine.safeParse({ agent: "director", text: "Merging 2 pitches", pct: 30, cardIds: ["c1", "c2"] }).success, true);
  const q = { step: "artStyle", text: "Pick a look", options: [{ id: "s1", label: "Ink" }], recommended: "s1", deadline: 1, votes: {}, hidden: true, voted: ["m1"] };
  assert.equal(Session.safeParse({ stage: "questions", question: q, answers: [{ step: "artStyle", label: "Ink", how: "votes", value: "s1", counts: { s1: 2 } }] }).success, true);
});

test("UI-5: playtest takes optional tags and more; old messages still parse; unknown tags fail", () => {
  assert.ok(parseClientMessage({ v: 3, type: "playtest", fun: 4 }).success);
  assert.ok(parseClientMessage({ v: 3, type: "playtest", fun: 2, tags: ["too-hard", "confusing"] }).success);
  assert.ok(parseClientMessage({ v: 3, type: "playtest", fun: 3, tags: ["more"], more: true }).success);
  assert.equal(parseClientMessage({ v: 3, type: "playtest", tags: ["boring"] }).success, false);
  assert.equal(parseClientMessage({ v: 3, type: "playtest", tags: ["more", "more", "more", "more", "more"] }).success, false);
});

test("UI-5: session versions carry optional by and what", () => {
  const base = { n: 1, tag: "bp-v1", buildId: "b", playUrl: "/play/x/", at: 1, notes: 0, current: true };
  assert.ok(Session.safeParse({ stage: "built", versions: [base] }).success);
  assert.ok(Session.safeParse({ stage: "built", versions: [{ ...base, by: "m1", what: "Jumps higher" }] }).success);
});

test("T-50 voice: chat-to-buddy says typed or spoken, older clients still parse", () => {
  assert.ok(PROTOCOL_VERSION >= 4, "version 4 or later (UI-3 made it 5)");
  assert.equal(parseClientMessage({ v: 4, type: "chat-to-buddy", text: "a cave game", via: "voice" }).success, true);
  assert.equal(parseClientMessage({ v: 4, type: "chat-to-buddy", text: "a cave game", via: "text" }).success, true);
  assert.equal(parseClientMessage({ v: 4, type: "chat-to-buddy", text: "a cave game" }).success, true, "via is optional");
  assert.equal(parseClientMessage({ v: 4, type: "chat-to-buddy", text: "x", via: "audio" }).success, false, "audio is never sent");
  assert.equal(parseClientMessage({ v: 3, type: "chat-to-buddy", text: "hi" }).success, true, "a version 3 client still talks");
  assert.equal(parseClientMessage({ v: 5, type: "chat-to-buddy", text: "hi", via: "voice" }).success, true, "a version 5 client still speaks");
  assert.equal(parseClientMessage({ v: 6, type: "chat-to-buddy", text: "hi" }).success, false);
});

test("UI-2: buddy-say may carry 2 to 4 quick-reply choices (additive, optional)", () => {
  const base = { v: PROTOCOL_VERSION, type: "buddy-say", memberId: "m1", buddyName: "Pip", text: "May I post this to the Board?" };
  assert.ok(parseServerMessage(base).success, "no choices is still fine");
  const ok = parseServerMessage({ ...base, choices: ["Yes, post it", "Change something", "Drop it"] });
  assert.ok(ok.success);
  assert.deepEqual(ok.data.type === "buddy-say" && ok.data.choices, ["Yes, post it", "Change something", "Drop it"]);
  assert.equal(parseServerMessage({ ...base, choices: ["Only one"] }).success, false, "at least 2");
  assert.equal(parseServerMessage({ ...base, choices: ["a", "b", "c", "d", "e"] }).success, false, "at most 4");
  assert.equal(parseServerMessage({ ...base, choices: ["ok", "x".repeat(61)] }).success, false, "a chip is short");
  assert.equal(parseServerMessage({ ...base, choices: ["ok", " "] }).success, false, "no empty chip");
});

test("UI-4: ready-check and live lane fields are optional and bounded", () => {
  const base = { id: "t1", laneId: "l1", title: "Jump", acceptance: ["jumps"], status: "doing", agent: "worker" };
  assert.ok(Task.safeParse(base).success, "old tasks still parse");
  const live = { ...base, progress: { pct: 40, line: "Writing the jump code" }, changes: ["Jumps go higher"], etaMin: 6 };
  assert.ok(Task.safeParse(live).success);
  assert.equal(Task.safeParse({ ...base, progress: { pct: 140, line: "x" } }).success, false);
  assert.equal(Task.safeParse({ ...base, changes: Array.from({ length: 9 }, () => "x") }).success, false);
  assert.equal(Task.safeParse({ ...base, changes: ["x".repeat(141)] }).success, false);
  assert.equal(parseClientMessage({ v: PROTOCOL_VERSION, type: "ready" }).success, false, "ready needs true or false");
});
