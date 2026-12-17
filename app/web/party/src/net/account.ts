import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { partyServerUrl } from "./config";
import { loadSeat, saveSeat } from "../lib/seat";

/** A seat this browser holds (from localStorage), sent as proof when claiming. */
export type ClaimSeat = { partyId: string; memberToken: string } | { partyId: string; hostToken: string };

export interface Account {
  id: string;
  displayName: string;
  avatarUrl: string;
  isAdmin: boolean;
  passkeys: number;
  linked: string[];
}

export interface MyGame {
  partyId: string;
  title: string;
  phase: string;
  gameSlug?: string;
  role: "host" | "member";
  memberId: string;
  memberName: string;
  members: number;
  lastPlayedAt: number;
  playUrl?: string;
}

export interface ClaimResult {
  linked: { partyId: string; memberId: string; role: string }[];
  already: { partyId: string }[];
  refused: { partyId: string; reason: string }[];
  /**
   * T-32a: a claimed member seat's guest token is revoked; these are this
   * browser's new tokens for those seats (kept in the seat store right away).
   */
  tokens?: { partyId: string; memberId: string; memberToken: string }[];
}

/** T-32a: one device signed in to some of this account's seats ("My devices"). */
export interface Device {
  id: string;
  label: string;
  /** This browser. */
  current: boolean;
  /** Connected to a party right now. */
  active: boolean;
  lastUsedAt: number;
  createdAt: number;
  games: { partyId: string; title: string }[];
}

/** T-32a "My devices" (GET /auth/me/devices, DELETE /auth/me/devices/:id). */
export interface DevicesApi {
  list(): Promise<Device[]>;
  /** Signs that device out of every seat (its live connections drop). */
  revoke(id: string): Promise<void>;
}

/** T-32a: after a claim the old guest tokens are dead; keep this browser's new ones. */
export function adoptClaimTokens(r: ClaimResult | undefined): void {
  for (const t of r?.tokens ?? []) {
    const seat = loadSeat(t.partyId);
    if (seat) saveSeat(t.partyId, { ...seat, memberToken: t.memberToken, memberId: t.memberId });
  }
}

/** Accounts (T-27, server/auth at /auth). Cookies carry the session; mutating calls send the CSRF token. */
export interface AccountApi {
  me(): Promise<{ account: Account | null; providers: { id: string; label: string }[] }>;
  /** "Save my stuff": a new passkey account that claims these seats in the same step. */
  createAccount(displayName: string, seats: ClaimSeat[]): Promise<{ account: Account; claimed?: ClaimResult }>;
  signIn(): Promise<Account>;
  addDevice(deviceName?: string): Promise<Account>;
  signOut(): Promise<void>;
  claim(seats: ClaimSeat[]): Promise<ClaimResult>;
  games(): Promise<MyGame[]>;
  continueGame(partyId: string): Promise<{ partyId: string; memberId: string; memberToken: string }>;
  /** Where a provider's sign-in starts (full-page navigation). */
  providerUrl(id: string): string;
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
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export function httpAccountApi(base = partyServerUrl()): AccountApi {
  let csrf = "";
  const keep = <T extends { csrfToken?: string | null }>(r: T): T => {
    if (r.csrfToken) csrf = r.csrfToken;
    return r;
  };
  const get = async <T,>(path: string) => json<T>(await fetch(`${base}/auth${path}`, { credentials: "include" }));
  const send = async <T,>(method: string, path: string, body: unknown = {}) =>
    json<T>(
      await fetch(`${base}/auth${path}`, {
        method,
        credentials: "include",
        headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) },
        body: JSON.stringify(body),
      }),
    );
  const me = async () => keep(await get<{ account: Account | null; csrfToken: string | null; providers: { id: string; label: string }[] }>("/me"));

  return {
    me,
    async createAccount(displayName, seats) {
      const o = await send<{ ceremonyId: string; options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>("POST", "/passkey/register/options", { displayName });
      const response = await startRegistration({ optionsJSON: o.options });
      const r = keep(
        await send<{ account: Account; csrfToken: string; claimed?: ClaimResult }>("POST", "/passkey/register/verify", {
          ceremonyId: o.ceremonyId,
          response,
          ...(seats.length ? { claim: seats } : {}),
        }),
      );
      adoptClaimTokens(r.claimed);
      return r;
    },
    async signIn() {
      const o = await send<{ ceremonyId: string; options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>("POST", "/passkey/login/options");
      const response = await startAuthentication({ optionsJSON: o.options });
      return keep(await send<{ account: Account; csrfToken: string }>("POST", "/passkey/login/verify", { ceremonyId: o.ceremonyId, response })).account;
    },
    async addDevice(deviceName) {
      if (!csrf) await me();
      const o = await send<{ ceremonyId: string; options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>("POST", "/passkey/register/options");
      const response = await startRegistration({ optionsJSON: o.options });
      return (await send<{ account: Account }>("POST", "/passkey/register/verify", { ceremonyId: o.ceremonyId, response, ...(deviceName ? { deviceName } : {}) })).account;
    },
    async signOut() {
      if (!csrf) await me();
      await send<void>("POST", "/logout");
      csrf = "";
    },
    async claim(seats) {
      if (!csrf) await me();
      const r = await send<ClaimResult>("POST", "/claim", { seats });
      adoptClaimTokens(r);
      return r;
    },
    async games() {
      return (await get<{ games: MyGame[] }>("/me/games")).games;
    },
    async continueGame(partyId) {
      if (!csrf) await me();
      return send("POST", `/me/games/${encodeURIComponent(partyId)}/continue`);
    },
    providerUrl: (id) => `${base}/auth/oauth/${encodeURIComponent(id)}/start`,
  };
}

/** T-32a "My devices" over HTTP; mutating calls send the session's CSRF token. */
export function httpDevicesApi(base = partyServerUrl()): DevicesApi {
  let csrf = "";
  const token = async () => {
    if (csrf) return csrf;
    const me = await json<{ csrfToken: string | null }>(await fetch(`${base}/auth/me`, { credentials: "include" }));
    csrf = me.csrfToken ?? "";
    return csrf;
  };
  return {
    async list() {
      return (await json<{ devices: Device[] }>(await fetch(`${base}/auth/me/devices`, { credentials: "include" }))).devices;
    },
    async revoke(id) {
      const t = await token();
      await json<void>(
        await fetch(`${base}/auth/me/devices/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "include",
          headers: { "content-type": "application/json", ...(t ? { "x-csrf-token": t } : {}) },
          body: "{}",
        }),
      );
    },
  };
}
