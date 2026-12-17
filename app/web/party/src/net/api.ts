import type { PartyMode } from "@buildparty/protocol";
import { partyServerUrl } from "./config";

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
}

/** The party server's HTTP side (T-10: POST /parties, GET /invite/:token). */
export interface PartyApi {
  createParty(hostName: string, mode?: PartyMode): Promise<CreatedParty>;
  resolveInvite(token: string): Promise<InviteInfo>;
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
    throw new Error(text);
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
  };
}

/** The friend-facing invite link on this client's own origin. */
export function inviteLink(created: { inviteToken?: string; inviteUrl?: string }): string | undefined {
  const token = created.inviteToken ?? created.inviteUrl?.split("/").filter(Boolean).at(-1);
  return token ? `${window.location.origin}/join/${encodeURIComponent(token)}` : undefined;
}
