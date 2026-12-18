import type { PartyMode } from "@buildparty/protocol";
import { partyServerUrl } from "./config";
import { HttpError } from "../lib/errors";

export interface CreatedParty {
  partyId: string;
  hostToken: string;
  inviteToken?: string;
  inviteUrl?: string;
}

export interface InviteInfo {
  partyId: string;
  hostName?: string;
  members?: number;
  /** T-43: the party already has its 6 people. */
  full?: boolean;
}

/** UI-2: what a typed room code opens: the party's invite (the join page still asks for a name). */
export interface CodeInfo extends InviteInfo {
  inviteToken: string;
}

/** The party server's HTTP side (T-10: POST /parties, GET /invite/:token; UI-2: GET /code/:code). */
export interface PartyApi {
  createParty(hostName: string, mode?: PartyMode): Promise<CreatedParty>;
  resolveInvite(token: string): Promise<InviteInfo>;
  /** UI-2: a room code ("MOSS") to its invite. Optional so older test doubles still fit. */
  resolveCode?(code: string): Promise<CodeInfo>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let text = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      text = body.error ?? body.message ?? text;
    } catch {
      /* not JSON */
    }
    throw new HttpError(text, res.status);
  }
  return (await res.json()) as T;
}

export function httpApi(base = partyServerUrl()): PartyApi {
  return {
    async createParty(hostName, mode) {
      const res = await fetch(`${base}/parties`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(mode ? { hostName, mode } : { hostName }),
      });
      return json<CreatedParty>(res);
    },
    async resolveInvite(token) {
      return json<InviteInfo>(await fetch(`${base}/invite/${encodeURIComponent(token)}`));
    },
    async resolveCode(code) {
      return json<CodeInfo>(await fetch(`${base}/code/${encodeURIComponent(code)}`));
    },
  };
}

/** UI-2: the party's room code: the host's token makes (or renews) it, a member's token reads it. Undefined when there is none. */
export interface RoomCodeAnswer {
  /** The 4-letter code, when there is one. */
  code?: string;
  /** The host turned the code off (it stays off until the host turns it on). */
  off: boolean;
}

/** UI-2: reads (host: makes or renews) the party's room code. `enable` is the host turning it back on. */
export async function fetchRoomCode(partyId: string, token: string, base = partyServerUrl(), enable = false): Promise<RoomCodeAnswer> {
  const res = await fetch(`${base}/parties/${encodeURIComponent(partyId)}/code`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: enable ? JSON.stringify({ enable: true }) : "{}",
  });
  // 503: every word is taken; 404: no code yet, or the host turned it off ({off: true}).
  if (res.status === 503) return { off: false };
  if (res.status === 404) {
    const body = (await res.json().catch(() => ({}))) as { off?: boolean };
    return { off: body.off === true };
  }
  const body = await json<{ code: string }>(res);
  return { code: body.code, off: false };
}

/** UI-2: the host turns the room code off (its invite is revoked; refreshes do not bring it back). */
export async function turnRoomCodeOff(partyId: string, hostToken: string, base = partyServerUrl()): Promise<void> {
  const res = await fetch(`${base}/parties/${encodeURIComponent(partyId)}/code`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${hostToken}` },
  });
  if (!res.ok) throw new Error(`turning the code off failed (${res.status})`);
}

/** The friend-facing invite link on this client's own origin. */
export function inviteLink(created: { inviteToken?: string; inviteUrl?: string }): string | undefined {
  const token = created.inviteToken ?? created.inviteUrl?.split("/").filter(Boolean).at(-1);
  return token ? `${window.location.origin}/join/${encodeURIComponent(token)}` : undefined;
}
