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
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { matchMaker, Room, Server, type Client } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { addCard, addTask, applyClientMessage, join, setConnected, type ActionResult } from "@buildparty/board";
import { CalloutRequest, PROTOCOL_VERSION, parseClientMessage, type BoardState, type Callout, type ConflictCard, type JsonPatchOp } from "@buildparty/protocol";
import { hostOnly, seedDemo } from "./demo";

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
    client.send("state", { v, type: "state", seq: this.seq, full: this.board });
  }

  async onDrop(client: Client) {
    this.connection(this.memberOf(client));
    try {
      await this.allowReconnection(client, 60);
    } catch {
      /* gave up */
    }
  }

  onReconnect(client: Client) {
    this.welcome(client, this.memberOf(client));
    this.connection(this.memberOf(client));
    client.send("state", { v, type: "state", seq: this.seq, full: this.board });
  }

  onLeave(client: Client) {
    this.connection(this.memberOf(client), client);
  }

  welcome(client: Client, memberId: string) {
    let memberToken = [...this.memberTokens].find(([, id]) => id === memberId)?.[0];
    if (!memberToken) {
      memberToken = token();
      this.memberTokens.set(memberToken, memberId);
    }
    client.send("welcome", { v, type: "welcome", partyId: this.roomId, memberId, memberToken, maxMembers: MAX_MEMBERS });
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

  /** Accepts a Board result: sends the patch to everyone (but `except`). */
  commit(r: ActionResult, except?: Client): ActionResult {
    if (!r.ok) return r;
    const patch = diff(this.board, r.state);
    this.board = r.state;
    if (patch.length === 0) return r;
    this.seq += 1;
    this.broadcast("state", { v, type: "state", seq: this.seq, patch }, except ? { except } : undefined);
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
      return this.buddy(memberId, msg.text);
    }
    if (msg.type === "playtest") {
      client.send("notice", { v, type: "notice", level: "info", code: "noted", text: "Thanks, noted for the next build." });
      return;
    }
    if (msg.type === "join") return;
    if (msg.type === "conflict-pick" || msg.type === "conflict-undo") return this.answerConflict(client, memberId, msg);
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
    const stage = this.approval ? "approval" : this.stage;
    const plan = this.approval ? { plan: { revision: 1, approvals: [], rejections: [], rule: "majority" as const } } : {};
    this.broadcast("session", { v, type: "session", session: { stage, ...plan, callouts: this.callouts, ...(this.conflicts.length ? { conflicts: this.conflicts } : {}) } });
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

  mockSeed(): void {
    const next = seedDemo(this.board);
    this.commit({ ok: true, state: next, events: [] });
  }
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
