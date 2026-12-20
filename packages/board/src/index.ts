/**
 * BuildParty Board logic (T-09): pure functions over BoardState.
 *
 * No I/O, no clocks, no randomness: the same state and input always give the
 * same result, so the party server (T-10), the Director (T-13) and tests can
 * all replay a session. Every action validates its input with protocol
 * schemas and returns `{ ok: true, state, events }` or `{ ok: false, error }`.
 * The input state is never mutated.
 */
import { z } from "zod";
import {
  BoardState,
  Buddy,
  Card,
  CardKind,
  CardLink,
  ClientMessage,
  DIRECTOR,
  Gate,
  Id,
  Lane,
  Member,
  PartyMode,
  Phase,
  RepoPath,
  ShortText,
  StatusLine,
  Task,
  TaskStatus,
  VoteKind,
  VoteSession,
  type Session,
} from "@buildparty/protocol";

export type { BoardState } from "@buildparty/protocol";

// -------------------------------------------------------------- result types

export type ErrorCode =
  | "invalid-input"
  | "invalid-state"
  | "unknown-member"
  | "unknown-card"
  | "unknown-lane"
  | "unknown-task"
  | "duplicate-id"
  | "party-full"
  | "not-allowed"
  | "host-cannot-leave"
  | "lane-taken"
  | "not-owner"
  | "no-candidates"
  | "bad-transition"
  | "plan-not-approved"
  | "empty-plan"
  | "gates-not-passed"
  | "task-lane-mismatch"
  | "path-conflict"
  | "no-vote"
  | "not-ready"
  | "unsupported-message";

export interface BoardError {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export type TallyOutcome =
  | { kind: "winner"; cardId: string; score: number; reason: "most-votes" | "leader" | "host" | "board-order" }
  | { kind: "runoff"; cardIds: string[]; score: number }
  | { kind: "leader-decides"; cardIds: string[]; leaderId: string; score: number }
  | { kind: "no-votes"; cardIds: string[] };

export type BoardEvent =
  | { type: "member-joined"; memberId: string }
  | { type: "member-left"; memberId: string; lanesToDirector: string[] }
  | { type: "member-connection"; memberId: string; connected: boolean }
  | { type: "card-added"; cardId: string }
  | { type: "vote-changed"; cardId: string; memberId: string; value: 1 | -1 | 0; previous: 1 | -1 | 0 }
  | { type: "cards-merged"; cardId: string; parentIds: string[] }
  | { type: "tally"; outcome: TallyOutcome; round: number }
  | { type: "mode-set"; mode: z.infer<typeof PartyMode>; leaderId?: string }
  | { type: "phase-started"; phase: z.infer<typeof Phase>; previous: z.infer<typeof Phase> }
  | { type: "lane-claimed"; laneId: string; memberId: string; previous?: string }
  | { type: "lane-released"; laneId: string; memberId: string }
  | { type: "plan-proposed"; laneIds: string[]; taskIds: string[] }
  | { type: "task-added"; taskId: string; laneId: string; laneAdded: boolean }
  | { type: "plan-approved"; by: string }
  | { type: "ready-changed"; memberId: string; ready: boolean }
  | { type: "task-status"; taskId: string; status: z.infer<typeof TaskStatus>; previous: z.infer<typeof TaskStatus> }
  | { type: "path-claimed"; path: string; laneId: string; taskId: string }
  | { type: "claims-released"; taskId: string; paths: string[] }
  | { type: "status"; agent: string }
  | { type: "vote-started"; sessionId: string; kind: z.infer<typeof VoteKind>; cardIds: string[] }
  | { type: "vote-done"; sessionId: string; memberId: string }
  | { type: "vote-revealed"; sessionId: string; endedBy: z.infer<typeof VoteSession>["endedBy"] & string }
  | { type: "game-set"; slug: string };

export type ActionResult =
  | { ok: true; state: BoardState; events: BoardEvent[] }
  | { ok: false; error: BoardError };

export const MAX_MEMBERS = 6;

// ------------------------------------------------------------------- helpers

function fail(code: ErrorCode, message: string, details?: Record<string, unknown>): ActionResult {
  return details ? { ok: false, error: { code, message, details } } : { ok: false, error: { code, message } };
}

function done(state: BoardState, events: BoardEvent[] = []): ActionResult {
  return { ok: true, state, events };
}

/** Parses input with a schema; on failure returns an invalid-input error. */
function parse<S extends z.ZodType>(schema: S, input: unknown): { data: z.infer<S> } | { err: ActionResult } {
  const r = schema.safeParse(input);
  if (r.success) return { data: r.data };
  return { err: fail("invalid-input", z.prettifyError(r.error)) };
}

function copy(state: BoardState): BoardState {
  return structuredClone(state);
}

/** Next free id like `c3` for a prefix, given the ids already in use. */
export function nextId(prefix: string, used: Iterable<string>): string {
  const taken = new Set(used);
  let n = taken.size + 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

function member(state: BoardState, id: string): Member | undefined {
  return state.members.find((m) => m.id === id);
}

/** Host always decides; in leader mode the leader does too. */
function canSteer(state: BoardState, actorId: string): boolean {
  return actorId === state.party.hostId || (state.party.mode === "leader" && actorId === state.party.leaderId);
}

// --------------------------------------------------------------- lifecycle

const CreateInput = z.object({
  partyId: Id,
  host: z.object({ id: Id, name: ShortText, buddy: Buddy.optional() }),
  budgetUsd: z.number().nonnegative().max(10_000),
  mode: PartyMode.default("everyone"),
});

/** A new party in the lobby with its host as the only member. */
export function createBoard(input: z.input<typeof CreateInput>): ActionResult {
  const p = parse(CreateInput, input);
  if ("err" in p) return p.err;
  const { partyId, host, budgetUsd, mode } = p.data;
  if (host.id === DIRECTOR) return fail("duplicate-id", `"${DIRECTOR}" is reserved for the Director`);
  const state: BoardState = {
    party: { id: partyId, hostId: host.id, mode, phase: "lobby", budgetUsd, planApproved: false },
    members: [
      {
        id: host.id,
        name: host.name,
        role: "host",
        buddy: host.buddy ?? { name: `${host.name}'s buddy` },
        lanes: [],
        connected: true,
      },
    ],
    cards: [],
    lanes: [],
    tasks: [],
    claims: [],
    status: [],
  };
  if (mode === "leader") state.party.leaderId = host.id;
  return done(BoardState.parse(state), [{ type: "member-joined", memberId: host.id }]);
}

const JoinInput = z.object({ id: Id, name: ShortText, buddy: Buddy.optional() });

export function join(state: BoardState, input: z.input<typeof JoinInput>): ActionResult {
  const p = parse(JoinInput, input);
  if ("err" in p) return p.err;
  const { id, name, buddy } = p.data;
  if (id === DIRECTOR || member(state, id)) return fail("duplicate-id", `member id ${id} is taken`);
  if (state.members.length >= MAX_MEMBERS) return fail("party-full", `a party holds at most ${MAX_MEMBERS} people`);
  const next = copy(state);
  next.members.push({ id, name, role: "friend", buddy: buddy ?? { name: `${name}'s buddy` }, lanes: [], connected: true });
  return done(next, [{ type: "member-joined", memberId: id }]);
}

const MemberInput = z.object({ memberId: Id });

/**
 * A friend leaves the party: their lanes go to the Director (the Director then
 * asks the host to reassign them), their votes are withdrawn, their cards stay.
 * If they were the leader, the host becomes leader. The host cannot leave.
 */
export function leave(state: BoardState, input: z.input<typeof MemberInput>): ActionResult {
  const p = parse(MemberInput, input);
  if ("err" in p) return p.err;
  const { memberId } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  if (memberId === state.party.hostId) return fail("host-cannot-leave", "the host cannot leave; end the party instead");
  const next = copy(state);
  next.members = next.members.filter((m) => m.id !== memberId);
  const lanesToDirector: string[] = [];
  for (const lane of next.lanes) {
    if (lane.ownerId === memberId) {
      lane.ownerId = DIRECTOR;
      lanesToDirector.push(lane.id);
    }
  }
  for (const card of next.cards) delete card.votes[memberId];
  if (next.party.ready) next.party.ready = next.party.ready.filter((id) => id !== memberId);
  if (next.party.leaderId === memberId) next.party.leaderId = next.party.hostId;
  // UI-3: the vote closes on the rest when the last one who had not voted leaves.
  if (next.vote) next.vote.done = next.vote.done.filter((id) => id !== memberId);
  return done(next, [{ type: "member-left", memberId, lanesToDirector }, ...recheck(next)]);
}

const ConnectionInput = z.object({ memberId: Id, connected: z.boolean() });

/** A dropped connection keeps lanes and votes; only `leave` gives them up. */
export function setConnected(state: BoardState, input: z.input<typeof ConnectionInput>): ActionResult {
  const p = parse(ConnectionInput, input);
  if ("err" in p) return p.err;
  const { memberId, connected } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  const next = copy(state);
  member(next, memberId)!.connected = connected;
  // UI-3: like the Director's "everyone connected voted", a drop can close the vote on the rest.
  return done(next, [{ type: "member-connection", memberId, connected }, ...(connected ? [] : recheck(next))]);
}

// ------------------------------------------------------------------- cards

const AddCardInput = z.object({
  id: Id.optional(),
  authorId: Id,
  kind: CardKind.exclude(["merged"]),
  title: Card.shape.title,
  oneLine: Card.shape.oneLine,
  refs: Card.shape.refs.default([]),
  links: z.array(CardLink).max(20).optional(),
  imageUrl: Card.shape.imageUrl,
});

export function addCard(state: BoardState, input: z.input<typeof AddCardInput>): ActionResult {
  const p = parse(AddCardInput, input);
  if ("err" in p) return p.err;
  const { id, authorId, ...rest } = p.data;
  if (authorId !== DIRECTOR && !member(state, authorId)) return fail("unknown-member", `no member ${authorId}`);
  const used = state.cards.map((c) => c.id);
  if (id && used.includes(id)) return fail("duplicate-id", `card id ${id} is taken`);
  const cardId = id ?? nextId("c", used);
  const card: Card = { id: cardId, authorId, ...rest, votes: {} };
  if (card.imageUrl === undefined) delete card.imageUrl;
  if (card.links === undefined) delete card.links;
  const next = copy(state);
  next.cards.push(card);
  return done(next, [{ type: "card-added", cardId }]);
}

const VoteInput = z.object({ memberId: Id, cardId: Id, value: z.union([z.literal(1), z.literal(-1), z.literal(0)]) });

/** One vote per member per card. Voting again changes it; 0 takes it back. */
export function vote(state: BoardState, input: z.input<typeof VoteInput>): ActionResult {
  const p = parse(VoteInput, input);
  if ("err" in p) return p.err;
  const { memberId, cardId, value } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  const card = state.cards.find((c) => c.id === cardId);
  if (!card) return fail("unknown-card", `no card ${cardId}`);
  if (card.kind === "objection") return fail("not-allowed", "objections are discussed, not voted on");
  const previous = card.votes[memberId] ?? 0;
  if (previous === value) return done(state);
  const session = openVote(state);
  const inSession = !!session && session.options.includes(cardId);
  if (inSession) {
    // UI-3: picks are capped, and final once you tap I'm done.
    if ((session.locked ?? []).includes(memberId)) return fail("not-allowed", "you are done voting; the votes show at the reveal");
    if (value === 1 && previous !== 1 && picksUsed(state, session, memberId) >= session.perPerson) {
      return fail("not-allowed", `you have used all ${session.perPerson} of your picks; take one back first`);
    }
  }
  const next = copy(state);
  const c = next.cards.find((x) => x.id === cardId)!;
  if (value === 0) delete c.votes[memberId];
  else c.votes[memberId] = value;
  const events: BoardEvent[] = [{ type: "vote-changed", cardId, memberId, value, previous }];
  if (inSession) events.push(...recheck(next));
  return done(next, events);
}

const MergeInput = z.object({
  id: Id.optional(),
  authorId: Id.default(DIRECTOR),
  cardIds: z.array(Id).min(2),
  title: Card.shape.title,
  oneLine: Card.shape.oneLine,
  refs: Card.shape.refs.optional(),
  links: z.array(CardLink).max(20).optional(),
});

/**
 * The Director (or a member) merges two or more cards into one "merged" pitch.
 * Parents stay on the Board for history but drop out of the vote tally.
 */
export function mergeCards(state: BoardState, input: z.input<typeof MergeInput>): ActionResult {
  const p = parse(MergeInput, input);
  if ("err" in p) return p.err;
  const { id, authorId, cardIds, title, oneLine, refs, links } = p.data;
  if (authorId !== DIRECTOR && !member(state, authorId)) return fail("unknown-member", `no member ${authorId}`);
  if (new Set(cardIds).size !== cardIds.length) return fail("invalid-input", "cardIds has duplicates");
  const parents: Card[] = [];
  for (const cid of cardIds) {
    const c = state.cards.find((x) => x.id === cid);
    if (!c) return fail("unknown-card", `no card ${cid}`);
    if (c.kind === "objection") return fail("not-allowed", "objections cannot be merged into a pitch");
    parents.push(c);
  }
  const used = state.cards.map((c) => c.id);
  if (id && used.includes(id)) return fail("duplicate-id", `card id ${id} is taken`);
  const cardId = id ?? nextId("c", used);
  const mergedRefs = refs ?? [...new Set(parents.flatMap((c) => c.refs))].slice(0, 20);
  // Typed links: given, or the parents' links without duplicates (same kind and value).
  const seen = new Set<string>();
  const mergedLinks = (links ?? parents.flatMap((c) => c.links ?? [])).filter((l) => {
    const k = `${l.kind}\u0000${l.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 20);
  const next = copy(state);
  const merged: Card = { id: cardId, authorId, kind: "merged", title, oneLine, refs: mergedRefs, votes: {}, parentIds: cardIds };
  if (mergedLinks.length) merged.links = mergedLinks;
  next.cards.push(merged);
  return done(next, [{ type: "cards-merged", cardId, parentIds: cardIds }]);
}

/**
 * A card's typed links (protocol 2). Version 1 cards only have free-text
 * refs: `card:<id>`, `to:<memberId>` and `vibe:<id>` tags become card,
 * member and vibe links, http(s) addresses url links, anything else a game.
 */
export function cardLinks(card: Card): CardLink[] {
  if (card.links) return card.links;
  return card.refs.map((r): CardLink => {
    const m = /^(card|to|vibe):(.+)$/.exec(r);
    if (m) return { kind: m[1] === "to" ? "member" : (m[1] as "card" | "vibe"), value: m[2] };
    return /^https?:\/\//i.test(r) ? { kind: "url", value: r } : { kind: "game", value: r };
  });
}

/** The values of a card's links of one kind. */
export function linkValues(card: Card, kind: CardLink["kind"]): string[] {
  return cardLinks(card).filter((l) => l.kind === kind).map((l) => l.value);
}

export function score(card: Card): number {
  return Object.values(card.votes).reduce<number>((a, b) => a + b, 0);
}

/** Cards that can win a vote: pitches and merged pitches not merged into another card. */
export function candidates(state: BoardState): Card[] {
  const superseded = new Set(state.cards.flatMap((c) => (c.kind === "merged" ? c.parentIds ?? [] : [])));
  return state.cards.filter((c) => (c.kind === "pitch" || c.kind === "merged") && !superseded.has(c.id));
}

const TallyInput = z.object({
  cardIds: z.array(Id).min(1).optional().describe("Limit to these cards, e.g. a runoff"),
  round: z.number().int().min(1).default(1),
});

/**
 * Counts votes (sum of +1 and -1) over the candidate cards.
 *
 * Ties:
 * - leader mode: the leader's +1 among the tied cards wins. If the leader
 *   backed none or several of them, the outcome is `leader-decides`.
 * - everyone and inspire modes: round 1 tie is a `runoff`; the tied cards'
 *   votes are cleared so the group votes again, then call tally with
 *   `{cardIds, round: 2}`. A tie in round 2 or later goes to the host's +1,
 *   else to the card posted first (so a vote always ends). [guess: the spec
 *   only says "otherwise a runoff"]
 * - nobody voted at all: `no-votes`.
 */
export function tally(state: BoardState, input: z.input<typeof TallyInput> = {}): ActionResult {
  const p = parse(TallyInput, input);
  if ("err" in p) return p.err;
  const { cardIds, round } = p.data;
  let pool = candidates(state);
  if (cardIds) {
    // UI-8: a vote over pinned library assets ("Start from this") names them; they are never default candidates.
    pool = [...pool, ...state.cards.filter((c) => c.kind === "asset" && cardIds.includes(c.id))];
    for (const cid of cardIds) {
      if (!pool.some((c) => c.id === cid)) return fail("unknown-card", `card ${cid} is not a vote candidate`);
    }
    pool = pool.filter((c) => cardIds.includes(c.id));
  }
  if (pool.length === 0) return fail("no-candidates", "no pitch or merged card to vote on");
  const emit = (outcome: TallyOutcome, s: BoardState = state) => done(withResult(s, pool, outcome), [{ type: "tally", outcome, round }]);

  if (pool.every((c) => Object.keys(c.votes).length === 0)) {
    return emit({ kind: "no-votes", cardIds: pool.map((c) => c.id) });
  }
  const best = Math.max(...pool.map(score));
  const tied = pool.filter((c) => score(c) === best);
  if (tied.length === 1) return emit({ kind: "winner", cardId: tied[0].id, score: best, reason: "most-votes" });

  const tiedIds = tied.map((c) => c.id);
  const backedBy = (who: string | undefined) => (who ? tied.filter((c) => c.votes[who] === 1) : []);

  if (state.party.mode === "leader") {
    const leaderId = state.party.leaderId ?? state.party.hostId;
    const pick = backedBy(leaderId);
    if (pick.length === 1) return emit({ kind: "winner", cardId: pick[0].id, score: best, reason: "leader" });
    return emit({ kind: "leader-decides", cardIds: tiedIds, leaderId, score: best });
  }
  if (round >= 2) {
    const pick = backedBy(state.party.hostId);
    if (pick.length === 1) return emit({ kind: "winner", cardId: pick[0].id, score: best, reason: "host" });
    return emit({ kind: "winner", cardId: tied[0].id, score: best, reason: "board-order" });
  }
  const next = copy(state);
  for (const c of next.cards) if (tiedIds.includes(c.id)) c.votes = {};
  return emit({ kind: "runoff", cardIds: tiedIds, score: best }, next);
}

/**
 * UI-3: a revealed vote session over exactly the tallied cards keeps the
 * outcome, so every client can crown the winner (or show the runoff). The
 * tally itself (and its tie rules) is unchanged.
 */
function withResult(s: BoardState, pool: Card[], outcome: TallyOutcome): BoardState {
  const vs = s.vote;
  if (!vs || vs.status !== "revealed") return s;
  const ids = pool.map((c) => c.id);
  if (ids.length !== vs.options.length || !ids.every((id) => vs.options.includes(id))) return s;
  const next = structuredClone(s);
  next.vote!.result = { kind: outcome.kind, cardIds: outcome.kind === "winner" ? [outcome.cardId] : outcome.cardIds };
  return next;
}

// ------------------------------------------------------------ vote sessions

/** The open vote session, if any. */
export function openVote(state: BoardState): VoteSession | undefined {
  return state.vote?.status === "open" ? state.vote : undefined;
}

/** How many of a member's +1 picks are on the session's options. */
export function picksUsed(state: BoardState, session: VoteSession, memberId: string): number {
  return state.cards.filter((c) => session.options.includes(c.id) && c.votes[memberId] === 1).length;
}

/**
 * A member has voted fully: every pick used, or (one pick) any vote on the
 * options, as the Director's "everyone voted" check always counted.
 */
function votedFully(state: BoardState, vs: VoteSession, memberId: string): boolean {
  if (picksUsed(state, vs, memberId) >= vs.perPerson) return true;
  return vs.perPerson === 1 && state.cards.some((c) => vs.options.includes(c.id) && c.votes[memberId] !== undefined);
}

/**
 * Recomputes `done` (tapped I'm done, or voted fully) on a copy, in place,
 * and reveals once every connected member is done. Done is not final until
 * the member taps I'm done (`locked`): a friend may still change a pick.
 */
function recheck(next: BoardState): BoardEvent[] {
  const vs = openVote(next);
  if (!vs) return [];
  const ids = new Set(next.members.map((m) => m.id));
  const locked = (vs.locked ?? []).filter((id) => ids.has(id));
  const was = new Set(vs.done);
  vs.done = next.members.filter((m) => locked.includes(m.id) || votedFully(next, vs, m.id)).map((m) => m.id);
  if (vs.locked) vs.locked = locked;
  const events: BoardEvent[] = vs.done.filter((id) => !was.has(id)).map((memberId) => ({ type: "vote-done" as const, sessionId: vs.id, memberId }));
  const present = next.members.filter((m) => m.connected).map((m) => m.id);
  if (present.length > 0 && present.every((id) => vs.done.includes(id))) events.push(...reveal(next, "all-done"));
  return events;
}

function reveal(next: BoardState, endedBy: "timer" | "all-done" | "host"): BoardEvent[] {
  const vs = next.vote!;
  vs.status = "revealed";
  vs.endedBy = endedBy;
  return [{ type: "vote-revealed", sessionId: vs.id, endedBy }];
}

const StartVoteInput = z.object({
  id: Id.optional(),
  kind: VoteKind,
  options: z.array(Id).min(1).max(12),
  perPersonVotes: z.number().int().min(1).max(12).default(1),
  seconds: z.number().int().min(5).max(3600),
  now: z.number().int().nonnegative().describe("Epoch ms; the Board keeps no clock"),
});

/**
 * UI-3: opens a timed, hidden vote over some cards (the Director's merged or
 * inspire pitches, or the vibe chips). Until the reveal each member's state
 * shows only their own votes on those cards (`boardView`). It ends when the
 * timer runs out (`endVote`), every connected member is done (`voteDone`, or
 * their last pick), or the host (or leader) reveals (`revealVote`). Votes
 * already on the cards stay. A new session replaces a revealed one; an open
 * one must end first.
 */
export function startVote(state: BoardState, input: z.input<typeof StartVoteInput>): ActionResult {
  const p = parse(StartVoteInput, input);
  if ("err" in p) return p.err;
  const { id, kind, options, perPersonVotes, seconds, now } = p.data;
  if (openVote(state)) return fail("bad-transition", "a vote is already open; end it first");
  if (new Set(options).size !== options.length) return fail("invalid-input", "options has duplicates");
  for (const cid of options) {
    const c = state.cards.find((x) => x.id === cid);
    if (!c) return fail("unknown-card", `no card ${cid}`);
    if (c.kind === "objection") return fail("not-allowed", "objections are discussed, not voted on");
  }
  const sessionId = id ?? `v${now.toString(36)}`;
  const next = copy(state);
  next.vote = {
    id: sessionId,
    kind,
    options,
    perPerson: Math.min(perPersonVotes, options.length),
    startedAt: now,
    endsAt: now + seconds * 1000,
    done: [],
    status: "open",
  };
  // Members whose earlier votes already count are done from the start.
  return done(next, [{ type: "vote-started", sessionId, kind, cardIds: options }, ...recheck(next)]);
}

const VoteDoneInput = z.object({ memberId: Id });

/** "I'm done": the member's picks are final. When every connected member is done, the votes are revealed. */
export function voteDone(state: BoardState, input: z.input<typeof VoteDoneInput>): ActionResult {
  const p = parse(VoteDoneInput, input);
  if ("err" in p) return p.err;
  const { memberId } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  if (!openVote(state)) return fail("no-vote", "no vote is open");
  if ((state.vote!.locked ?? []).includes(memberId)) return done(state);
  const next = copy(state);
  next.vote!.locked = [...(next.vote!.locked ?? []), memberId];
  return done(next, recheck(next));
}

/** The host (or the leader, in leader mode) reveals the open vote now. */
export function revealVote(state: BoardState, input: z.input<typeof ActorInput>): ActionResult {
  const p = parse(ActorInput, input);
  if ("err" in p) return p.err;
  if (!openVote(state)) return fail("no-vote", "no vote is open");
  if (!canSteer(state, p.data.actorId)) return fail("not-allowed", "only the host (or the leader) reveals the vote");
  const next = copy(state);
  return done(next, reveal(next, "host"));
}

const EndVoteInput = z.object({ endedBy: z.enum(["timer", "host"]).default("timer"), now: z.number().int().nonnegative().optional() });

/**
 * The server (or the Director's timer) ends the open vote. With `now` it is a
 * timer check: before `endsAt` nothing changes. Not a client message.
 */
export function endVote(state: BoardState, input: z.input<typeof EndVoteInput> = {}): ActionResult {
  const p = parse(EndVoteInput, input);
  if ("err" in p) return p.err;
  const vs = openVote(state);
  if (!vs) return done(state);
  if (p.data.now !== undefined && p.data.now < vs.endsAt) return done(state);
  const next = copy(state);
  return done(next, reveal(next, p.data.endedBy));
}

/**
 * What one member may see of the Board (UI-3). While a vote is open, the
 * option cards keep only `viewerId`'s own votes, so no state or patch sent
 * to a client carries another member's choice. Pass no viewer (an agent
 * speaking to the group, e.g. buddy narration) to hide every vote. Without
 * an open vote the state is returned as it is (same object).
 */
export function boardView(state: BoardState, viewerId?: string): BoardState {
  const vs = openVote(state);
  if (!vs || viewerId === DIRECTOR) return state;
  const opts = new Set(vs.options);
  return {
    ...state,
    cards: state.cards.map((c) => {
      if (!opts.has(c.id)) return c;
      const own = viewerId !== undefined ? c.votes[viewerId] : undefined;
      return { ...c, votes: own !== undefined ? { [viewerId!]: own } : {} };
    }),
  };
}

/**
 * The agents' session as one member may see it (UI-3): a hidden question
 * (the style vote) keeps only the viewer's own vote, plus who has voted.
 */
export function sessionView(session: Session, viewerId?: string): Session {
  const q = session.question;
  if (!q?.hidden) return session;
  const own = viewerId !== undefined ? q.votes[viewerId] : undefined;
  return {
    ...session,
    question: { ...q, votes: own !== undefined ? { [viewerId!]: own } : {}, voted: q.voted ?? Object.keys(q.votes) },
  };
}

// ------------------------------------------------------------- mode, phase

const SetModeInput = z.object({ actorId: Id, mode: PartyMode, leaderId: Id.optional() });

/** Only the host sets the mode, and only before realize starts. */
export function setMode(state: BoardState, input: z.input<typeof SetModeInput>): ActionResult {
  const p = parse(SetModeInput, input);
  if ("err" in p) return p.err;
  const { actorId, mode, leaderId } = p.data;
  if (actorId !== state.party.hostId) return fail("not-allowed", "only the host sets the mode");
  if (state.party.phase !== "lobby" && state.party.phase !== "ideate") {
    return fail("bad-transition", "the mode is set in the lobby or while ideating");
  }
  if (mode === "leader") {
    if (!leaderId) return fail("invalid-input", "leader mode needs a leaderId");
    if (!member(state, leaderId)) return fail("unknown-member", `no member ${leaderId}`);
  } else if (leaderId) {
    return fail("invalid-input", "leaderId is only for leader mode");
  }
  const next = copy(state);
  next.party.mode = mode;
  if (mode === "leader") next.party.leaderId = leaderId;
  else delete next.party.leaderId;
  return done(next, [{ type: "mode-set", mode, ...(mode === "leader" ? { leaderId } : {}) }]);
}

/** Allowed phase moves. play can loop back for the next sprint. */
export const PHASE_MOVES: Record<z.infer<typeof Phase>, z.infer<typeof Phase>[]> = {
  lobby: ["ideate"],
  ideate: ["realize"],
  realize: ["ideate", "implement"],
  implement: ["realize", "play"],
  play: ["ideate", "realize", "implement"],
};

const StartPhaseInput = z.object({ actorId: Id, phase: Phase });

export function startPhase(state: BoardState, input: z.input<typeof StartPhaseInput>): ActionResult {
  const p = parse(StartPhaseInput, input);
  if ("err" in p) return p.err;
  const { actorId, phase } = p.data;
  if (!canSteer(state, actorId)) return fail("not-allowed", "only the host (or the leader) moves the phase");
  const previous = state.party.phase;
  if (!PHASE_MOVES[previous].includes(phase)) {
    return fail("bad-transition", `cannot go from ${previous} to ${phase}`, { allowed: PHASE_MOVES[previous] });
  }
  if (phase === "implement" && !state.party.planApproved) return fail("plan-not-approved", "approve the plan first");
  const next = copy(state);
  next.party.phase = phase;
  return done(next, [{ type: "phase-started", phase, previous }]);
}

const GameSlugInput = z.object({ slug: Id });

/** The server names the game folder (games/<slug>) once the Director has a winner. Not a client message. */
export function setGameSlug(state: BoardState, input: z.input<typeof GameSlugInput>): ActionResult {
  const p = parse(GameSlugInput, input);
  if ("err" in p) return p.err;
  if (state.party.gameSlug === p.data.slug) return done(state);
  const next = copy(state);
  next.party.gameSlug = p.data.slug;
  return done(next, [{ type: "game-set", slug: p.data.slug }]);
}

// ------------------------------------------------------------------- lanes

const LaneInput = z.object({ memberId: Id, laneId: Id });

/** A member claims a lane that the Director holds. A lane another member owns is a conflict. */
export function claimLane(state: BoardState, input: z.input<typeof LaneInput>): ActionResult {
  const p = parse(LaneInput, input);
  if ("err" in p) return p.err;
  const { memberId, laneId } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  const lane = state.lanes.find((l) => l.id === laneId);
  if (!lane) return fail("unknown-lane", `no lane ${laneId}`);
  if (lane.ownerId === memberId) return done(state);
  if (lane.ownerId && lane.ownerId !== DIRECTOR) {
    return fail("lane-taken", `lane ${lane.name} belongs to another member`, { laneId, ownerId: lane.ownerId });
  }
  const next = copy(state);
  next.lanes.find((l) => l.id === laneId)!.ownerId = memberId;
  member(next, memberId)!.lanes.push(laneId);
  return done(next, [{ type: "lane-claimed", laneId, memberId, ...(lane.ownerId ? { previous: lane.ownerId } : {}) }]);
}

/** The owner gives a lane back to the Director. */
export function releaseLane(state: BoardState, input: z.input<typeof LaneInput>): ActionResult {
  const p = parse(LaneInput, input);
  if ("err" in p) return p.err;
  const { memberId, laneId } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  const lane = state.lanes.find((l) => l.id === laneId);
  if (!lane) return fail("unknown-lane", `no lane ${laneId}`);
  if (lane.ownerId !== memberId) return fail("not-owner", `lane ${lane.name} is not yours`);
  const next = copy(state);
  next.lanes.find((l) => l.id === laneId)!.ownerId = DIRECTOR;
  const m = member(next, memberId)!;
  m.lanes = m.lanes.filter((l) => l !== laneId);
  return done(next, [{ type: "lane-released", laneId, memberId }]);
}

// ------------------------------------------------------------- plan, tasks

const ProposeInput = z.object({
  lanes: z.array(Lane.pick({ id: true, name: true })).default([]),
  tasks: z
    .array(Task.pick({ id: true, laneId: true, title: true, acceptance: true, agent: true }))
    .min(1),
});

/**
 * The Producer proposes new lanes (held by the Director until claimed) and
 * tasks (status todo). Any proposal needs a fresh approval.
 */
export function proposeTasks(state: BoardState, input: z.input<typeof ProposeInput>): ActionResult {
  const p = parse(ProposeInput, input);
  if ("err" in p) return p.err;
  const { lanes, tasks } = p.data;
  const laneIds = new Set(state.lanes.map((l) => l.id));
  for (const l of lanes) {
    if (laneIds.has(l.id)) return fail("duplicate-id", `lane id ${l.id} is taken`);
    laneIds.add(l.id);
  }
  const taskIds = new Set(state.tasks.map((t) => t.id));
  for (const t of tasks) {
    if (taskIds.has(t.id)) return fail("duplicate-id", `task id ${t.id} is taken`);
    if (!laneIds.has(t.laneId)) return fail("unknown-lane", `task ${t.id} points at missing lane ${t.laneId}`);
    taskIds.add(t.id);
  }
  const next = copy(state);
  for (const l of lanes) next.lanes.push({ ...l, ownerId: DIRECTOR });
  for (const t of tasks) next.tasks.push({ ...t, status: "todo" });
  next.party.planApproved = false;
  // UI-4: a new plan (a revision or the next sprint) needs everyone in again.
  if (next.party.ready) next.party.ready = [];
  return done(next, [{ type: "plan-proposed", laneIds: lanes.map((l) => l.id), taskIds: tasks.map((t) => t.id) }]);
}

const AddTaskInput = z.object({
  task: Task.pick({ id: true, laneId: true, title: true, acceptance: true, agent: true }),
  lane: Lane.pick({ id: true, name: true }).optional().describe("A new lane for the task, held by the Director"),
});

/**
 * T-21: one task outside a plan (a call-out the caller confirmed), in an
 * existing lane or a new Director lane. Unlike proposeTasks it keeps the
 * plan's approval: the caller's yes is the approval for this one task.
 */
export function addTask(state: BoardState, input: z.input<typeof AddTaskInput>): ActionResult {
  const p = parse(AddTaskInput, input);
  if ("err" in p) return p.err;
  const { task, lane } = p.data;
  if (state.tasks.some((t) => t.id === task.id)) return fail("duplicate-id", `task id ${task.id} is taken`);
  if (lane) {
    if (state.lanes.some((l) => l.id === lane.id)) return fail("duplicate-id", `lane id ${lane.id} is taken`);
    if (task.laneId !== lane.id) return fail("task-lane-mismatch", `task ${task.id} is in lane ${task.laneId}, not the new lane ${lane.id}`);
  } else if (!state.lanes.some((l) => l.id === task.laneId)) {
    return fail("unknown-lane", `task ${task.id} points at missing lane ${task.laneId}`);
  }
  const next = copy(state);
  if (lane) next.lanes.push({ ...lane, ownerId: DIRECTOR });
  next.tasks.push({ ...task, status: "todo" });
  return done(next, [{ type: "task-added", taskId: task.id, laneId: task.laneId, laneAdded: !!lane }]);
}

const ActorInput = z.object({ actorId: Id });

export function approvePlan(state: BoardState, input: z.input<typeof ActorInput>): ActionResult {
  const p = parse(ActorInput, input);
  if ("err" in p) return p.err;
  const { actorId } = p.data;
  if (!canSteer(state, actorId)) return fail("not-allowed", "only the host (or the leader) approves the plan");
  if (!state.tasks.some((t) => t.status === "todo" || t.status === "doing" || t.status === "review")) {
    return fail("empty-plan", "there are no open tasks to approve");
  }
  if (state.party.planApproved) return done(state);
  const next = copy(state);
  next.party.planApproved = true;
  return done(next, [{ type: "plan-approved", by: actorId }]);
}

// --------------------------------------------------------- ready-check (UI-4)

/** A plan waits for the group: open todo tasks and not approved yet. */
function planWaiting(state: BoardState): boolean {
  return !state.party.planApproved && state.tasks.some((t) => t.status === "todo");
}

export interface ReadyView {
  /** Members who tapped "I'm in", in seat order. */
  inIds: string[];
  /** Connected members not in yet, in seat order (a dropped friend never blocks the lock). */
  waiting: string[];
  /** everyone-in: the host locks once nobody is waiting (everyone mode). any-time: leader and inspire modes. */
  rule: "everyone-in" | "any-time";
  /** Who may lock it in: the host; in leader mode the leader first, then the host. */
  lockers: string[];
}

/** The ready-check row: who is in, who the lock waits for, and who may lock (spec 4.6). */
export function readyCheck(state: BoardState): ReadyView {
  const ready = new Set(state.party.ready ?? []);
  const { mode, hostId, leaderId } = state.party;
  const lockers = mode === "leader" && leaderId && leaderId !== hostId ? [leaderId, hostId] : [hostId];
  return {
    inIds: state.members.filter((m) => ready.has(m.id)).map((m) => m.id),
    waiting: state.members.filter((m) => m.connected && !ready.has(m.id)).map((m) => m.id),
    rule: mode === "everyone" ? "everyone-in" : "any-time",
    lockers,
  };
}

const ReadyInput = z.object({ memberId: Id, ready: z.boolean() });

/** A member taps "I'm in" (or takes it back). It never approves the plan by itself. */
export function setReady(state: BoardState, input: z.input<typeof ReadyInput>): ActionResult {
  const p = parse(ReadyInput, input);
  if ("err" in p) return p.err;
  const { memberId, ready } = p.data;
  if (!member(state, memberId)) return fail("unknown-member", `no member ${memberId}`);
  if (!planWaiting(state)) return fail("not-allowed", "there is no plan waiting for the group");
  const had = (state.party.ready ?? []).includes(memberId);
  if (had === ready) return done(state);
  const next = copy(state);
  const ids = new Set(next.party.ready ?? []);
  if (ready) ids.add(memberId);
  else ids.delete(memberId);
  next.party.ready = next.members.filter((m) => ids.has(m.id)).map((m) => m.id);
  return done(next, [{ type: "ready-changed", memberId, ready }]);
}

/**
 * Lock it in: the host (or, in leader mode, the leader) approves the plan.
 * everyone mode: only once every connected member is in (the locker's own
 * tap counts); leader and inspire modes: at any time. Runs approvePlan.
 */
export function lockPlan(state: BoardState, input: z.input<typeof ActorInput>): ActionResult {
  const p = parse(ActorInput, input);
  if ("err" in p) return p.err;
  const { actorId } = p.data;
  if (!member(state, actorId)) return fail("unknown-member", `no member ${actorId}`);
  const view = readyCheck(state);
  if (!view.lockers.includes(actorId)) {
    return fail("not-allowed", state.party.mode === "leader" ? "only the leader (or the host) locks the plan in" : "only the host locks the plan in");
  }
  if (!state.tasks.some((t) => t.status === "todo" || t.status === "doing" || t.status === "review")) {
    return fail("empty-plan", "there are no open tasks to lock in");
  }
  if (state.party.planApproved) return done(state);
  const waiting = view.waiting.filter((id) => id !== actorId);
  if (view.rule === "everyone-in" && waiting.length) {
    const names = waiting.map((id) => member(state, id)!.name).join(", ");
    return fail("not-ready", `waiting for ${names} to tap I'm in`, { waiting });
  }
  const readied = setReady(state, { memberId: actorId, ready: true });
  if (!readied.ok) return readied;
  const approved = approvePlan(readied.state, { actorId });
  if (!approved.ok) return approved;
  return done(approved.state, [...readied.events, ...approved.events]);
}

/** Allowed task moves. done is final; failed tasks can be retried. */
export const TASK_MOVES: Record<z.infer<typeof TaskStatus>, z.infer<typeof TaskStatus>[]> = {
  todo: ["doing", "failed"],
  doing: ["review", "failed", "todo"],
  review: ["done", "failed", "doing"],
  failed: ["todo", "doing"],
  done: [],
};

const TaskStatusInput = z.object({
  taskId: Id,
  status: TaskStatus,
  gate: Gate.partial().optional(),
  // T-47: the live lane state and the result's evidence (written by the party's build path; absent: kept as is).
  progress: Task.shape.progress,
  changes: Task.shape.changes,
  evidence: Task.shape.evidence,
});

/**
 * Moves a task. Work starts only after the plan is approved; done needs all
 * three gates passed. done and failed release the task's path claims.
 */
export function setTaskStatus(state: BoardState, input: z.input<typeof TaskStatusInput>): ActionResult {
  const p = parse(TaskStatusInput, input);
  if ("err" in p) return p.err;
  const { taskId, status, gate, progress, changes, evidence } = p.data;
  const extra = progress !== undefined || changes !== undefined || evidence !== undefined;
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return fail("unknown-task", `no task ${taskId}`);
  const previous = task.status;
  if (previous === status && !gate && !extra) return done(state);
  if (previous !== status && !TASK_MOVES[previous].includes(status)) {
    return fail("bad-transition", `task ${taskId} cannot go from ${previous} to ${status}`, { allowed: TASK_MOVES[previous] });
  }
  if (previous === "todo" && status === "doing" && !state.party.planApproved) {
    return fail("plan-not-approved", "approve the plan before work starts");
  }
  // Rework (back to todo or doing) wipes old gate results: new work must pass again.
  const rework = previous !== status && (status === "todo" || status === "doing");
  const kept = rework ? undefined : task.gate;
  const merged: z.infer<typeof Gate> | undefined = gate || kept
    ? { build: "pending", playtest: "pending", reviewer: "pending", ...kept, ...gate }
    : undefined;
  // T-38: an engine with no headless playtest (Roblox) skips that gate; build and reviewer must still pass.
  const played = merged && (merged.playtest === "pass" || merged.playtest === "skipped");
  if (status === "done" && !(merged && merged.build === "pass" && played && merged.reviewer === "pass")) {
    return fail("gates-not-passed", "a task is done only when build, playtest and reviewer all pass", { gate: merged });
  }
  const next = copy(state);
  const t = next.tasks.find((x) => x.id === taskId)!;
  t.status = status;
  if (merged) t.gate = merged;
  else delete t.gate;
  // Rework starts a new result: old changes and evidence go with the old gates.
  if (rework) {
    delete t.changes;
    delete t.evidence;
  }
  if (progress !== undefined) t.progress = progress;
  if (changes !== undefined) t.changes = changes;
  if (evidence !== undefined) t.evidence = evidence;
  const events: BoardEvent[] = [{ type: "task-status", taskId, status, previous }];
  if (status === "done" || status === "failed") {
    const paths = next.claims.filter((c) => c.taskId === taskId).map((c) => c.path);
    if (paths.length) {
      next.claims = next.claims.filter((c) => c.taskId !== taskId);
      events.push({ type: "claims-released", taskId, paths });
    }
  }
  return done(next, events);
}

// ------------------------------------------------------------------- claims

/** Normalizes `./a//b` to `a/b`; keeps a trailing `/` (a folder claim). */
export function normalizePath(path: string): string {
  const folder = path.endsWith("/");
  const parts = path.split("/").filter((s) => s !== "" && s !== ".");
  return parts.join("/") + (folder && parts.length ? "/" : "");
}

/** True when two claimed paths touch the same file (folders cover everything under them). */
export function pathsOverlap(a: string, b: string): boolean {
  const dir = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  const bare = (p: string) => (p.endsWith("/") ? p.slice(0, -1) : p);
  if (bare(a) === bare(b)) return true;
  // A path without a trailing / may still be a folder: treat it as covering what is under it.
  return b.startsWith(dir(a)) || a.startsWith(dir(b));
}

const ClaimPathInput = z.object({ path: RepoPath, laneId: Id, taskId: Id });

/**
 * A task claims a file or folder for its lane. If another lane holds an
 * overlapping path, the result is a `path-conflict` error naming the holder:
 * the Director then asks both owners which version wins.
 */
export function claimPath(state: BoardState, input: z.input<typeof ClaimPathInput>): ActionResult {
  const p = parse(ClaimPathInput, input);
  if ("err" in p) return p.err;
  const { laneId, taskId } = p.data;
  const path = normalizePath(p.data.path);
  if (path === "") return fail("invalid-input", "path is empty");
  if (!state.lanes.some((l) => l.id === laneId)) return fail("unknown-lane", `no lane ${laneId}`);
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return fail("unknown-task", `no task ${taskId}`);
  if (task.laneId !== laneId) return fail("task-lane-mismatch", `task ${taskId} is in lane ${task.laneId}, not ${laneId}`);
  if (task.status === "done" || task.status === "failed") {
    return fail("bad-transition", `task ${taskId} is ${task.status}; it cannot claim paths`);
  }
  const holder = state.claims.find((c) => c.laneId !== laneId && pathsOverlap(c.path, path));
  if (holder) {
    return fail("path-conflict", `${path} overlaps ${holder.path}, held by lane ${holder.laneId}`, {
      path,
      holder: { ...holder },
    });
  }
  if (state.claims.some((c) => c.path === path && c.taskId === taskId)) return done(state);
  const next = copy(state);
  next.claims.push({ path, laneId, taskId });
  return done(next, [{ type: "path-claimed", path, laneId, taskId }]);
}

const TaskInput = z.object({ taskId: Id });

export function releaseClaims(state: BoardState, input: z.input<typeof TaskInput>): ActionResult {
  const p = parse(TaskInput, input);
  if ("err" in p) return p.err;
  const { taskId } = p.data;
  const paths = state.claims.filter((c) => c.taskId === taskId).map((c) => c.path);
  if (!paths.length) return done(state);
  const next = copy(state);
  next.claims = next.claims.filter((c) => c.taskId !== taskId);
  return done(next, [{ type: "claims-released", taskId, paths }]);
}

// ------------------------------------------------------------------- status

/** Keeps the latest status line per agent. */
export function pushStatus(state: BoardState, input: z.input<typeof StatusLine>): ActionResult {
  const p = parse(StatusLine, input);
  if ("err" in p) return p.err;
  const line = p.data;
  const next = copy(state);
  const i = next.status.findIndex((s) => s.agent === line.agent);
  if (i >= 0) next.status[i] = line;
  else next.status.push(line);
  return done(next, [{ type: "status", agent: line.agent }]);
}

// ------------------------------------------------------ client message glue

/**
 * Applies a client message from `actorId` to the Board. join, chat-to-buddy
 * and playtest need the server or a buddy (names, models, notes), so they
 * return `unsupported-message` here.
 */
export function applyClientMessage(state: BoardState, actorId: string, message: unknown): ActionResult {
  const p = parse(ClientMessage, message);
  if ("err" in p) return p.err;
  const msg = p.data;
  if (!member(state, actorId)) return fail("unknown-member", `no member ${actorId}`);
  switch (msg.type) {
    case "vote":
      return vote(state, { memberId: actorId, cardId: msg.cardId, value: msg.value });
    case "claim-lane":
      return (msg.release ? releaseLane : claimLane)(state, { memberId: actorId, laneId: msg.laneId });
    case "approve-plan":
      return approvePlan(state, { actorId });
    case "ready":
      return setReady(state, { memberId: actorId, ready: msg.ready });
    case "lock-plan":
      return lockPlan(state, { actorId });
    case "set-mode":
      return setMode(state, { actorId, mode: msg.mode, leaderId: msg.leaderId });
    case "start-phase":
      return startPhase(state, { actorId, phase: msg.phase });
    case "vote-done":
      return voteDone(state, { memberId: actorId });
    case "vote-reveal":
      return revealVote(state, { actorId });
    default:
      return fail("unsupported-message", `${msg.type} is handled by the party server, not the Board`);
  }
}

/** Checks a state against the protocol and the Board's cross-record rules. */
export function validateState(state: unknown): ActionResult {
  const p = parse(BoardState, state);
  if ("err" in p) return p.err;
  const s = p.data;
  const ids = new Set(s.members.map((m) => m.id));
  const problems: string[] = [];
  if (!ids.has(s.party.hostId)) problems.push("host is not a member");
  if (s.party.leaderId && !ids.has(s.party.leaderId)) problems.push("leader is not a member");
  for (const l of s.lanes) {
    if (l.ownerId && l.ownerId !== DIRECTOR && !ids.has(l.ownerId)) problems.push(`lane ${l.id} owner is not a member`);
  }
  for (const m of s.members) {
    for (const lid of m.lanes) {
      if (s.lanes.find((l) => l.id === lid)?.ownerId !== m.id) problems.push(`member ${m.id} lists lane ${lid} it does not own`);
    }
  }
  const laneIds = new Set(s.lanes.map((l) => l.id));
  for (const t of s.tasks) if (!laneIds.has(t.laneId)) problems.push(`task ${t.id} lane missing`);
  for (const id of s.party.ready ?? []) if (!ids.has(id)) problems.push(`ready id ${id} is not a member`);
  if (problems.length) return fail("invalid-state", problems.join("; "), { problems });
  return done(s);
}
