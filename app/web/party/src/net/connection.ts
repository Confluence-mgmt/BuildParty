import { Client, type Room } from "@colyseus/sdk";
import { PROTOCOL_VERSION, parseServerMessage, type ClientMessage, type ServerMessage } from "@buildparty/protocol";
import { partyServerUrl } from "./config";

/**
 * Wire convention with the party server (T-10, server/app/src/room.ts), kept
 * in this one file:
 * - room name "party", Colyseus roomId = partyId;
 * - join options: the protocol JoinMsg plus exactly one of inviteToken (new
 *   guest), hostToken (the host) or memberToken (rejoin as the same member);
 * - after every join the server sends "welcome" {memberId, memberToken}, then
 *   a full "state", then patches with seq + 1;
 * - client to server: room.send(msg.type, msg) with the whole protocol message;
 * - server to client: "state", "buddy-say", "notice", whole protocol messages;
 * - a short drop reconnects with room.reconnectionToken (60 s), otherwise the
 *   memberToken joins again.
 */
export interface Welcome {
  memberId: string;
  memberToken: string;
}

export interface PartyLink {
  reconnectionToken: string;
  send(msg: ClientMessage): void;
  leave(): void;
}

export interface Handlers {
  onWelcome(w: Welcome): void;
  onMessage(msg: ServerMessage): void;
  onLeave(reason: string): void;
}

export interface JoinRequest {
  partyId: string;
  name: string;
  inviteToken?: string;
  hostToken?: string;
  memberToken?: string;
  reconnectionToken?: string;
}

export type Connect = (req: JoinRequest, handlers: Handlers) => Promise<PartyLink>;

/** "welcome" is not in packages/protocol yet (T-10 follow-up), so it is checked here. */
export function parseWelcome(payload: unknown): Welcome | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const p = payload as Record<string, unknown>;
  if (p.type !== "welcome" || typeof p.memberId !== "string" || typeof p.memberToken !== "string") return undefined;
  return { memberId: p.memberId, memberToken: p.memberToken };
}

/**
 * Join options to try in order, one credential each, strongest first:
 * rejoining as the same member beats a new seat. If the server no longer
 * knows a member token, the host or invite token still gets the person in.
 */
export function joinAttempts(req: JoinRequest): Record<string, unknown>[] {
  const base = { v: PROTOCOL_VERSION, type: "join" as const, name: req.name };
  const out: Record<string, unknown>[] = [];
  if (req.memberToken) out.push({ ...base, memberToken: req.memberToken });
  if (req.hostToken) out.push({ ...base, hostToken: req.hostToken });
  if (req.inviteToken) out.push({ ...base, inviteToken: req.inviteToken });
  return out.length ? out : [base];
}

function wire(room: Room, handlers: Handlers): PartyLink {
  room.onMessage("welcome", (payload: unknown) => {
    const w = parseWelcome(payload);
    if (w) handlers.onWelcome(w);
    else console.warn("dropped a bad welcome message", payload);
  });
  for (const type of ["state", "buddy-say", "notice"] as const) {
    room.onMessage(type, (payload: unknown) => {
      const parsed = parseServerMessage(payload);
      if (parsed.success) handlers.onMessage(parsed.data);
      else console.warn(`dropped a bad ${type} message`, parsed.error);
    });
  }
  let left = false;
  room.onLeave((code: number) => {
    if (!left) handlers.onLeave(`connection closed (${code})`);
  });
  room.onError((code: number, message?: string) => handlers.onLeave(message ?? `error ${code}`));
  return {
    reconnectionToken: room.reconnectionToken,
    send: (msg) => room.send(msg.type, msg),
    leave: () => {
      left = true;
      void room.leave(true);
    },
  };
}

export const connectColyseus: Connect = async (req, handlers) => {
  const client = new Client(partyServerUrl());
  if (req.reconnectionToken) {
    try {
      return wire(await client.reconnect(req.reconnectionToken), handlers);
    } catch {
      /* the seat expired (over 60 s, or the server restarted): join again below */
    }
  }
  let last: unknown;
  for (const options of joinAttempts(req)) {
    try {
      return wire(await client.joinById(req.partyId, options), handlers);
    } catch (e) {
      last = e;
      // Too many joins: trying another token would only make it worse.
      if ((e as { code?: number }).code === 429) break;
    }
  }
  throw last;
};
