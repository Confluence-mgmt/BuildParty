import type { PartyMode } from "@buildparty/protocol";
import { partyServerUrl } from "./config";
import type { CreatedParty } from "./api";

/** One game in a credit chain (server/remix ChainView): "removed" has no title or link. */
export interface ChainLink {
  gameId?: string;
  version?: string;
  title?: string;
  authors: string[];
  status: "ok" | "removed";
}

/** GET /games/:id/remix-info (T-30). */
export interface RemixInfo {
  gameId: string;
  version: string;
  title: string;
  pitch: string;
  authors: string[];
  chain: ChainLink[];
  remixCount: number;
  remixes: { gameId: string; title: string; authors: string[]; version: string }[];
  blockers: { file: string; license: string; reason: string }[];
  blocked?: string;
  hasWorld: boolean;
}

/** GET /parties/:id/remix: what the lobby shows. */
export interface PartyRemix {
  gameId: string;
  original: ChainLink & { pitch: string };
  chain: ChainLink[];
}

export interface RemixApi {
  info(gameId: string): Promise<RemixInfo>;
  remix(gameId: string, input: { hostName: string; mode?: PartyMode; start: "fresh" | "world"; version?: string }): Promise<CreatedParty & { gameId: string }>;
  forParty(partyId: string): Promise<PartyRemix | undefined>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let text = `${res.status} ${res.statusText}`;
    try {
      text = ((await res.json()) as { error?: string }).error ?? text;
    } catch {
      /* not JSON */
    }
    throw new Error(text);
  }
  return (await res.json()) as T;
}

export function httpRemixApi(base = partyServerUrl()): RemixApi {
  return {
    async info(gameId) {
      return json<RemixInfo>(await fetch(`${base}/games/${encodeURIComponent(gameId)}/remix-info`));
    },
    async remix(gameId, input) {
      const res = await fetch(`${base}/games/${encodeURIComponent(gameId)}/remix`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      return json(res);
    },
    async forParty(partyId) {
      const res = await fetch(`${base}/parties/${encodeURIComponent(partyId)}/remix`);
      if (res.status === 404) return undefined;
      return json<PartyRemix>(res);
    },
  };
}

/** "Remix of Crate Quest by Ana, Ben" or "Remix of a game by Ana (original removed)". */
export function creditLine(l: ChainLink, first: boolean): string {
  const by = l.authors.length ? ` by ${l.authors.join(", ")}` : "";
  const lead = first ? "Remix of" : "which remixed";
  return l.status === "ok" ? `${lead} ${l.title}${by}` : `${lead} a game${by} (original removed)`;
}
