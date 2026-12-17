import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { partyServerUrl } from "./config";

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
      return keep(
        await send<{ account: Account; csrfToken: string; claimed?: ClaimResult }>("POST", "/passkey/register/verify", {
          ceremonyId: o.ceremonyId,
          response,
          ...(seats.length ? { claim: seats } : {}),
        }),
      );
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
      return send<ClaimResult>("POST", "/claim", { seats });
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
