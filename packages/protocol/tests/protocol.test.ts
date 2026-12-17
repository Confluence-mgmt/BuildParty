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
    { type: "set-mode", mode: "leader", leaderId: "m2" },
    { type: "start-phase", phase: "ideate" },
    { type: "playtest", fun: 4, note: "more goo" },
  ];
  for (const m of msgs) {
    const r = parseClientMessage({ v: PROTOCOL_VERSION, ...m });
    assert.ok(r.success, `${m.type}: ${r.error?.message}`);
  }
  assert.equal(ClientMessage.options.length, 8);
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
