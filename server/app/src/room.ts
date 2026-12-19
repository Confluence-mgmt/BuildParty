/**
 * PartyRoom (T-10): one Colyseus room per party; roomId = partyId.
 *
 * Wire format (T-11 matches it):
 * - client to server: `room.send(msg.type, msg)` with a protocol ClientMessage.
 * - server to client: `client.send(msg.type, msg)` for protocol `state`
 *   (full on join or reconnect, then JSON patches with seq), `buddy-say` and
 *   `notice`, plus one `welcome` per join (protocol WelcomeMsg).
 * - join options: a protocol JoinMsg with exactly one credential: `inviteToken`
 *   (a new guest), `hostToken`, or `memberToken` (rejoin as the same member,
 *   also after a server restart). A short drop reconnects with Colyseus's own
 *   reconnection token (`client.reconnect`) and keeps the same session.
 */
import { matchMaker, Room, ServerError, type Client } from "@colyseus/core";
import { ClientMessage, JoinMsg, PROTOCOL_VERSION, type BoardState, type CalloutRequest, type SessionMsg, type WelcomeMsg } from "@buildparty/protocol";
import { boardView, MAX_MEMBERS, openVote, sessionView, type ActionResult, type BoardError, type BoardEvent } from "@buildparty/board";
import type { Store } from "./db.ts";
import { hashToken, newToken } from "./db.ts";
import { Party, randomId, type ApplyOutcome, type ServerActionName } from "./party.ts";
import { diff } from "./patch.ts";
import { signShotUrl } from "./shots.ts";
import { withPlayTicket } from "../../gallery/src/access.ts";
import { WORLD_TICKET_TTL_SECONDS, type TicketUse } from "../../auth/src/ticket.ts";
import { RateLimiter } from "./ratelimit.ts";
import type { BuddyGateway, BuddyGatewayFactory, CalloutResult } from "./buddy.ts";
import { gameMessage, type GameManager, type GameView } from "./game.ts";

/** T-41: refused messages a connection may send (burst, then per second) before it is closed with FLOOD_CLOSE [guess]. */
export const FLOOD = { perSecond: 2, burst: 40 };
export const FLOOD_CLOSE = 4429;

export interface RoomDeps {
  store: Store;
  snapshotEvery: number;
  reconnectSeconds: number;
  buddies: BuddyGatewayFactory;
  /** Per member: Board messages per second and burst. */
  rate: { perSecond: number; burst: number };
  /** Per member: chat-to-buddy messages per second and burst (model calls cost money). */
  chatRate: { perSecond: number; burst: number };
  /** Joins per member (token joins) or one bucket per party (valid invite joins). */
  joinRate: { perSecond: number; burst: number };
  /** T-22: the party's game world (undefined = game servers off). */
  games?: GameManager;
  /** T-22: the world started by join-world when the party has no gameSlug yet. */
  defaultWorld?: string;
  /** T-26: the web page of the party's own game build, when it has one (LiveWorlds.webPath). */
  gameWeb?: (partyId: string) => string | undefined;
  /** T-32a: the server's public origin (absolute play links on it get the member's ticket). */
  publicUrl?: string;
  /** T-38: why a game has no live world (a Roblox game), or undefined when it can have one. */
  noLiveWorld?: (gameSlug: string) => string | undefined;
}

/** Set once by `createPartyServer` before any room is created (single process). */
let deps: RoomDeps | undefined;

/**
 * Rooms are created only by the server itself (`ensureRoom`), never through
 * Colyseus's public matchmake routes: those run onCreate before any auth.
 */
const INTERNAL = newToken();
export function internalCreateOptions(partyId: string): { partyId: string; internal: string } {
  return { partyId, internal: INTERNAL };
}
export function setRoomDeps(d: RoomDeps | undefined): void {
  deps = d;
}

/** Connections (tabs) per member, and per room; people are capped by the Board (MAX_MEMBERS). */
export const MAX_TABS_PER_MEMBER = 2;
export const MAX_CONNECTIONS = MAX_MEMBERS * MAX_TABS_PER_MEMBER;

interface AuthResult {
  memberId?: string;
  /** The member token the client joined with; reused instead of issuing a new one. */
  memberToken?: string;
  /** For a new guest: name and buddy to add with Board `join`. */
  guest?: { name: string; buddy?: { name: string; voice?: string } };
}

function errorText(e: BoardError): string {
  return e.message.length > 4000 ? e.message.slice(0, 4000) : e.message;
}

export class PartyRoom extends Room {
  maxClients = MAX_CONNECTIONS;
  autoDispose = false;

  party!: Party;
  private d!: RoomDeps;
  private gateway!: BuddyGateway;
  private seq = 0;
  private memberOf = new Map<string, string>(); // sessionId -> memberId
  /** Sessions that dropped and may still reconnect: not counted as live. */
  private dropped = new Map<string, { at: number; reject: () => void }>();
  // Buckets are kept after a member leaves, so leaving and rejoining does not refill them.
  private limiter!: RateLimiter;
  private chatLimiter!: RateLimiter;
  private joinLimiter!: RateLimiter;
  /** T-41: per connection (a member's tabs share the member limit, each tab also has its own). */
  private connLimiter!: RateLimiter;
  /** T-41: messages refused per connection; a connection that keeps flooding past this is closed (4429). */
  private floodLimiter!: RateLimiter;
  /** T-41: connections closed for flooding: no reconnection window. */
  private flooded = new Set<string>();
  /** Board events waiting to go to the gateway (after the action that made them returns). */
  private pendingEvents: BoardEvent[] = [];
  private flushScheduled = false;
  private eventChain: Promise<unknown> = Promise.resolve();
  private offGame?: () => void;
  /** T-32a: the member token each connection holds (marked active in the store, so it is never evicted). */
  private tokenOf = new Map<string, string>();
  /** T-32a: the /play ticket per token, kept until under an hour is left (the world frame keeps its URL). */
  private ticketOf = new Map<string, { ticket: string; expiresAt: number }>();
  /** T-32a: sessions whose token was revoked: never given a reconnection window. */
  private revokedSessions = new Set<string>();
  private offRevoke?: () => void;

  onCreate(options: { partyId?: unknown; internal?: unknown }): void {
    if (!deps) throw new Error("PartyRoom deps are not set");
    if (options?.internal !== INTERNAL || typeof options.partyId !== "string") throw new ServerError(403, "parties are created over HTTP");
    if (matchMaker.getLocalRoomById(options.partyId)) throw new ServerError(409, "party room already open");
    this.d = deps;
    const party = Party.restore(this.d.store, options.partyId, this.d.snapshotEvery);
    if (!party) throw new ServerError(404, `no party ${options.partyId}`);
    if (party.replayErrors.length) {
      console.warn(`[party ${party.id}] ${party.replayErrors.length} event(s) did not replay`, party.replayErrors);
    }
    this.party = party;
    this.roomId = party.id;
    // Private: join only by id (joinById), never through join/joinOrCreate matchmaking.
    void this.setPrivate(true);
    this.limiter = new RateLimiter(this.d.rate.perSecond, this.d.rate.burst);
    this.chatLimiter = new RateLimiter(this.d.chatRate.perSecond, this.d.chatRate.burst);
    this.joinLimiter = new RateLimiter(this.d.joinRate.perSecond, this.d.joinRate.burst);
    this.connLimiter = new RateLimiter(this.d.rate.perSecond, this.d.rate.burst);
    this.floodLimiter = new RateLimiter(FLOOD.perSecond, FLOOD.burst);
    this.gateway = this.d.buddies(party.id);
    this.gateway.attach({
      partyId: party.id,
      board: () => structuredClone(this.party.state),
      say: (memberId, text, choices) => this.buddySay(memberId, text, choices),
      act: (action, input) => this.act(action, input),
      notice: (memberId, level, text, code) => this.noticeTo(memberId, level, text, code),
      sessionChanged: () => this.broadcastSession(),
    });
    this.onMessage("*", (client: Client, type: string | number, message: unknown) => this.handle(client, type, message));
    // T-32a: a device revoked in "My devices" (or evicted) drops its live connections.
    this.offRevoke = this.d.store.onRevoke((partyId, hashes) => {
      if (partyId !== this.party.id) return;
      const gone = new Set(hashes);
      for (const [sid, t] of this.tokenOf) {
        if (!gone.has(hashToken(t))) continue;
        this.dropTickets(t);
        this.revokedSessions.add(sid);
        // A dropped session waiting to reconnect loses that chance.
        this.dropped.get(sid)?.reject();
      }
      for (const c of this.clients) if (this.revokedSessions.has(c.sessionId)) c.leave(4401, "signed out on this device");
    });
    this.offGame = this.d.games?.onChange((v) => {
      if (v.partyId === this.party.id) for (const c of this.clients) this.sendGameView(c, v);
    });
  }

  onAuth(_client: Client, options: unknown): AuthResult {
    const opts = (options ?? {}) as Record<string, unknown>;
    const parsed = JoinMsg.safeParse({ ...opts, v: opts.v ?? PROTOCOL_VERSION, type: "join" });
    const creds = ["inviteToken", "hostToken", "memberToken"].filter((k) => typeof opts[k] === "string" && opts[k] !== "");
    if (creds.length !== 1) throw new ServerError(400, "join with exactly one of inviteToken, hostToken or memberToken");
    const { store } = this.d;
    if (typeof opts.memberToken === "string") {
      const memberId = store.memberForToken(this.party.id, opts.memberToken);
      if (!memberId || !this.party.state.members.some((m) => m.id === memberId)) throw new ServerError(401, "unknown member token");
      this.checkJoin(memberId);
      return { memberId, memberToken: opts.memberToken };
    }
    if (typeof opts.hostToken === "string") {
      if (!store.isHostToken(this.party.id, opts.hostToken)) throw new ServerError(401, "wrong host token");
      this.checkJoin(this.party.state.party.hostId);
      return { memberId: this.party.state.party.hostId };
    }
    const check = store.checkInvite(opts.inviteToken as string);
    if (!check.ok) throw new ServerError(check.reason === "unknown" ? 401 : 410, `invite ${check.reason}`);
    if (check.partyId !== this.party.id) throw new ServerError(401, "invite is for another party");
    // Taken only for a valid invite, so bad guesses cannot drain it. One bucket for all invite joins of this party: Colyseus takes the client
    // address from spoofable proxy headers, so a per-address key could be dodged.
    // Bounded anyway: a party holds at most MAX_MEMBERS people.
    if (!this.joinLimiter.take("invite")) throw new ServerError(429, "too many joins, wait a moment");
    if (!parsed.success) throw new ServerError(400, "join needs a name (1 to 200 characters)");
    if (this.party.state.members.length >= MAX_MEMBERS) throw new ServerError(403, `party is full (${MAX_MEMBERS} people)`);
    return { guest: { name: parsed.data.name, buddy: parsed.data.buddy } };
  }

  onJoin(client: Client, _options: unknown, auth: AuthResult): void {
    let memberId = auth.memberId;
    if (!memberId && auth.guest) {
      memberId = randomId("m", 10);
      const r = this.party.apply("join", { id: memberId, name: auth.guest.name, ...(auth.guest.buddy ? { buddy: auth.guest.buddy } : {}) });
      if (!r.ok) throw new ServerError(r.error.code === "party-full" ? 403 : 400, errorText(r.error));
      this.publish(r);
    }
    if (!memberId) throw new ServerError(400, "no member");
    this.memberOf.set(client.sessionId, memberId);
    let memberToken = auth.memberToken;
    if (!memberToken) {
      memberToken = newToken();
      this.d.store.createMemberToken(this.party.id, memberId, memberToken);
    }
    this.tokenOf.set(client.sessionId, memberToken);
    this.d.store.markActive(memberToken, true);
    const welcome: WelcomeMsg = { v: PROTOCOL_VERSION, type: "welcome", partyId: this.party.id, memberId, memberToken, maxMembers: MAX_MEMBERS };
    client.send("welcome", welcome);
    this.publish(this.party.setConnected(memberId, true));
    this.sendFull(client);
    this.sendSession(client);
    this.sendGame(client);
    void Promise.resolve(this.gateway.onMemberJoined(memberId)).catch((e) => console.error("buddy onMemberJoined", e));
  }

  async onDrop(client: Client): Promise<void> {
    const memberId = this.memberOf.get(client.sessionId);
    if (memberId && !this.otherConnection(client.sessionId, memberId)) this.publish(this.party.setConnected(memberId, false));
    // T-32a: a revoked token gets no reconnection window (a 4401 kick is not consented, so it lands here).
    if (!this.tokenStillValid(client.sessionId) || this.flooded.has(client.sessionId)) return;
    const wait = this.allowReconnection(client, this.d.reconnectSeconds);
    // A plain rejected Promise (room closing, join never finished) has no .reject: nothing to evict.
    if (typeof (wait as { reject?: unknown }).reject === "function") {
      this.dropped.set(client.sessionId, { at: Date.now(), reject: () => wait.reject(new Error("replaced by a new tab")) });
    }
    try {
      await wait;
    } catch {
      /* timed out or replaced: onLeave follows */
    }
  }

  onReconnect(client: Client): void {
    this.dropped.delete(client.sessionId);
    // T-32a: reconnecting skips onAuth, so check the session's token is still live.
    if (!this.tokenStillValid(client.sessionId)) {
      client.leave(4401, "signed out on this device");
      return;
    }
    const memberId = this.memberOf.get(client.sessionId);
    if (memberId) this.publish(this.party.setConnected(memberId, true));
    this.sendFull(client);
    this.sendSession(client);
    this.sendGame(client);
  }

  onLeave(client: Client): void {
    const token = this.tokenOf.get(client.sessionId);
    if (token !== undefined) {
      this.tokenOf.delete(client.sessionId);
      this.d.store.markActive(token, false);
      if (![...this.tokenOf.values()].includes(token)) this.dropTickets(token);
    }
    const memberId = this.memberOf.get(client.sessionId);
    this.memberOf.delete(client.sessionId);
    this.dropped.delete(client.sessionId);
    this.revokedSessions.delete(client.sessionId);
    this.flooded.delete(client.sessionId);
    this.connLimiter.forget(client.sessionId);
    this.floodLimiter.forget(client.sessionId);
    if (!memberId) return;
    if (!this.otherConnection(client.sessionId, memberId)) this.publish(this.party.setConnected(memberId, false));
  }

  async onDispose(): Promise<void> {
    await this.eventChain.catch(() => undefined);
    this.offGame?.();
    this.offRevoke?.();
    for (const t of this.tokenOf.values()) this.d.store.markActive(t, false);
    this.tokenOf.clear();
    this.ticketOf.clear();
    await this.gateway?.close?.();
  }

  /** Resolves once every queued Board event has been handled by the gateway (tests). */
  async settled(): Promise<void> {
    for (;;) {
      const c = this.eventChain;
      await new Promise((r) => setImmediate(r));
      await c.catch(() => undefined);
      if (c === this.eventChain && !this.flushScheduled && this.pendingEvents.length === 0) return;
    }
  }

  /** T-21: a member's call-out goes to the party's agents (undefined when they take none). */
  callout(memberId: string, req: CalloutRequest): Promise<CalloutResult> | undefined {
    if (!this.party.state.members.some((m) => m.id === memberId)) return Promise.resolve({ ok: false, code: "unknown-member", note: "you are not in this party" });
    return this.gateway.onCallout?.(memberId, req);
  }

  /** Runs a Board action for an agent (Director, buddy). Accepted changes are saved and broadcast. */
  act(action: ServerActionName, input: unknown): ActionResult {
    const r = this.party.apply(action, input);
    this.publish(r);
    const { before: _b, ...result } = r;
    return result;
  }

  /** A live (not dropped) connection of this member other than `sessionId`. */
  private otherConnection(sessionId: string, memberId: string): boolean {
    for (const [sid, mid] of this.memberOf) if (sid !== sessionId && mid === memberId && !this.dropped.has(sid)) return true;
    return false;
  }

  /**
   * Token joins: per-member join rate and at most MAX_TABS_PER_MEMBER live
   * sessions. A dropped session (e.g. a page reload) waiting to reconnect gives
   * its seat to the new join: the oldest one is ended. This runs in onAuth, so
   * if the new socket then fails the dropped tab is lost anyway (rare: that
   * person is reconnecting at that moment).
   */
  private checkJoin(memberId: string): void {
    if (!this.joinLimiter.take(`m:${memberId}`)) throw new ServerError(429, "too many joins, wait a moment");
    const live: string[] = [];
    const waiting: [string, { at: number; reject: () => void }][] = [];
    for (const [sid, mid] of this.memberOf) {
      if (mid !== memberId) continue;
      const d = this.dropped.get(sid);
      if (d) waiting.push([sid, d]);
      else live.push(sid);
    }
    if (live.length >= MAX_TABS_PER_MEMBER) throw new ServerError(403, `at most ${MAX_TABS_PER_MEMBER} tabs per person`);
    waiting.sort((a, b) => a[1].at - b[1].at);
    while (live.length + waiting.length >= MAX_TABS_PER_MEMBER && waiting.length) {
      const [sid, d] = waiting.shift()!;
      this.dropped.delete(sid);
      this.memberOf.delete(sid);
      d.reject();
    }
  }

  /** T-41: a refused message: a notice while the flood allowance lasts, then the connection is closed. */
  private overLimit(client: Client): void {
    if (this.flooded.has(client.sessionId)) return;
    if (this.floodLimiter.take(client.sessionId)) return this.notice(client, "warn", "slow down: too many messages", "rate-limited");
    this.flooded.add(client.sessionId);
    client.leave(FLOOD_CLOSE, "too many messages");
  }

  private notice(client: Client, level: "info" | "warn" | "error", text: string, code?: string): void {
    client.send("notice", { v: PROTOCOL_VERSION, type: "notice", level, text: text.slice(0, 4000) || "error", ...(code ? { code } : {}) });
  }

  private handle(client: Client, type: string | number, message: unknown): void {
    const memberId = this.memberOf.get(client.sessionId);
    if (!memberId) return;
    // T-41: per connection first: a connection that keeps going past its own limit is closed.
    if (!this.connLimiter.take(client.sessionId)) return this.overLimit(client);
    // The member's shared limit (several tabs): refused with a notice (at most the flood allowance), never closed,
    // so one flooding tab cannot get the member's other tab closed.
    if (!this.limiter.take(memberId)) {
      if (this.floodLimiter.take(`m:${memberId}`)) this.notice(client, "warn", "slow down: too many messages", "rate-limited");
      return;
    }
    const parsed = ClientMessage.safeParse(message);
    if (!parsed.success) return this.notice(client, "warn", "invalid message", "invalid-input");
    const msg = parsed.data;
    if (msg.type !== type) return this.notice(client, "warn", `message type ${String(type)} does not match ${msg.type}`, "invalid-input");
    switch (msg.type) {
      case "join":
        return this.notice(client, "warn", "already joined", "not-allowed");
      case "chat-to-buddy":
        if (!this.chatLimiter.take(memberId)) return this.notice(client, "warn", "your buddy needs a moment", "rate-limited");
        void Promise.resolve(this.gateway.onChat(memberId, msg.text)).catch((e) => console.error("buddy onChat", e));
        return;
      case "join-world":
        return void this.joinWorld(client, memberId, msg.gameSlug);
      case "realize-vote":
      case "reject-plan":
      case "skip-wait":
      case "approve-plan":
      case "lock-plan":
      case "claim-lane":
      case "playtest-start":
      case "playtest-end":
      case "rollback":
      case "conflict-pick":
      case "conflict-undo":
      case "publish-roblox":
      case "vote-reveal":
        // UI-3: a Board vote session is revealed on the Board; otherwise the agents may hold a hidden style question.
        if (msg.type === "vote-reveal" && openVote(this.party.state)) return this.boardMessage(client, memberId, msg);
        if (this.gateway.routes?.(msg) && this.gateway.onClientMessage) {
          void Promise.resolve(this.gateway.onClientMessage(memberId, msg)).catch((e) => {
            console.error(`gateway ${msg.type}`, e);
            this.notice(client, "error", "something went wrong on the server, try again", "server-error");
          });
          return;
        }
        if (msg.type === "approve-plan" || msg.type === "lock-plan" || msg.type === "claim-lane" || msg.type === "vote-reveal") return this.boardMessage(client, memberId, msg);
        return this.notice(client, "warn", `${msg.type}: nothing is waiting for that right now`, "not-allowed");
      case "playtest": {
        // T-16: the agents own playtests; without them the note is only logged.
        if (this.gateway.routes?.(msg) && this.gateway.onClientMessage) {
          void Promise.resolve(this.gateway.onClientMessage(memberId, msg)).catch((e) => console.error("gateway playtest", e));
          return;
        }
        this.publish(this.party.apply("note", { kind: "playtest", memberId, fun: msg.fun, note: msg.note }));
        return this.notice(client, "info", "playtest note saved", "noted");
      }
      default:
        return this.boardMessage(client, memberId, msg);
    }
  }

  private boardMessage(client: Client, memberId: string, msg: ClientMessage): void {
    const r = this.party.apply("client", { actorId: memberId, message: msg });
    if (!r.ok) return this.notice(client, "warn", errorText(r.error), r.error.code);
    this.publish(r);
  }

  /**
   * Broadcasts the change between `before` and the new state as one patch; queues its events for the gateway.
   * UI-3: while a vote session is open (or as it ends), each member gets the patch between their own views
   * (`boardView`), so no patch carries another member's hidden votes. Everyone gets the same seq, even when
   * their own patch is empty, so nobody sees a gap.
   */
  private publish(r: ApplyOutcome): void {
    if (!r.ok) return;
    this.queueEvents(r.events);
    const patch = diff(r.before, r.state);
    if (patch.length === 0) return;
    this.seq += 1;
    if (!openVote(r.before) && !openVote(r.state)) {
      this.broadcast("state", { v: PROTOCOL_VERSION, type: "state", seq: this.seq, patch });
      return;
    }
    const views = new Map<string, ReturnType<typeof diff>>();
    for (const c of this.clients) {
      const memberId = this.memberOf.get(c.sessionId);
      if (!memberId) continue;
      let own = views.get(memberId);
      if (!own) views.set(memberId, (own = diff(boardView(r.before, memberId), boardView(r.state, memberId))));
      c.send("state", { v: PROTOCOL_VERSION, type: "state", seq: this.seq, patch: own });
    }
  }

  /** T-22: sends the party's world to one client, when one was ever started. */
  private sendGame(client: Client): void {
    const v = this.d.games?.view(this.party.id);
    if (v) this.sendGameView(client, v);
  }

  /**
   * T-32a: each member's `game` message carries their own signed ticket in a
   * same-origin /play URL (`/play/<partyId>?ticket=...`), which the /play proxy
   * checks before it gives out a slot. Clients use the URL as it is. The
   * ticket is bound to the connection's token (revoking it voids the ticket).
   * T-24e: a two-minute ticket, renewed once under a minute is left; the
   * world's client fetches its own fresh one before each join and retry, and
   * the web shell keeps an open world frame's URL when only the ticket changed.
   */
  private sendGameView(client: Client, v: GameView): void {
    const msg = gameMessage(v, this.d.gameWeb?.(v.partyId));
    const memberId = this.memberOf.get(client.sessionId);
    const token = this.tokenOf.get(client.sessionId);
    if (memberId && token && msg.game?.url.startsWith("/play/")) {
      const ticket = this.ticketFor(memberId, token);
      msg.game = { ...msg.game, url: `${msg.game.url}${msg.game.url.includes("?") ? "&" : "?"}ticket=${encodeURIComponent(ticket)}` };
    }
    client.send("game", msg);
  }

  /** T-32a: the session's member token was not revoked (still stored, not kicked). */
  private tokenStillValid(sessionId: string): boolean {
    if (this.revokedSessions.has(sessionId)) return false;
    const t = this.tokenOf.get(sessionId);
    return t === undefined || this.d.store.memberForToken(this.party.id, t) !== undefined;
  }

  /** A world-seat or play-link ticket for this token (separate kinds: a shared play link is no world seat). */
  private ticketFor(memberId: string, token: string, use: TicketUse = "world"): string {
    const nowS = Math.floor(Date.now() / 1000);
    const key = `${use}\0${token}`;
    const had = this.ticketOf.get(key);
    // T-24e: world seats last two minutes (kept for a minute, so a burst of updates shares one URL).
    const world = use === "world";
    if (had && had.expiresAt - nowS > (world ? WORLD_TICKET_TTL_SECONDS / 2 : 3600)) return had.ticket;
    const t = this.d.store.issueTicket(this.party.id, memberId, token, world ? WORLD_TICKET_TTL_SECONDS : undefined, use);
    this.ticketOf.set(key, t);
    return t.ticket;
  }

  private dropTickets(token: string): void {
    this.ticketOf.delete(`world\0${token}`);
    this.ticketOf.delete(`build\0${token}`);
  }

  /**
   * T-22: start the party's world (or keep the running one) and answer with
   * a `game` message. Any member may; the game is the party's gameSlug, the
   * one asked for, or the server's default world.
   */
  private async joinWorld(client: Client, memberId: string, asked?: string): Promise<void> {
    const games = this.d.games;
    const gameSlug = asked ?? this.party.state.party.gameSlug ?? this.d.defaultWorld;
    // T-38: a Roblox game never has a live world, on any server.
    const none = gameSlug ? this.d.noLiveWorld?.(gameSlug) : undefined;
    if (none) return this.notice(client, "info", none, "no-live-world");
    if (!games) return this.notice(client, "warn", "game worlds are off on this server", "not-allowed");
    if (!gameSlug) return this.notice(client, "warn", "there is no game to join yet", "no-game");
    const cur = games.view(this.party.id);
    const live = cur && (cur.status === "running" || cur.status === "starting");
    const keep = live && cur.gameSlug === gameSlug;
    // Swapping the world everyone is in is the host's call.
    if (live && !keep && memberId !== this.party.state.party.hostId) {
      return this.notice(client, "warn", "only the host can switch the party to another world", "not-allowed");
    }
    try {
      // Always ask the host: a running world comes back as it is, and a world
      // that is being stopped right now is started again after the stop.
      await games.start({ partyId: this.party.id, gameSlug, version: keep ? cur.version : "main" });
    } catch (e) {
      return this.notice(client, "error", `could not start the world: ${(e as Error).message}`, "world-failed");
    }
    const v = games.view(this.party.id);
    if (v) this.sendGameView(client, v);
  }

  /**
   * Events reach the gateway after the action that made them has returned
   * (an agent calling `act` never re-enters itself), in order, one batch at a
   * time. Connection changes are not sent: they are not Board history.
   */
  private queueEvents(events: BoardEvent[]): void {
    const kept = events.filter((e) => e.type !== "member-connection");
    if (!kept.length || !this.gateway?.onBoardEvents) return;
    this.pendingEvents.push(...kept);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    setImmediate(() => {
      this.flushScheduled = false;
      const batch = this.pendingEvents;
      this.pendingEvents = [];
      this.eventChain = this.eventChain
        .catch(() => undefined)
        .then(() => this.gateway.onBoardEvents!(batch))
        .catch((e) => console.error("gateway onBoardEvents", e));
    });
  }

  private sessionMsg(): SessionMsg | undefined {
    let session = this.gateway?.session?.();
    // T-32a: call-out screenshots are members only; the session carries signed links (24 h, renewed on every send).
    if (session?.callouts?.some((c) => c.screenshotUrl)) {
      session = { ...session, callouts: session.callouts.map((c) => (c.screenshotUrl ? { ...c, screenshotUrl: signShotUrl(this.d.store, c.screenshotUrl) } : c)) };
    }
    return session ? { v: PROTOCOL_VERSION, type: "session", session } : undefined;
  }

  /**
   * T-32a: each member's session carries their own /play ticket in every play
   * link (`/play/<folder>/_t/<ticket>/`), so a guest without an account can
   * open the party's builds once the game is published private or link-only.
   */
  private sessionFor(client: Client, m: SessionMsg): SessionMsg {
    const memberId = this.memberOf.get(client.sessionId);
    const token = this.tokenOf.get(client.sessionId);
    // UI-3: a hidden question (the style vote) shows each member only their own vote.
    m = { ...m, session: sessionView(m.session, memberId) };
    if (!memberId || !token) return m;
    const ticket = this.ticketFor(memberId, token, "build");
    const origin = this.d.publicUrl;
    const sign = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(sign);
      if (!v || typeof v !== "object") return v;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = k === "playUrl" && typeof x === "string" ? withPlayTicket(x, ticket, origin) : sign(x);
      return out;
    };
    return { ...m, session: sign(m.session) as SessionMsg["session"] };
  }

  private sendSession(client: Client): void {
    const m = this.sessionMsg();
    if (m) client.send("session", this.sessionFor(client, m));
  }

  private broadcastSession(): void {
    const m = this.sessionMsg();
    if (m) for (const c of this.clients) c.send("session", this.sessionFor(c, m));
  }

  /** A notice to one member's connections, or to everyone. */
  private noticeTo(memberId: string | null, level: "info" | "warn" | "error", text: string, code?: string): void {
    for (const c of this.clients) if (memberId === null || this.memberOf.get(c.sessionId) === memberId) this.notice(c, level, text, code);
  }

  private sendFull(client: Client): void {
    const full: BoardState = boardView(this.party.state, this.memberOf.get(client.sessionId) ?? "");
    client.send("state", { v: PROTOCOL_VERSION, type: "state", seq: this.seq, full });
  }

  private buddySay(memberId: string, text: string, choices?: string[]): void {
    const m = this.party.state.members.find((x) => x.id === memberId);
    if (!m) return;
    // UI-2: chips only when they fit the protocol (2 to 4 short lines); otherwise the plain line still goes out.
    const chips = choices?.map((c) => c.trim().slice(0, 60)).filter(Boolean);
    const msg = {
      v: PROTOCOL_VERSION,
      type: "buddy-say",
      memberId,
      buddyName: m.buddy.name,
      text: text.slice(0, 4000),
      ...(chips && chips.length >= 2 && chips.length <= 4 ? { choices: chips } : {}),
    };
    for (const c of this.clients) if (this.memberOf.get(c.sessionId) === memberId) c.send("buddy-say", msg);
  }
}
