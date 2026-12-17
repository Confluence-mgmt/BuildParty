import { partyServerUrl } from "./config";

/** T-31 publish safety (server/safety at /safety). */
export type ContentLevel = "everyone" | "teen" | "mature";
export type AdminGameAction = "hide" | "restore" | "unpublish";

export interface Policy {
  markdown: string;
  categories: { id: string; label: string }[];
  levels: { id: ContentLevel; label: string; summary: string }[];
  reasons: { id: string; label: string }[];
}

export interface QueueGame {
  gameId: string;
  title: string;
  ownerAccountIds: string[];
  ownersBanned: string[];
  state: "visible" | "hidden" | "unpublished";
  autoHidden: boolean;
  reporters: number;
  reasons: Record<string, number>;
  reports: { reason: string; text: string; at: number }[];
}

export interface AuditEntry {
  seq: number;
  at: number;
  actor: string;
  action: string;
  targetKind: "game" | "account";
  targetId: string;
  note: string;
}

export interface SafetyApi {
  policy(): Promise<Policy>;
  /** Signed in: report a game (reason id from the policy, text up to 500). */
  report(gameId: string, reason: string, text: string): Promise<{ hidden: boolean; already: boolean }>;
  viewerLevel(): Promise<ContentLevel>;
  /** `confirm`: the viewer said yes to "show teen/mature games" (a guest needs it, T-31b). */
  setViewerLevel(level: ContentLevel, confirm?: boolean): Promise<ContentLevel>;
  /** Admins only. */
  queue(): Promise<{ threshold: number; games: QueueGame[] }>;
  audit(): Promise<{ entries: AuditEntry[]; intact: boolean }>;
  act(gameId: string, action: AdminGameAction, note?: string): Promise<void>;
  ban(accountId: string, note?: string): Promise<void>;
}

/** The party's level, set by the host (host token). */
export interface PartyLevelApi {
  get(): Promise<ContentLevel>;
  set(level: ContentLevel): Promise<ContentLevel>;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let text = `${res.status} ${res.statusText}`;
    try {
      text = ((await res.json()) as { error?: string }).error ?? text;
    } catch {
      /* not JSON */
    }
    throw new HttpError(res.status, text);
  }
  return (await res.json()) as T;
}

export function httpSafetyApi(base = partyServerUrl()): SafetyApi {
  let csrf = "";
  const token = async () => {
    if (!csrf) csrf = ((await (await fetch(`${base}/auth/me`, { credentials: "include" })).json()) as { csrfToken?: string | null }).csrfToken ?? "";
    return csrf;
  };
  const get = async <T,>(path: string) => json<T>(await fetch(`${base}/safety${path}`, { credentials: "include" }));
  const send = async <T,>(method: string, path: string, body: unknown = {}) =>
    json<T>(
      await fetch(`${base}/safety${path}`, {
        method,
        credentials: "include",
        headers: { "content-type": "application/json", "x-csrf-token": await token() },
        body: JSON.stringify(body),
      }),
    );
  return {
    policy: () => get<Policy>("/policy"),
    report: (gameId, reason, text) => send("POST", "/reports", { gameId, reason, text }),
    viewerLevel: async () => (await get<{ level: ContentLevel }>("/me/level")).level,
    setViewerLevel: async (level, confirm) =>
      (await send<{ level: ContentLevel }>("PUT", "/me/level", confirm && level !== "everyone" ? { level, confirm: true } : { level })).level,
    queue: () => get("/admin/queue"),
    audit: () => get("/admin/audit"),
    act: async (gameId, action, note) => void (await send("POST", `/admin/games/${encodeURIComponent(gameId)}/${action}`, note ? { note } : {})),
    ban: async (accountId, note) => void (await send("POST", `/admin/accounts/${encodeURIComponent(accountId)}/ban`, note ? { note } : {})),
  };
}

export function httpPartyLevelApi(partyId: string, hostToken: string, base = partyServerUrl()): PartyLevelApi {
  const url = `${base}/safety/levels/party/${encodeURIComponent(partyId)}`;
  return {
    get: async () => (await json<{ level: ContentLevel }>(await fetch(url))).level,
    set: async (level) =>
      (await json<{ level: ContentLevel }>(await fetch(url, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${hostToken}` }, body: JSON.stringify({ level }) }))).level,
  };
}
