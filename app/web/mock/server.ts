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
 * POST /mock/parties/:id/seed fills the Board with demo content.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { matchMaker, Room, Server, type Client } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { addCard, applyClientMessage, join, setConnected, type ActionResult } from "@buildparty/board";
import { PROTOCOL_VERSION, parseClientMessage, type BoardState, type JsonPatchOp } from "@buildparty/protocol";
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
const invites = new Map<string, string>(); // inviteToken -> partyId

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

export class MockPartyRoom extends Room {
  board!: BoardState;
  seq = 0;
  hostMemberId = "";
  hostToken = "";
  inviteToken = "";
  memberTokens = new Map<string, string>(); // memberToken -> memberId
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
    if (msg.type === "chat-to-buddy") return this.buddy(memberId, msg.text);
    if (msg.type === "playtest") {
      client.send("notice", { v, type: "notice", level: "info", code: "noted", text: "Thanks, noted for the next build." });
      return;
    }
    if (msg.type === "join") return;
    const r = this.commit(applyClientMessage(this.board, memberId, msg));
    if (!r.ok) client.send("notice", { v, type: "notice", level: "warn", code: r.error.code, text: r.error.message });
  }

  /** Stand-in buddy (T-12 owns the real one): "pitch: Title - one line" posts a card. */
  buddy(memberId: string, text: string) {
    const member = this.board.members.find((m) => m.id === memberId);
    const buddyName = member?.buddy.name ?? "Buddy";
    const say = (t: string) => this.sendTo(memberId, "buddy-say", { v, type: "buddy-say", memberId, buddyName, text: t });
    const pitch = /^pitch:\s*(.+)$/i.exec(text.trim());
    this.clock.setTimeout(() => {
      if (!pitch) {
        say(`Love that. When you are ready, write "pitch: <title> - <one line>" and I will post it to the Board. (I am the mock buddy; the real one arrives with T-12.)`);
        return;
      }
      const [title, oneLine] = pitch[1]!.split(/\s+[-–—]\s+/, 2);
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
        res.setHeader("Access-Control-Allow-Headers", "content-type");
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
      app.post("/mock/parties/:id/cards", (req, res) => {
        const party = parties.get(req.params.id!);
        if (!party) return void res.status(404).json({ error: "unknown party" });
        const r = party.room.mockCard((req as unknown as { body: { title: string } }).body);
        if (!r.ok) return void res.status(400).json({ error: r.error.message });
        res.status(201).json({ ok: true });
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
      await server.gracefullyShutdown(false);
    },
  };
}
