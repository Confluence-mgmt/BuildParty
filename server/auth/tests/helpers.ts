/** Test helpers: auth on an in-memory SQLite behind express, a fake party directory, and a cookie-keeping browser. */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import Database from "better-sqlite3";
import express from "express";
import { createAuth, type Auth, type AuthOptions, type PartyDirectory } from "../src/index.ts";
import { SoftKey } from "./softkey.ts";

/** Parties for tests: tokens map to members; summaries are plain data. */
export class FakeParties implements PartyDirectory {
  parties = new Map<string, { hostId: string; hostToken: string; members: Map<string, { name: string; token: string }>; lastPlayedAt: number; gameSlug?: string }>();
  issued: { partyId: string; memberId: string; token: string }[] = [];

  add(partyId: string, lastPlayedAt: number, members: [id: string, name: string][], gameSlug?: string) {
    const m = new Map(members.map(([id, name]) => [id, { name, token: `member-token-${partyId}-${id}` }]));
    this.parties.set(partyId, { hostId: members[0]![0], hostToken: `host-token-${partyId}`, members: m, lastPlayedAt, gameSlug });
  }
  memberToken(partyId: string, memberId: string) {
    return this.parties.get(partyId)!.members.get(memberId)!.token;
  }
  hostToken(partyId: string) {
    return this.parties.get(partyId)!.hostToken;
  }
  memberForToken(partyId: string, token: string) {
    for (const [id, m] of this.parties.get(partyId)?.members ?? []) if (m.token === token) return id;
    return undefined;
  }
  hostForToken(partyId: string, token: string) {
    const p = this.parties.get(partyId);
    return p && token && p.hostToken === token ? p.hostId : undefined;
  }
  hostOf(partyId: string) {
    return this.parties.get(partyId)?.hostId;
  }
  async summary(partyId: string, memberId: string) {
    const p = this.parties.get(partyId);
    if (!p) return undefined;
    return {
      partyId,
      title: p.gameSlug ?? `${p.members.get(p.hostId)!.name}'s party`,
      phase: "ideate",
      gameSlug: p.gameSlug,
      memberName: p.members.get(memberId)?.name ?? "?",
      members: p.members.size,
      lastPlayedAt: p.lastPlayedAt,
    };
  }
  issueMemberToken(partyId: string, memberId: string) {
    const token = `fresh-${partyId}-${memberId}-${this.issued.length}`;
    this.issued.push({ partyId, memberId, token });
    return token;
  }
}

export interface TestApp {
  base: string;
  auth: Auth;
  parties: FakeParties;
  sqlite: Database.Database;
  close(): Promise<void>;
}

export async function startApp(over: Partial<AuthOptions> = {}): Promise<TestApp> {
  const sqlite = new Database(":memory:");
  const parties = new FakeParties();
  const app = express();
  // Origins are filled in once the port is known.
  const origins: string[] = [];
  const auth = createAuth({ sqlite, parties, origins, ceremoniesPerMinute: 100_000, ...over });
  app.use("/auth", auth.router);
  const server: Server = await new Promise((res) => {
    const s = app.listen(0, "127.0.0.1", () => res(s));
  });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  origins.push(base);
  return {
    base,
    auth,
    parties,
    sqlite,
    close: () => new Promise<void>((res) => server.close(() => res())),
  };
}

export interface Reply {
  status: number;
  json: any;
  headers: Headers;
}

/** A browser: keeps cookies, sends Origin and the CSRF token like the web client. */
export class Browser {
  cookies = new Map<string, string>();
  csrf = "";
  key: SoftKey;
  constructor(
    readonly base: string,
    readonly origin = base,
  ) {
    this.key = new SoftKey(base);
  }

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
  }

  async req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
    const headers: Record<string, string> = { cookie: this.cookieHeader() };
    if (method !== "GET") {
      headers.origin = this.origin;
      headers["content-type"] = "application/json";
      if (this.csrf) headers["x-csrf-token"] = this.csrf;
    }
    const res = await fetch(`${this.base}${path}`, { method, headers: { ...headers, ...extra }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      const k = pair!.slice(0, i);
      const v = decodeURIComponent(pair!.slice(i + 1));
      if (/Max-Age=0/i.test(c)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    const j = json as { csrfToken?: string } | undefined;
    if (j && typeof j === "object" && typeof j.csrfToken === "string") this.csrf = j.csrfToken;
    return { status: res.status, json, headers: res.headers };
  }

  /** Create an account with a new passkey (optionally claiming seats in the same step). */
  async register(displayName = "Ana", claim?: unknown[], key = this.key): Promise<Reply> {
    const o = await this.req("POST", "/auth/passkey/register/options", { displayName });
    if (o.status !== 200) return o;
    const response = key.register(o.json.options);
    return this.req("POST", "/auth/passkey/register/verify", { ceremonyId: o.json.ceremonyId, response, ...(claim ? { claim } : {}) });
  }

  async login(key = this.key, which = 0): Promise<Reply> {
    const o = await this.req("POST", "/auth/passkey/login/options", {});
    const response = key.login(o.json.options, which);
    return this.req("POST", "/auth/passkey/login/verify", { ceremonyId: o.json.ceremonyId, response });
  }
}
