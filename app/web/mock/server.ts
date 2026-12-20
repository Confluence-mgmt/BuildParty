/**
 * Mock party server for developing and testing the web client before the real
 * one (T-10, server/app/) is wired in. It speaks the same wire convention
 * (see party/src/net/connection.ts) and runs every Board change through
 * packages/board, so the client sees the states the real server would send.
 * Not a production server: everything lives in memory.
 *
 *   npm run mock            # http://localhost:2567
 *
 * Test-only routes (not in T-10): POST /mock/parties/:id/cards adds a card,
 * POST /mock/parties/:id/seed fills the Board with demo content; POST
 * /mock/parties/:id/approval puts the plan up for approval (T-48); POST
 * /mock/parties/:id/build-step moves a locked-in plan's lanes one step (UI-4).
 * UI-2: POST /parties/:id/code (the host makes it, a member reads it; DELETE
 * turns it off) gives the party a room code, GET /code/:code opens its invite; the mock buddy offers quick-reply
 * chips ("Yes, make it a card") that post an idea as a pitch.
 * T-21: POST /parties/:id/callouts (member or host token) lists the call-out
 * in the session and the buddy asks to confirm; a "yes" in chat makes a task
 * in a Director "Call-outs" lane. Screenshots at GET /mock-shots/:id.
 * UI-5: POST /mock/parties/:id/play (a built game, two save points, a
 * running world; then playtests, the fun card and rewinds work), POST
 * /mock/parties/:id/reload (a world toast), GET /mock/parties/:id/feedback.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { matchMaker, Room, Server, type Client } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { addCard, addTask, applyClientMessage, boardView, endVote, join, openVote, sessionView, setConnected, startPhase, startVote, tally, type ActionResult } from "@buildparty/board";
import { CalloutRequest, PROTOCOL_VERSION, parseClientMessage, type BoardState, type Callout, type CardLink, type ClientMessage, type ConflictCard, type JsonPatchOp, type Session } from "@buildparty/protocol";
import { hostOnly, seedDemo } from "./demo";
import { mountMockLibrary } from "./library";

const v = PROTOCOL_VERSION;
const MAX_MEMBERS = 6;
const token = () => randomBytes(12).toString("base64url");

interface Party {
  room: MockPartyRoom;
  inviteToken: string;
  hostToken: string;
  hostName: string;
}

const parties = new Map<string, Party>();
const shots = new Map<string, Buffer>(); // call-out id -> JPEG or PNG bytes
const invites = new Map<string, string>(); // inviteToken -> partyId
const codes = new Map<string, string>(); // UI-2 room code -> partyId
const codesOff = new Set<string>(); // UI-2 parties whose host turned the code off
/** UI-2: a few of the real server's words (server/app/src/roomcode.ts). */
const CODE_WORDS = ["MOSS", "FERN", "KITE", "LAKE", "PLUM", "OWLS", "REEF", "DUNE", "GLOW", "HIVE", "MINT", "YETI"];
/** UI-2: the mock buddy's chips. A tap sends the chip's words back as chat. */
export const MOCK_CHOICES = ["Yes, make it a card", "Not yet"];

/** Top-level diff: one replace per changed BoardState key (valid JSON Patch). */
export function diff(a: BoardState, b: BoardState): JsonPatchOp[] {
  const ops: JsonPatchOp[] = [];
  for (const key of Object.keys(b) as (keyof BoardState)[]) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) ops.push({ op: "replace", path: `/${key}`, value: b[key] });
  }
  return ops;
}

interface Seat {
  memberId: string;
}

/** UI-2: a short title from an idea: its first few words, capitalised. */
function titleOf(idea: string): string {
  const words = idea.replace(/^(a|an|the)\s+/i, "").split(/\s+/).slice(0, 3).join(" ");
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(/[.,!?]+$/, "").slice(0, 60) || "My idea";
}

export class MockPartyRoom extends Room {
  board!: BoardState;
  seq = 0;
  hostMemberId = "";
  hostToken = "";
  inviteToken = "";
  memberTokens = new Map<string, string>(); // memberToken -> memberId
  callouts: Callout[] = [];
  /** UI-2: the idea each member's mock buddy offered to card, waiting for "Yes, make it a card". */
  offered = new Map<string, string>();
  autoDispose = false;
  maxClients = 32; // several tabs per member are fine; the Board caps people at 6

  onCreate(opts: { partyId: string; hostName: string; hostToken: string; inviteToken: string }) {
    this.roomId = opts.partyId;
    this.hostMemberId = "host";
    this.hostToken = opts.hostToken;
    this.inviteToken = opts.inviteToken;
    this.board = hostOnly(opts.partyId, this.hostMemberId, opts.hostName);
    this.board.members[0]!.connected = false;
    this.onMessage("*", (client: Client, type: string | number, payload: unknown) => this.handle(client, String(type), payload));
  }

  onJoin(client: Client, options: Record<string, unknown>) {
    const name = typeof options.name === "string" && options.name.trim() ? options.name.trim().slice(0, 40) : "Friend";
    let memberId: string | undefined;
    if (typeof options.memberToken === "string") memberId = this.memberTokens.get(options.memberToken);
    else if (options.hostToken === this.hostToken) memberId = this.hostMemberId;
    else if (options.inviteToken === this.inviteToken) {
      if (this.board.members.length >= MAX_MEMBERS) throw new Error("party-full");
      let n = this.board.members.length;
      do memberId = `m${++n}`;
      while (this.board.members.some((m) => m.id === memberId));
      const r = join(this.board, { id: memberId, name, buddy: { name: buddyNameFor(name) } });
      if (!r.ok) throw new Error(r.error.code);
      this.commit(r, client); // the new client gets the full state below instead
    }
    if (!memberId) throw new Error("not-allowed: bad or missing token");
    (client.userData as Seat | undefined) = { memberId };
    this.welcome(client, memberId);
    this.connection(memberId, undefined, client);
    client.send("state", { v, type: "state", seq: this.seq, full: boardView(this.board, memberId) });
    if (this.style) this.sendSession();
  }

  async onDrop(client: Client) {
    // A refused join (bad token, full party) never got a seat: Colyseus still
    // calls onDrop and onLeave for it, and there is no member to update.
    const memberId = this.seatOf(client);
    if (!memberId) return;
    this.connection(memberId);
    try {
      await this.allowReconnection(client, 60);
    } catch {
      /* gave up */
    }
  }

  onReconnect(client: Client) {
    this.welcome(client, this.memberOf(client));
    this.connection(this.memberOf(client));
    client.send("state", { v, type: "state", seq: this.seq, full: boardView(this.board, this.memberOf(client)) });
  }

  onLeave(client: Client) {
    const memberId = this.seatOf(client);
    if (memberId) this.connection(memberId, client);
  }

  welcome(client: Client, memberId: string) {
    let memberToken = [...this.memberTokens].find(([, id]) => id === memberId)?.[0];
    if (!memberToken) {
      memberToken = token();
      this.memberTokens.set(memberToken, memberId);
    }
    client.send("welcome", { v, type: "welcome", partyId: this.roomId, memberId, memberToken, maxMembers: MAX_MEMBERS });
  }

  /** The client's member id, or undefined for a client whose join was refused. */
  seatOf(client: Client): string | undefined {
    return (client.userData as Seat | undefined)?.memberId;
  }

  memberOf(client: Client): string {
    return (client.userData as Seat).memberId;
  }

  /** A member is connected while any of their tabs is. */
  connection(memberId: string, leaving?: Client, joining?: Client) {
    const connected = this.clients.some((c) => c !== leaving && (c.userData as Seat | undefined)?.memberId === memberId);
    const m = this.board.members.find((x) => x.id === memberId);
    if (m && m.connected !== connected) this.commit(setConnected(this.board, { memberId, connected }), joining);
  }

  /**
   * Accepts a Board result: sends the patch to everyone (but `except`). UI-3:
   * while a vote is open each member gets the patch of their own view (as the
   * real party room does), and a reveal runs the Board's tally.
   */
  commit(r: ActionResult, except?: Client): ActionResult {
    if (!r.ok) return r;
    const before = this.board;
    const patch = diff(before, r.state);
    this.board = r.state;
    if (patch.length === 0) return r;
    this.seq += 1;
    if (!openVote(before) && !openVote(r.state)) {
      this.broadcast("state", { v, type: "state", seq: this.seq, patch }, except ? { except } : undefined);
    } else {
      for (const c of this.clients) {
        if (c === except) continue;
        const m = (c.userData as Seat | undefined)?.memberId ?? "";
        c.send("state", { v, type: "state", seq: this.seq, patch: diff(boardView(before, m), boardView(r.state, m)) });
      }
    }
    if (r.events.some((e) => e.type === "vote-revealed") && this.board.vote) this.commit(tally(this.board, { cardIds: this.board.vote.options }));
    return r;
  }

  sendTo(memberId: string, type: string, payload: unknown) {
    for (const c of this.clients) if ((c.userData as Seat | undefined)?.memberId === memberId) c.send(type, payload);
  }

  handle(client: Client, type: string, payload: unknown) {
    const memberId = this.memberOf(client);
    const parsed = parseClientMessage(payload);
    if (!parsed.success || parsed.data.type !== type) {
      client.send("notice", { v, type: "notice", level: "warn", code: "invalid-input", text: "That message did not look right." });
      return;
    }
    const msg = parsed.data;
    if (msg.type === "chat-to-buddy") {
      const waiting = this.callouts.find((c) => c.memberId === memberId && c.status === "confirming");
      if (waiting) return this.answerCallout(waiting, msg.text);
      if (this.sayMore(memberId, msg.text)) return;
      return this.buddy(memberId, msg.text);
    }
    if (this.play && (msg.type === "playtest" || msg.type === "playtest-start" || msg.type === "playtest-end" || msg.type === "rollback")) return this.playMessage(client, memberId, msg);
    if (msg.type === "playtest") {
      client.send("notice", { v, type: "notice", level: "info", code: "noted", text: "Thanks, noted for the next build." });
      return;
    }
    if (msg.type === "join") return;
    if (msg.type === "conflict-pick" || msg.type === "conflict-undo") return this.answerConflict(client, memberId, msg);
    if (this.style && (msg.type === "realize-vote" || (msg.type === "vote-reveal" && !openVote(this.board)))) return this.styleVote(client, memberId, msg);
    const r = this.commit(applyClientMessage(this.board, memberId, msg));
    if (!r.ok) client.send("notice", { v, type: "notice", level: "warn", code: r.error.code, text: r.error.message });
    // UI-4: Lock it in starts the (mock) build; POST /mock/parties/:id/build-step moves the lanes.
    if (r.ok && msg.type === "lock-plan" && r.events.some((e) => e.type === "plan-approved")) {
      this.approval = false;
      this.stage = "building";
      this.sendSession();
    }
  }

  /** UI-4 test hook: one step of a mock build. Lane i starts i steps late; each step moves its tasks todo, doing, review, done. */
  buildSteps = 0;
  buildStep(): void {
    this.buildSteps += 1;
    const next = structuredClone(this.board);
    const order = ["todo", "doing", "review", "done"] as const;
    next.lanes.forEach((lane, i) => {
      const at = order[Math.max(0, Math.min(3, this.buildSteps - i))]!;
      for (const t of next.tasks.filter((x) => x.laneId === lane.id && x.status !== "failed")) {
        t.status = at;
        if (at === "doing") t.progress = { pct: 40, line: `Working on ${t.title.toLowerCase()}` };
        if (at === "review" || at === "done") t.gate = { build: "pass", playtest: "pass", reviewer: at === "done" ? "pass" : "pending" };
        if (at === "done") t.changes = [`${t.title} is in the game`, `Checked by the playtest bot`];
      }
    });
    this.commit({ ok: true, state: next, events: [] });
    if (next.tasks.every((t) => t.status === "done" || t.status === "failed")) this.stage = "built";
    this.sendSession();
  }

  /** Stand-in buddy (T-12 owns the real one): "pitch: Title - one line" posts a card. */
  buddy(memberId: string, text: string) {
    const member = this.board.members.find((m) => m.id === memberId);
    const buddyName = member?.buddy.name ?? "Buddy";
    const say = (t: string, choices?: string[]) =>
      this.sendTo(memberId, "buddy-say", { v, type: "buddy-say", memberId, buddyName, text: t, ...(choices ? { choices } : {}) });
    let pitch = /^pitch:\s*(.+)$/i.exec(text.trim())?.[1];
    const offered = this.offered.get(memberId);
    this.offered.delete(memberId);
    if (!pitch && offered && text.trim() === MOCK_CHOICES[0]) pitch = `${titleOf(offered)} - ${offered}`;
    this.clock.setTimeout(() => {
      if (!pitch) {
        if (offered && text.trim() === MOCK_CHOICES[1]) return say("No problem, nothing's posted. Tell me more whenever you like.");
        this.offered.set(memberId, text.trim().slice(0, 280));
        say(`Love that. Want me to turn it into a pitch card for the Board? (I am the mock buddy; the real one arrives with T-12.)`, MOCK_CHOICES);
        return;
      }
      const [title, oneLine] = pitch.split(/\s+[-–—]\s+/, 2);
      const r = this.commit(
        addCard(this.board, {
          authorId: memberId,
          kind: "pitch",
          title: title!.slice(0, 200),
          oneLine: (oneLine ?? title!).slice(0, 280),
        }),
      );
      say(r.ok ? `Posted "${title}" to the Board. Your friends can vote on it now.` : `I could not post that: ${r.error.message}`);
    }, 300);
  }

  /** T-21 stand-in router: list it, ask to confirm (the real one is server/agents/callout). */
  callout(memberId: string, req: CalloutRequest, screenshotUrl?: string): Callout {
    const id = `co_${randomBytes(6).toString("hex")}`;
    const thing = (req.objectId ?? "that").split("_")[0];
    const words = { "too-fast": "slower", "wrong-color": "a better color", "too-big": "smaller", broken: "work again" } as const;
    const confirm = req.chips[0] ? `Make the ${thing} ${words[req.chips[0]]}?` : `Change the ${thing}?`;
    const c: Callout = {
      id,
      memberId,
      text: [req.text, ...req.chips.map((x) => x.replace("-", " "))].filter(Boolean).join("; "),
      ...(screenshotUrl ? { screenshotUrl } : {}),
      ...(req.objectId ? { objectId: req.objectId } : {}),
      ...(req.marker ? { marker: req.marker } : {}),
      ...(req.chips.length ? { chips: req.chips } : {}),
      routedTo: "director",
      status: "confirming",
      confirm,
      at: Date.now(),
    };
    this.callouts.push(c);
    this.sendSession();
    this.clock.setTimeout(() => this.say(memberId, confirm), 200);
    return c;
  }

  answerCallout(c: Callout, text: string) {
    if (/^\s*(y|yes|yep|yeah|sure|ok)\b/i.test(text)) {
      const taskId = `t-${c.id}`;
      const lane = this.board.lanes.some((l) => l.id === "callouts") ? undefined : { id: "callouts", name: "Call-outs" };
      const title = (c.confirm ?? "Fix it").replace(/\?$/, "");
      const r = this.commit(addTask(this.board, { task: { id: taskId, laneId: "callouts", title, acceptance: [`${title}, seen in a playtest`], agent: "lane:callouts" }, ...(lane ? { lane } : {}) }));
      if (r.ok) Object.assign(c, { status: "open", taskId, laneId: "callouts" });
      this.say(c.memberId, `Got it: "${title}". The Director is on it; I'll tell you when it's fixed.`);
    } else {
      c.status = "dropped";
      this.say(c.memberId, "OK, I dropped that call-out.");
    }
    this.sendSession();
  }

  say(memberId: string, text: string) {
    const buddyName = this.board.members.find((m) => m.id === memberId)?.buddy.name ?? "Buddy";
    this.sendTo(memberId, "buddy-say", { v, type: "buddy-say", memberId, buddyName, text });
  }

  /** Test hook (T-48): the plan is waiting for approval (after a seed, so the Board has lanes and tasks). */
  approval = false;

  /** UI-4: the mock build's stage once the plan is locked in. */
  stage: "idle" | "building" | "built" = "idle";

  sendSession() {
    const stage = this.approval ? "approval" : this.play ? "built" : this.style && this.stage === "idle" ? "questions" : this.stage;
    const plan = this.approval ? { plan: { revision: 1, approvals: [], rejections: [], rule: "majority" as const } } : {};
    const play = this.play ? { build: { status: "done" as const, playUrl: "/play/glow/" }, versions: this.play.versions, ...(this.play.playtest ? { playtest: this.play.playtest } : {}) } : {};
    const session: Session = { stage, ...plan, ...play, callouts: this.callouts, ...(this.conflicts.length ? { conflicts: this.conflicts } : {}), ...this.styleSession() };
    // UI-3: the hidden style question shows each member only their own vote.
    for (const c of this.clients) c.send("session", { v, type: "session", session: sessionView(session, (c.userData as Seat | undefined)?.memberId) });
  }

  /** UI-3 test hook: the Art Director's style vote (three frames, hidden votes), as the real Producer runs it. */
  style?: { votes: Map<string, string>; deadline: number; answer?: { value: string; label: string; how: "votes" | "lock" | "timeout"; counts: Record<string, number>; defaulted?: string[] } };
  static STYLES = [
    { id: "s1", label: "Glowing pixel caves, deep blues with bright fungus" },
    { id: "s2", label: "Soft ink sketches on cave paper, one green accent" },
    { id: "s3", label: "Flat paper cut-out cave with bold outlines" },
  ];

  mockStyle(base: string, seconds = 120): void {
    let s = this.board;
    // The style vote is a realize question.
    for (const phase of ["ideate", "realize"] as const) {
      const r = startPhase(s, { actorId: this.hostMemberId, phase });
      if (r.ok) s = r.state;
    }
    for (const [i, o] of MockPartyRoom.STYLES.entries()) {
      const id = `style-${o.id}`;
      if (s.cards.some((c) => c.id === id)) continue;
      const r = addCard(s, { id, authorId: "director", kind: "idea", title: `Style ${String.fromCharCode(97 + i)}`, oneLine: o.label, imageUrl: `${base}/mock-frames/${o.id}.svg` });
      if (r.ok) s = r.state;
    }
    this.commit({ ok: true, state: s, events: [] });
    this.style = { votes: new Map(), deadline: Date.now() + seconds * 1000 };
    this.clock.setTimeout(() => this.settleStyle("timeout"), seconds * 1000);
    this.sendSession();
  }

  styleSession(): Partial<Session> {
    const st = this.style;
    if (!st) return {};
    const styleOptions = MockPartyRoom.STYLES;
    if (st.answer) return { styleOptions, style: st.answer.label, answers: [{ step: "artStyle", ...st.answer }] };
    const votes = Object.fromEntries(st.votes);
    return {
      styleOptions,
      question: { step: "artStyle", text: "Pick a look from the three style frames, or describe it in a few words.", options: styleOptions, recommended: "s1", deadline: st.deadline, votes, hidden: true, voted: Object.keys(votes) },
    };
  }

  styleVote(client: Client, memberId: string, msg: { type: "realize-vote"; answer: string } | { type: "vote-reveal" }) {
    const st = this.style!;
    if (st.answer) return client.send("notice", { v, type: "notice", level: "warn", code: "not-allowed", text: "There is no question open right now." });
    if (msg.type === "vote-reveal") {
      if (memberId !== this.hostMemberId) return client.send("notice", { v, type: "notice", level: "warn", code: "not-allowed", text: "Only the host (or the leader) can reveal the votes." });
      return this.settleStyle("timeout");
    }
    st.votes.set(memberId, msg.answer === "ok" ? "s1" : msg.answer.slice(0, 200));
    const present = this.board.members.filter((m) => m.connected).map((m) => m.id);
    if (present.every((id) => st.votes.has(id))) return this.settleStyle("votes");
    this.sendSession();
  }

  /** Most votes wins; a tie goes to the host's pick, then the recommended one (the real rule is the Producer's settleVotes). */
  settleStyle(how: "votes" | "timeout") {
    const st = this.style;
    if (!st || st.answer) return;
    const defaulted = how === "timeout" ? this.board.members.filter((m) => !st.votes.has(m.id)).map((m) => m.id) : [];
    for (const id of defaulted) st.votes.set(id, "s1");
    const counts: Record<string, number> = {};
    for (const val of st.votes.values()) counts[val] = (counts[val] ?? 0) + 1;
    const best = Math.max(0, ...Object.values(counts));
    const tied = Object.keys(counts).filter((k) => counts[k] === best);
    const host = st.votes.get(this.hostMemberId);
    const value = tied.length === 1 ? tied[0]! : host && tied.includes(host) ? host : "s1";
    const label = MockPartyRoom.STYLES.find((o) => o.id === value)?.label ?? value;
    st.answer = { value, label, how, counts, ...(defaulted.length ? { defaulted } : {}) };
    this.sendSession();
  }

  /** UI-3 test hook: a hidden, timed vote over the Board's pitches (as the Director opens one). */
  mockVote(input: { seconds?: number; perPerson?: number; cardIds?: string[] }): ActionResult {
    const options = input.cardIds ?? this.board.cards.filter((c) => c.kind === "pitch" || c.kind === "merged").map((c) => c.id);
    const seconds = input.seconds ?? 90;
    const r = this.commit(startVote(this.board, { kind: "pitches", options, perPersonVotes: input.perPerson ?? 1, seconds, now: Date.now() }));
    if (r.ok) this.clock.setTimeout(() => this.commit(endVote(this.board, { now: Date.now() })), seconds * 1000 + 50);
    return r;
  }

  // ------------------------------------------------------------ UI-5 test hooks: a built game, playtests, rewinds, world toasts

  /** Set by POST /mock/parties/:id/play: a built game with two save points and a running world. */
  play?: { versions: NonNullable<Session["versions"]>; playtest?: Session["playtest"] };
  /** What the fun card sent (GET /mock/parties/:id/feedback). */
  feedback: { memberId: string; fun?: number; note?: string; tags?: string[]; more?: boolean }[] = [];

  mockPlay(): void {
    const host = this.hostMemberId;
    const friend = this.board.members.find((m) => m.id !== host)?.id ?? host;
    const now = Date.now();
    this.play = {
      versions: [
        { n: 1, tag: "bp-v1", buildId: "glow-v1", playUrl: "/play/glow--v1/", at: now - 25 * 60_000, avgFun: 3.5, notes: 2, current: false, by: host, what: "Glowing caves, Coins" },
        { n: 2, tag: "bp-v2", buildId: "glow-v2", playUrl: "/play/glow--v2/", at: now - 8 * 60_000, avgFun: 4, notes: 2, current: true, by: friend, what: "Jumps higher" },
      ],
    };
    this.board = { ...this.board, party: { ...this.board.party, phase: "play", gameSlug: "glow" } };
    this.seq += 1;
    this.broadcast("state", { v, type: "state", seq: this.seq, patch: [{ op: "replace", path: "/party", value: this.board.party }] });
    this.sendSession();
    this.broadcast("game", { v, type: "game", game: { status: "running", url: `/play/${this.roomId}`, version: "v2", gameSlug: "glow", token: "mock-token", players: this.board.members.length, restarts: 0 } });
  }

  mockReload(who: string, task: string): void {
    this.broadcast("world", { v, type: "world", reload: { event: "world.reloaded", path: "live", what: "scripts/player.gd", who, task, version: "v2+1", patch: "p1", ms: 2400 } });
  }

  /** UI-5 "Say more": the next chat line is the note; everyone answered ends the feedback (no sprint in the mock). */
  sayMore(memberId: string, text: string): boolean {
    const f = this.play?.playtest?.stage === "feedback" ? this.feedback.find((x) => x.memberId === memberId && x.more) : undefined;
    if (!f || !this.play?.playtest) return false;
    f.more = undefined;
    delete f.more;
    f.note = text.slice(0, 500);
    this.say(memberId, "Shared. Thanks for playtesting!");
    const done = this.board.members.every((m) => this.feedback.some((x) => x.memberId === m.id && !x.more));
    this.play.playtest = { ...this.play.playtest, stage: done ? "proposed" : "feedback", responses: this.board.members.map((m) => ({ memberId: m.id, done: this.feedback.some((x) => x.memberId === m.id && !x.more) })) };
    this.sendSession();
    return true;
  }

  playMessage(client: Client, memberId: string, msg: Extract<ClientMessage, { type: "playtest" | "playtest-start" | "playtest-end" | "rollback" }>): void {
    const p = this.play!;
    const tell = (text: string) => client.send("notice", { v, type: "notice", level: "warn", code: "not-allowed", text });
    const responses = () => this.board.members.map((m) => ({ memberId: m.id, done: this.feedback.some((f) => f.memberId === m.id && !f.more) }));
    if (msg.type === "playtest-start") {
      if (memberId !== this.hostMemberId) return tell("Only the host (or the leader) can start a playtest.");
      const n = Math.max(...p.versions.map((x) => x.n)) + 1;
      p.versions = [...p.versions.map((x) => ({ ...x, current: false })), { n, tag: `bp-v${n}`, buildId: `glow-v${n}`, playUrl: `/play/glow--v${n}/`, at: Date.now(), notes: 0, current: true, by: memberId }];
      this.feedback = [];
      p.playtest = { stage: "playing", version: n, playUrl: `/play/glow--v${n}/`, endsAt: Date.now() + (msg.minutes ?? 5) * 60_000, responses: responses() };
    } else if (msg.type === "playtest-end") {
      if (p.playtest?.stage !== "playing") return tell("No playtest is being played right now.");
      p.playtest = { ...p.playtest, stage: "feedback", endsAt: Date.now() + 180_000 };
    } else if (msg.type === "playtest") {
      this.feedback.push({ memberId, ...(msg.fun ? { fun: msg.fun } : {}), ...(msg.note ? { note: msg.note } : {}), ...(msg.tags ? { tags: msg.tags } : {}), ...(msg.more ? { more: true } : {}) });
      if (msg.more) this.say(memberId, "One thing to change?");
      else this.say(memberId, "Thanks! Your feedback is in.");
      if (p.playtest) p.playtest = { ...p.playtest, responses: responses() };
    } else {
      if (memberId !== this.hostMemberId) return tell("Only the host can roll the game back.");
      if (!p.versions.some((x) => x.n === msg.version)) return tell(`There is no version ${msg.version}.`);
      p.versions = p.versions.map((x) => ({ ...x, current: x.n === msg.version }));
      for (const m of this.board.members) this.say(m.id, `The host rolled the game back to version ${msg.version}.`);
    }
    this.sendSession();
  }

  /** T-51b test hook: two lanes clash (the host's lane and the newest friend's), as the real server's card. */
  conflicts: ConflictCard[] = [];
  mockConflict(): ConflictCard {
    const [a, b] = [this.board.members[0]!, this.board.members.at(-1)!];
    const c: ConflictCard = {
      id: `conflict-${this.conflicts.length + 1}`,
      text: `${b.name} wants "Slower hero", ${a.name} wants "Faster hero". Both change scripts/player.gd.`,
      files: ["scripts/player.gd"],
      sides: [
        { pick: "change", ownerId: b.id, name: b.name, title: "Slower hero", taskId: "T-slow", lines: "const SPEED := 120.0" },
        { pick: "live", ownerId: a.id, name: a.name, title: "Faster hero", taskId: "T-fast", lines: "const SPEED := 300.0" },
      ],
      before: "const SPEED := 200.0",
      options: [
        { pick: "change", label: `"Slower hero" (${b.name})` },
        { pick: "live", label: `"Faster hero" (${a.name})` },
      ],
      recommended: "live",
      recommendedWhy: "players already have it and it passed the checks",
      stage: "asking-owners",
      deadlineAt: Date.now() + 180_000,
      waitingFor: [a.id, b.id],
      answered: [],
    };
    this.conflicts.push(c);
    this.sendSession();
    for (const m of [a, b]) this.sendTo(m.id, "buddy-say", { v, type: "buddy-say", memberId: m.id, buddyName: m.buddy.name, text: `"Slower hero" and "Faster hero" both change scripts/player.gd. Which version should the game keep: yours, theirs, or either?` });
    return c;
  }

  /** Owners answer; both answered: the first non-"either" pick is kept (the real rules are in server/mergequeue). */
  private conflictPicks = new Map<string, string>();
  answerConflict(client: Client, memberId: string, msg: { type: "conflict-pick"; cardId: string; pick: string } | { type: "conflict-undo"; decisionId: string }) {
    const tell = (text: string) => client.send("notice", { v, type: "notice", level: "warn", code: "not-allowed", text });
    if (msg.type === "conflict-undo") {
      const c = this.conflicts.find((x) => x.decided?.decisionId === msg.decisionId);
      if (!c || !c.decided?.undoable) return tell("This was decided by the friends, so it has no undo.");
      c.stage = "undone";
      return this.sendSession();
    }
    const c = this.conflicts.find((x) => x.id === msg.cardId);
    if (!c || c.decided || !c.waitingFor.includes(memberId)) return tell("The two owners pick first.");
    c.waitingFor = c.waitingFor.filter((m) => m !== memberId);
    c.answered = [...c.answered, memberId];
    this.conflictPicks.set(`${c.id}:${memberId}`, msg.pick);
    if (c.waitingFor.length === 0) {
      const picks = c.answered.map((m) => this.conflictPicks.get(`${c.id}:${m}`)).filter((p) => p && p !== "either");
      const pick = (picks[0] ?? c.recommended) as ConflictCard["recommended"];
      c.stage = "decided";
      c.decided = { pick, by: "owners", why: "both owners picked it", decisionId: `decision-${c.id}`, undoable: false };
      c.answered = [];
    }
    this.sendSession();
  }

  /** Test hook: add a card as if a buddy had posted it. */
  mockCard(input: { authorId?: string; title: string; oneLine?: string; refs?: string[] }): ActionResult {
    return this.commit(
      addCard(this.board, {
        authorId: input.authorId ?? this.hostMemberId,
        kind: "pitch",
        title: input.title,
        oneLine: input.oneLine ?? input.title,
        refs: input.refs ?? [],
      }),
    );
  }

  /** UI-8: a card from the asset browser (an asset pin or a change idea). */
  libraryCard(memberId: string, card: { kind: "asset" | "idea"; title: string; oneLine: string; links: CardLink[]; imageUrl?: string }): { ok: true; cardId: string } | { ok: false; error: string } {
    const r = this.commit(addCard(this.board, { authorId: memberId, ...card, refs: [] }));
    if (!r.ok) return { ok: false, error: r.error.message };
    const e = r.events.find((x) => x.type === "card-added") as { cardId: string } | undefined;
    return { ok: true, cardId: e!.cardId };
  }

  /** UI-8: with a game, a change goes the call-out way (the buddy asks to confirm, then a task). */
  libraryTask(memberId: string, text: string, label: string): void {
    this.callout(memberId, { text, chips: [], label });
  }

  mockSeed(): void {
    const next = seedDemo(this.board);
    this.commit({ ok: true, state: next, events: [] });
  }
}

/**
 * UI-3: stand-in style frames for the mock (the real ones are the Art
 * Director's renders of the game, T-25): one cave scene in three looks.
 */
export function styleFrame(id: string): string | undefined {
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="320" height="240">`;
  if (id === "s1") {
    const px = (x: number, y: number, c: string) => `<rect x="${x}" y="${y}" width="16" height="16" fill="${c}"/>`;
    let tiles = "";
    for (let x = 0; x < 320; x += 16) tiles += px(x, 208, "#1B2A5C") + px(x, 224, "#14204A");
    for (const [x, h] of [[48, 3], [112, 5], [208, 4], [272, 2]] as const) {
      for (let i = 0; i < h; i++) tiles += px(x + 8, 192 - i * 16, "#C9F7E6");
      tiles += px(x - 8, 176 - h * 16, "#7CF5C8") + px(x + 8, 176 - h * 16, "#7CF5C8") + px(x + 24, 176 - h * 16, "#7CF5C8");
    }
    return `${head}<rect width="320" height="240" fill="#0B1026"/>${tiles}${px(152, 176, "#FFB703")}${px(152, 160, "#FFB703")}</svg>`;
  }
  if (id === "s2") {
    return `${head}<rect width="320" height="240" fill="#EDE3CF"/><g fill="none" stroke="#1C1C1C" stroke-width="2.5" stroke-linecap="round">
<path d="M0 200 C60 185 120 215 180 198 S280 190 320 205"/><path d="M20 60 C80 20 240 20 300 60"/><path d="M70 198 V140"/><path d="M40 140 C50 110 90 110 100 140 Z"/>
<path d="M210 198 V120"/><path d="M175 122 C190 85 230 85 245 122 Z"/><path d="M150 198 l8 -22 l8 22"/></g>
<circle cx="70" cy="128" r="9" fill="#39D98A"/><circle cx="210" cy="108" r="11" fill="#39D98A"/></svg>`;
  }
  if (id === "s3") {
    return `${head}<rect width="320" height="240" fill="#8D99AE"/><path d="M0 190 H320 V240 H0Z" fill="#2B2D42"/>
<g stroke="#2B2D42" stroke-width="4"><rect x="60" y="120" width="20" height="70" rx="6" fill="#EDF2F4"/><ellipse cx="70" cy="120" rx="40" ry="22" fill="#EF233C"/>
<rect x="200" y="100" width="24" height="90" rx="6" fill="#EDF2F4"/><ellipse cx="212" cy="100" rx="48" ry="26" fill="#EF233C"/><rect x="140" y="150" width="28" height="40" rx="8" fill="#FFB703"/></g></svg>`;
  }
  return undefined;
}

function buddyNameFor(name: string): string {
  const names = ["Pip", "Moss", "Bolt", "Juno", "Fizz", "Nova"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return names[h % names.length]!;
}

export interface MockServer {
  url: string;
  close(): Promise<void>;
}

export async function startMockServer(port = 2567): Promise<MockServer> {
  const server = new Server({
    transport: new WebSocketTransport(),
    greet: false,
    express: (app) => {
      app.use((req, res, next) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
        if (req.method === "OPTIONS") return void res.sendStatus(204);
        next();
      });
      app.use((req, _res, next) => {
        if (req.method !== "POST") return next();
        let body = "";
        req.on("data", (c: Buffer) => (body += c.toString()));
        req.on("end", () => {
          try {
            (req as unknown as { body: unknown }).body = body ? JSON.parse(body) : {};
          } catch {
            (req as unknown as { body: unknown }).body = {};
          }
          next();
        });
      });
      app.get("/health", (_req, res) => void res.json({ ok: true, mock: true }));
      app.post("/parties", async (req, res) => {
        const body = (req as unknown as { body: { hostName?: string } }).body;
        const partyId = `p${randomBytes(4).toString("hex")}`;
        const hostName = (body.hostName ?? "Host").toString().trim().slice(0, 40) || "Host";
        const party = { inviteToken: token(), hostToken: token(), hostName };
        await matchMaker.createRoom("party", { partyId, ...party });
        const room = matchMaker.getLocalRoomById(partyId) as MockPartyRoom;
        parties.set(partyId, { room, ...party });
        invites.set(party.inviteToken, partyId);
        const origin = `${req.protocol}://${req.get("host")}`;
        res.status(201).json({
          partyId,
          inviteUrl: `${origin}/join/${party.inviteToken}`,
          inviteToken: party.inviteToken,
          hostToken: party.hostToken,
          hostMemberId: room.hostMemberId,
          maxMembers: MAX_MEMBERS,
        });
      });
      app.get("/invite/:token", (req, res) => {
        const partyId = invites.get(req.params.token!);
        const party = partyId ? parties.get(partyId) : undefined;
        if (!party) return void res.status(404).json({ error: "unknown invite" });
        const b = party.room.board;
        res.json({
          partyId,
          roomName: "party",
          hostName: party.hostName,
          phase: b.party.phase,
          mode: b.party.mode,
          members: b.members.length,
          maxMembers: MAX_MEMBERS,
          full: b.members.length >= MAX_MEMBERS,
        });
      });
      // UI-2: room codes (the real routes: server/app/src/server.ts).
      app.post("/parties/:id/code", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "no such party" });
        const auth = (req.get("authorization") ?? "").replace(/^Bearer /, "");
        const host = auth === party.hostToken;
        if (!host && !party.room.memberTokens.has(auth)) return void res.status(401).json({ error: "member or host token required" });
        if (host && req.body?.enable === true) codesOff.delete(req.params.id!);
        if (codesOff.has(req.params.id!)) return void res.status(404).json({ error: "room code is off", code: null, off: true });
        let code = [...codes].find(([, id]) => id === req.params.id)?.[0];
        if (!code && !host) return void res.status(404).json({ error: "no room code yet", code: null, off: false });
        if (!code) {
          // The oldest code makes room when every word is taken (a test run opens many parties).
          code = CODE_WORDS.find((w) => !codes.has(w)) ?? codes.keys().next().value!;
          codes.delete(code);
          codes.set(code, req.params.id!);
        }
        res.json({ code, off: false });
      });
      app.delete("/parties/:id/code", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party || (req.get("authorization") ?? "") !== `Bearer ${party.hostToken}`) return void res.status(403).json({ error: "host token required" });
        for (const [c, id] of codes) if (id === req.params.id) codes.delete(c);
        codesOff.add(req.params.id!);
        res.status(204).end();
      });
      app.get("/code/:code", (req, res) => {
        const code = req.params.code!.replace(/[\s-]/g, "").toUpperCase();
        if (!/^[A-Z]{4}$/.test(code)) return void res.status(400).json({ error: "a room code is 4 letters" });
        const partyId = codes.get(code);
        const party = partyId ? parties.get(partyId) : undefined;
        if (!party) return void res.status(404).json({ error: "no party with that code" });
        const b = party.room.board;
        res.json({ partyId, inviteToken: party.inviteToken, hostName: party.hostName, members: b.members.length, maxMembers: MAX_MEMBERS, full: b.members.length >= MAX_MEMBERS });
      });
      app.post("/parties/:id/callouts", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "no such party" });
        const auth = (req.get("authorization") ?? "").replace(/^Bearer /, "");
        const memberId = auth === party.room.hostToken ? party.room.hostMemberId : party.room.memberTokens.get(auth);
        if (!memberId) return void res.status(403).json({ error: "member token required" });
        const body = CalloutRequest.safeParse((req as unknown as { body: unknown }).body);
        if (!body.success) return void res.status(400).json({ error: body.error.message });
        const origin = `${req.protocol}://${req.get("host")}`;
        let url: string | undefined;
        const m = body.data.screenshot ? /^data:image\/(?:jpeg|png);base64,(.+)$/.exec(body.data.screenshot) : null;
        const c = party.room.callout(memberId, body.data);
        if (m) {
          shots.set(c.id, Buffer.from(m[1]!, "base64"));
          url = `${origin}/mock-shots/${c.id}`;
          c.screenshotUrl = url;
          party.room.sendSession();
        }
        res.status(202).json({ callout: c });
      });
      // UI-8: the asset browser (the real routes: server/app/src/library.ts).
      mountMockLibrary(app as never, (id) => parties.get(id)?.room);
      app.get("/mock-shots/:id", (req, res) => {
        const b = shots.get(req.params.id!);
        if (!b) return void res.status(404).end();
        res.type(b[0] === 0x89 ? "image/png" : "image/jpeg").send(b);
      });
      app.post("/mock/parties/:id/cards", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        const r = party.room.mockCard((req as unknown as { body: { title: string } }).body);
        if (!r.ok) return void res.status(400).json({ error: r.error.message });
        res.status(201).json({ ok: true });
      });
      app.post("/mock/parties/:id/approval", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        party.room.approval = true;
        // UI-4: the plan waits for the ready-check again (the demo seed approved it).
        // Every task is back to todo: a fresh plan to build.
        const b = party.room.board;
        const tasks = b.tasks.map(({ gate: _gate, ...t }) => ({ ...t, status: "todo" as const }));
        party.room.commit({ ok: true, state: { ...b, tasks, party: { ...b.party, planApproved: false, ready: [] } }, events: [] });
        party.room.sendSession();
        res.json({ ok: true });
      });
      app.post("/mock/parties/:id/build-step", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        party.room.buildStep();
        res.json({ ok: true, step: party.room.buildSteps });
      });
      app.post("/mock/parties/:id/conflict", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        res.json({ ok: true, card: party.room.mockConflict() });
      });
      app.post("/mock/parties/:id/vote", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        const r = party.room.mockVote((req as unknown as { body: { seconds?: number; perPerson?: number; cardIds?: string[] } }).body);
        if (!r.ok) return void res.status(400).json({ error: r.error.message });
        res.json({ ok: true, vote: party.room.board.vote });
      });
      app.post("/mock/parties/:id/style", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        party.room.mockStyle(`http://localhost:${port}`, (req as unknown as { body: { seconds?: number } }).body.seconds);
        res.json({ ok: true });
      });
      app.get("/mock-frames/:id.svg", (req, res) => {
        const svg = styleFrame(String(req.params.id));
        if (!svg) return void res.status(404).end();
        res.type("image/svg+xml").send(svg);
      });
      // UI-5: a built game with save points and a running world; a world toast; what the fun card sent.
      app.post("/mock/parties/:id/play", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        party.room.mockPlay();
        res.json({ ok: true });
      });
      app.post("/mock/parties/:id/reload", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        const body = (req as unknown as { body: { who?: string; task?: string } }).body;
        party.room.mockReload(String(body.who ?? "Ana"), String(body.task ?? "jumps higher"));
        res.json({ ok: true });
      });
      app.get("/mock/parties/:id/feedback", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        res.json({ feedback: party.room.feedback, versions: party.room.play?.versions ?? [] });
      });
      app.post("/mock/parties/:id/seed", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        party.room.mockSeed();
        res.json({ ok: true });
      });
    },
  });
  server.define("party", MockPartyRoom);
  await server.listen(port);
  const address = (server.transport as unknown as { server: { address(): AddressInfo } }).server.address();
  return {
    url: `http://localhost:${address.port}`,
    close: async () => {
      parties.clear();
      invites.clear();
      codes.clear();
      await server.gracefullyShutdown(false);
    },
  };
}
