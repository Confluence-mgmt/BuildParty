import { partyServerUrl } from "./config";

/** One game the party has played (server/worlds WorldSummary, T-24). */
export interface WorldSummary {
  worldId: string;
  gameSlug: string;
  lastPlayedAt: number;
  saves: number;
  latest: { saveId: string; savedAt: number; gameVersion: string; reason: string } | null;
  notice: string;
  hasThumbnail: boolean;
}

export interface WorldSave {
  saveId: string;
  savedAt: number;
  gameVersion: string;
  stateVersion: number;
  reason: string;
  restoredFrom: string | null;
}

/** "Continue a world" (T-24): the party's saved game worlds and their backups. */
export interface WorldsApi {
  list(): Promise<WorldSummary[]>;
  /** Object URL of the last screenshot, or undefined. */
  thumbnail(worldId: string): Promise<string | undefined>;
  saves(worldId: string): Promise<{ saves: WorldSave[]; canRestore: boolean }>;
  /** Start the game server on the latest save. */
  continueWorld(worldId: string): Promise<{ url?: string; status?: string }>;
  /** Host only: make an older save the latest (the running world restarts on it). */
  restore(worldId: string, saveId: string): Promise<{ restarted: boolean }>;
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

/** Talks to server/worlds' routes on the party server with this tab's member or host token. */
export function httpWorldsApi(partyId: string, token: string, base = partyServerUrl()): WorldsApi {
  const root = `${base}/parties/${encodeURIComponent(partyId)}/worlds`;
  const auth = { authorization: `Bearer ${token}` };
  return {
    async list() {
      return (await json<{ worlds: WorldSummary[] }>(await fetch(root, { headers: auth }))).worlds;
    },
    async thumbnail(worldId) {
      const res = await fetch(`${root}/${worldId}/thumbnail.png`, { headers: auth });
      return res.ok ? URL.createObjectURL(await res.blob()) : undefined;
    },
    async saves(worldId) {
      return json(await fetch(`${root}/${worldId}/saves`, { headers: auth }));
    },
    async continueWorld(worldId) {
      return json(await fetch(`${root}/${worldId}/continue`, { method: "POST", headers: auth }));
    },
    async restore(worldId, saveId) {
      return json(
        await fetch(`${root}/${worldId}/restore`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ saveId }),
        }),
      );
    },
  };
}
