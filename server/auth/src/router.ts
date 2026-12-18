/**
 * Accounts over HTTP (T-27). Mounted by the party server at `/auth`.
 *
 * Sessions: an httpOnly, Secure, SameSite=Strict cookie (`bp_session`, T-26d) holding a
 * random id that is made fresh on every sign-in (no session fixation); only
 * its SHA-256 is stored. CSRF: every POST, PATCH and DELETE must be JSON, come
 * from an allowed Origin, not be cross-site (Sec-Fetch-Site), and, when it
 * acts as a signed-in account, carry `X-CSRF-Token` equal to the session's
 * token (from GET /auth/me).
 *
 * Routes (all JSON):
 * - GET    /auth/me                         {account|null, csrfToken|null, providers}
 * - PATCH  /auth/me                         {displayName}            (session + CSRF)
 * - GET    /auth/providers                  {providers: [{id,label}]} ("passkey" always)
 * - POST   /auth/passkey/register/options   {displayName?}  new account, or add a device when signed in (then CSRF)
 * - POST   /auth/passkey/register/verify    {ceremonyId, response, deviceName?, claim?: Seat[]}
 * - POST   /auth/passkey/login/options      {}
 * - POST   /auth/passkey/login/verify       {ceremonyId, response}
 * - GET    /auth/passkeys                   this account's passkeys
 * - POST   /auth/logout                                               (session + CSRF)
 * - POST   /auth/claim                      {seats: Seat[]}  "Save my stuff" (session + CSRF)
 * - GET    /auth/me/games                   My games: hosted or joined, last played first
 * - POST   /auth/me/games/:partyId/continue a member token for this party on this device (session + CSRF);
 *                                          T-32a: one token per device (bp_device cookie), a new one replaces it
 * - GET    /auth/me/devices                 T-32a: the devices signed in to this account's seats
 * - DELETE /auth/me/devices/:id             T-32a: sign that device out of every seat (session + CSRF)
 * - GET    /auth/oauth/:provider/start      redirect to the provider (only when configured)
 * - GET    /auth/oauth/:provider/callback   back from the provider; signs in, redirects to /me/games
 * - GET    /auth/avatar/:accountId.svg      generated avatar
 * - GET    /auth/admin/summary              admin only (isAdmin from config)
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type Database from "better-sqlite3";
import { AuthStore, newAccountId, newSecret, safeEqual, type Account } from "./store.ts";
import { avatarSvg, avatarUrl, newAvatarSeed } from "./avatar.ts";
import type { AuthProvider } from "./providers.ts";
import { clientAddress, parsePublicUrl, requestOrigin, type TrustedProxy } from "./origin.ts";

export const SESSION_COOKIE = "bp_session";
export const OAUTH_COOKIE = "bp_oauth";
const CEREMONY_TTL_MS = 5 * 60_000;
/** [guess] Passkey ceremonies a client address may start per minute. Generous because behind a proxy every client can share one address. */
const CEREMONIES_PER_MINUTE = 300;
const MAX_CEREMONIES = 10_000;

/** A party seat this browser holds: proof that a guest is that member. */
export const Seat = z.union([
  z.object({ partyId: z.string().min(1).max(64), memberToken: z.string().min(10).max(200) }).strict(),
  z.object({ partyId: z.string().min(1).max(64), hostToken: z.string().min(10).max(200) }).strict(),
]);
export type Seat = z.infer<typeof Seat>;

/** One game in My games. */
export interface GameSummary {
  partyId: string;
  title: string;
  phase: string;
  gameSlug?: string;
  role: "host" | "member";
  /** This account's member id in the party. */
  memberId: string;
  memberName: string;
  members: number;
  /** ms since epoch; the party's last activity (T-24's world lastPlayedAt when it has one). */
  lastPlayedAt: number;
  playUrl?: string;
}

/** What auth needs from the party server; server/app implements it. */
export interface PartyDirectory {
  /** The member id this member token belongs to in this party. */
  memberForToken(partyId: string, token: string): string | undefined;
  /** The host's member id when this is the party's host token. */
  hostForToken(partyId: string, token: string): string | undefined;
  /** The party's host member id, when the party exists. */
  hostOf(partyId: string): string | undefined;
  /** My games row for one member, or undefined when the party is gone. */
  summary(partyId: string, memberId: string): Promise<Omit<GameSummary, "role" | "memberId"> | undefined>;
  /**
   * A member token so a signed-in person can continue on any device. T-32a:
   * with a device, that device's older token for this member is replaced.
   */
  issueMemberToken(partyId: string, memberId: string, device?: { deviceId: string; label?: string }): string;
  /** T-32a claim: revoke the member's guest tokens (and the proof token); devices' tokens stay. */
  revokeGuestTokens?(partyId: string, memberId: string, proof: string): void;
  /** T-32a "My devices": the member's signed-in devices. */
  devices?(partyId: string, memberId: string): { id: string; label: string | null; createdAt: number; lastUsedAt: number; active: boolean }[];
  /** T-32a: sign one device out of this seat; true when it held one. */
  revokeDevice?(partyId: string, memberId: string, id: string): boolean;
}

export interface AuthOptions {
  /** T-26d: OAuth flows started by a signed-in session held at once (default 10,000; tests set it low). */
  oauthLinksMax?: number;
  /** The party server's SQLite connection (better-sqlite3). */
  sqlite: Database.Database;
  parties: PartyDirectory;
  /** Allowed browser origins, e.g. ["https://party.example.com"]. Default: [publicUrl], else the request's own origin. */
  origins?: string[];
  /**
   * T-27b: the site's public origin (PUBLIC_URL). The origin check, the passkey
   * domain and the cookie's Secure flag come from it. Required in production
   * (see deployOriginFromEnv).
   */
  publicUrl?: string;
  /**
   * T-27b: peers whose X-Forwarded-Proto, -Host and -For are believed
   * (TRUSTED_PROXY). From anyone else those headers are ignored.
   */
  trustedProxy?: TrustedProxy;
  /** WebAuthn relying party id. Default: the hostname of the first allowed origin. */
  rpID?: string;
  rpName?: string;
  /** Account ids that are admins (ADMIN_ACCOUNT_IDS). Nothing else can set isAdmin. */
  adminIds?: string[];
  providers?: AuthProvider[];
  /**
   * Cookie Secure flag. Default: true, except for an http:// publicUrl that is
   * not localhost (browsers accept Secure cookies on http://localhost only).
   */
  secureCookies?: boolean;
  sessionTtlMs?: number;
  /** Passkey ceremonies one client may start per minute. */
  ceremoniesPerMinute?: number;
  now?: () => number;
}

interface Ceremony {
  kind: "register" | "login";
  challenge: string;
  expiresAt: number;
  origins: string[];
  rpID: string;
  /** register: the account to create, or the signed-in account adding a device. */
  accountId?: string;
  newAccount?: { displayName: string };
}

export interface Auth {
  router: Router;
  store: AuthStore;
  /** The signed-in account for a request, if any (for other routes, e.g. T-29 publishing). */
  accountFor(req: Request): Account | undefined;
  /**
   * T-31: the signed-in account for another router's mutating route, with the
   * same checks as /auth's own (JSON, allowed Origin, not cross-site, the
   * session's X-CSRF-Token). Answers 401, 403 or 415 itself and returns undefined.
   */
  requireAccount(req: Request, res: Response): Account | undefined;
}

const DisplayName = z.string().trim().min(1).max(40);
const RegisterOptionsBody = z.object({ displayName: DisplayName.optional() }).strict();
const RegisterVerifyBody = z
  .object({
    ceremonyId: z.string().min(10).max(100),
    response: z.looseObject({ id: z.string().max(1024), rawId: z.string().max(1024), type: z.literal("public-key"), response: z.looseObject({}) }),
    deviceName: z.string().trim().min(1).max(60).optional(),
    claim: z.array(Seat).max(50).optional(),
  })
  .strict();
const LoginVerifyBody = z
  .object({
    ceremonyId: z.string().min(10).max(100),
    response: z.looseObject({ id: z.string().max(1024), rawId: z.string().max(1024), type: z.literal("public-key"), response: z.looseObject({}) }),
  })
  .strict();
const ClaimBody = z.object({ seats: z.array(Seat).min(1).max(50) }).strict();
const PatchMeBody = z.object({ displayName: DisplayName }).strict();

/** T-32a: which browser holds a member token (one token per device and member). */
export const DEVICE_COOKIE = "bp_device";
const DEVICE_ID = /^d_[A-Za-z0-9_-]{16,64}$/;

/** "Chrome on Android" and the like, for "My devices" (a hint, never trusted). */
export function deviceLabel(ua: string | undefined): string {
  const u = ua ?? "";
  const browser = /Edg\//.test(u) ? "Edge" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "Browser";
  const os = /Android/.test(u) ? "Android" : /iPhone|iPad|iPod/.test(u) ? "iPhone or iPad" : /Mac OS X/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createAuth(o: AuthOptions): Auth {
  const now = o.now ?? (() => Date.now());
  const store = new AuthStore(o.sqlite, now);
  store.syncAdmins(o.adminIds ?? []);
  const providers = o.providers ?? [];
  const publicUrl = o.publicUrl ? parsePublicUrl(o.publicUrl) : undefined;
  const secure = o.secureCookies ?? (publicUrl ? publicUrl.startsWith("https:") || new URL(publicUrl).hostname === "localhost" : true);
  const ttl = o.sessionTtlMs ?? 30 * 24 * 3600_000; // [guess] 30 days
  const ceremonies = new Map<string, Ceremony>();
  const starts = new Map<string, { n: number; windowStart: number }>();
  /** A fixed one-minute window per client address; false when over the limit. */
  const allowStart = (req: Request): boolean => {
    const key = clientAddress(req, o.trustedProxy);
    const t = now();
    const w = starts.get(key);
    if (!w || t - w.windowStart >= 60_000) {
      if (starts.size > 50_000) starts.clear();
      starts.set(key, { n: 1, windowStart: t });
      return true;
    }
    w.n += 1;
    return w.n <= (o.ceremoniesPerMinute ?? CEREMONIES_PER_MINUTE);
  };

  // T-27b: fixed origins, else PUBLIC_URL, else (dev) the request's own origin,
  // read from forwarded headers only when a trusted proxy sent them.
  const originsFor = (req: Request): string[] => o.origins ?? (publicUrl ? [publicUrl] : [requestOrigin(req, o.trustedProxy)]);
  const rpIdFor = (origins: string[]): string => o.rpID ?? new URL(origins[0]!).hostname;

  // T-26d: the session cookie is SameSite=Strict, so no request a page of another site (or a sandboxed,
  // opaque-origin game build) starts carries it, top-level navigations included. The OAuth state cookie
  // stays Lax (the provider's redirect back is a cross-site navigation) and so does the device id.
  const cookie = (name: string, value: string, maxAgeS: number, path = "/") =>
    `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAgeS}; HttpOnly; SameSite=${name === SESSION_COOKIE ? "Strict" : "Lax"}${secure ? "; Secure" : ""}`;

  const sessionOf = (req: Request) => sessionByToken(parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? "");
  const sessionByToken = (token: string) => {
    const s = store.session(token);
    if (!s) return undefined;
    const account = store.account(s.accountId);
    return account ? { token, csrf: s.csrf, account } : undefined;
  };

  /** Ends any old session and starts a brand-new one (new random id): no fixation. */
  const signIn = (req: Request, res: Response, accountId: string, also?: string) => {
    const old = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (old) store.deleteSession(old);
    if (also && also !== old) store.deleteSession(also);
    const s = store.createSession(accountId, ttl);
    res.append("set-cookie", cookie(SESSION_COOKIE, s.token, Math.floor(ttl / 1000)));
    return s;
  };

  /** T-32a: this browser's device id (cookie), made and set when missing. */
  const deviceOf = (req: Request, res: Response): { deviceId: string; label: string } => {
    let id = parseCookies(req.headers.cookie)[DEVICE_COOKIE] ?? "";
    if (!DEVICE_ID.test(id)) {
      id = `d_${newSecret().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32)}`;
      res.append("set-cookie", cookie(DEVICE_COOKIE, id, 400 * 24 * 3600));
    }
    return { deviceId: id, label: deviceLabel(req.get("user-agent")) };
  };

  const publicAccount = (a: Account) => ({
    id: a.id,
    displayName: a.displayName,
    avatarUrl: avatarUrl(a.id, a.avatar),
    createdAt: a.createdAt,
    isAdmin: a.isAdmin,
    passkeys: store.passkeysOf(a.id).length,
    linked: store.identitiesOf(a.id).map((i) => i.provider),
  });

  const providerList = () => [{ id: "passkey", label: "Passkey" }, ...providers.map((p) => ({ id: p.id, label: p.label }))];

  // ---------------------------------------------------------------- guards

  /** CSRF layer 1, every mutating route: JSON only, allowed Origin, not cross-site. */
  const sameOriginJson = (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    if (!req.is("application/json")) return void res.status(415).json({ error: "send JSON" });
    const origin = req.get("origin");
    if (!origin || !originsFor(req).includes(origin)) return void res.status(403).json({ error: "bad origin" });
    const site = req.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return void res.status(403).json({ error: "cross-site request" });
    next();
  };

  type Signed = NonNullable<ReturnType<typeof sessionOf>>;
  /** Signed-in routes; mutating ones also need the session's CSRF token (layer 2). */
  const signedIn = (req: Request, res: Response): Signed | undefined => {
    const s = sessionOf(req);
    if (!s) return void res.status(401).json({ error: "sign in first" });
    if (req.method !== "GET" && !safeEqual(req.get("x-csrf-token") ?? "", s.csrf)) {
      return void res.status(403).json({ error: "missing or wrong CSRF token" });
    }
    return s;
  };

  const newCeremony = (c: Omit<Ceremony, "expiresAt">): string => {
    const t = now();
    for (const [id, x] of ceremonies) if (x.expiresAt <= t) ceremonies.delete(id);
    while (ceremonies.size >= MAX_CEREMONIES) ceremonies.delete(ceremonies.keys().next().value!);
    const id = newSecret();
    ceremonies.set(id, { ...c, expiresAt: t + CEREMONY_TTL_MS });
    return id;
  };
  /** Single use: a ceremony is gone once anyone tries it. */
  const takeCeremony = (id: string, kind: Ceremony["kind"]): Ceremony | undefined => {
    const c = ceremonies.get(id);
    ceremonies.delete(id);
    return c && c.kind === kind && c.expiresAt > now() ? c : undefined;
  };

  // ------------------------------------------------------------------ claim

  /**
   * T-32a: a claimed member seat stops answering to its guest token: the guest
   * tokens go and this browser gets a new token bound to its device (returned
   * as `tokens`). The host token is the party's own and stays.
   */
  const claimSeats = (accountId: string, seats: Seat[], device?: { deviceId: string; label: string }) => {
    const tokens: { partyId: string; memberId: string; memberToken: string }[] = [];
    const rebind = (seat: Seat, memberId: string) => {
      if (!("memberToken" in seat) || !device || !o.parties.revokeGuestTokens) return;
      const memberToken = o.parties.issueMemberToken(seat.partyId, memberId, device);
      o.parties.revokeGuestTokens(seat.partyId, memberId, seat.memberToken);
      tokens.push({ partyId: seat.partyId, memberId, memberToken });
    };
    const linked: { partyId: string; memberId: string; role: "host" | "member" }[] = [];
    const already: { partyId: string; memberId: string }[] = [];
    const refused: { partyId: string; reason: "bad-token" | "claimed-by-another-account" }[] = [];
    for (const seat of seats) {
      let memberId: string | undefined;
      let role: "host" | "member" = "member";
      if ("hostToken" in seat) {
        memberId = o.parties.hostForToken(seat.partyId, seat.hostToken);
        role = "host";
      } else {
        memberId = o.parties.memberForToken(seat.partyId, seat.memberToken);
        if (memberId && o.parties.hostOf(seat.partyId) === memberId) role = "host";
      }
      if (!memberId) {
        refused.push({ partyId: seat.partyId, reason: "bad-token" });
        continue;
      }
      const r = store.linkMember(accountId, seat.partyId, memberId, role);
      if (r === "linked") linked.push({ partyId: seat.partyId, memberId, role });
      else if (r === "already") already.push({ partyId: seat.partyId, memberId });
      else refused.push({ partyId: seat.partyId, reason: "claimed-by-another-account" });
      if (r === "linked" || r === "already") rebind(seat, memberId);
    }
    return { linked, already, refused, tokens };
  };

  // ----------------------------------------------------------------- router

  const router = express.Router();
  router.use(express.json({ limit: "64kb" }));
  router.use(sameOriginJson);

  router.get("/me", (req, res) => {
    const s = sessionOf(req);
    res.set("cache-control", "no-store");
    res.json({ account: s ? publicAccount(s.account) : null, csrfToken: s?.csrf ?? null, providers: providerList() });
  });

  router.patch("/me", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const body = PatchMeBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    store.setDisplayName(s.account.id, body.data.displayName);
    res.json({ account: publicAccount(store.account(s.account.id)!) });
  });

  router.get("/providers", (_req, res) => void res.json({ providers: providerList() }));

  router.post("/passkey/register/options", async (req, res) => {
    if (!allowStart(req)) return void res.status(429).json({ error: "too many passkey requests, wait a minute" });
    const body = RegisterOptionsBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const cookieSession = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    // Signed in: this adds a device to the account, so it is a CSRF-guarded action.
    const s = cookieSession ? sessionOf(req) : undefined;
    if (s && !signedIn(req, res)) return;
    const origins = originsFor(req);
    const rpID = rpIdFor(origins);
    const accountId = s?.account.id ?? newAccountId();
    const displayName = s?.account.displayName ?? body.data.displayName ?? "Player";
    const options = await generateRegistrationOptions({
      rpName: o.rpName ?? "BuildParty",
      rpID,
      userName: displayName,
      userDisplayName: displayName,
      userID: new TextEncoder().encode(accountId),
      attestationType: "none",
      excludeCredentials: s ? store.passkeysOf(s.account.id).map((p) => ({ id: p.id, transports: JSON.parse(p.transports) as string[] })) : [],
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    const ceremonyId = newCeremony({ kind: "register", challenge: options.challenge, origins, rpID, accountId, newAccount: s ? undefined : { displayName } });
    res.json({ ceremonyId, options, addingDevice: !!s });
  });

  router.post("/passkey/register/verify", async (req, res) => {
    const body = RegisterVerifyBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const c = takeCeremony(body.data.ceremonyId, "register");
    if (!c || !c.accountId) return void res.status(400).json({ error: "this passkey request expired, try again" });
    // Adding a device needs the same signed-in account (and its CSRF token) that started it.
    if (!c.newAccount) {
      const s = signedIn(req, res);
      if (!s) return;
      if (s.account.id !== c.accountId) return void res.status(403).json({ error: "signed in as someone else" });
    }
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response: body.data.response as unknown as RegistrationResponseJSON,
        expectedChallenge: c.challenge,
        expectedOrigin: c.origins,
        expectedRPID: c.rpID,
        requireUserVerification: false,
      });
      if (!v.verified) throw new Error("not verified");
      info = v.registrationInfo;
    } catch (e) {
      return void res.status(400).json({ error: `passkey not accepted: ${e instanceof Error ? e.message : String(e)}` });
    }
    if (store.passkey(info.credential.id)) return void res.status(409).json({ error: "this passkey is already registered" });
    const deviceName = body.data.deviceName ?? (info.credentialDeviceType === "multiDevice" ? "Synced passkey" : "This device");
    try {
      o.sqlite.transaction(() => {
        if (c.newAccount) {
          store.createAccount({ id: c.accountId!, displayName: c.newAccount.displayName, avatar: newAvatarSeed(), isAdmin: false });
          store.syncAdmins(o.adminIds ?? []);
        }
        store.addPasskey({
          id: info.credential.id,
          accountId: c.accountId!,
          publicKey: Buffer.from(info.credential.publicKey).toString("base64url"),
          counter: info.credential.counter,
          transports: JSON.stringify(info.credential.transports ?? []),
          deviceName,
        });
      })();
    } catch (e) {
      // Two verifies of one passkey at once: the primary key lets one through.
      if (/UNIQUE|PRIMARY KEY/i.test(String(e))) return void res.status(409).json({ error: "this passkey is already registered" });
      throw e;
    }
    const session = c.newAccount ? signIn(req, res, c.accountId) : undefined;
    const claimed = body.data.claim?.length ? claimSeats(c.accountId, body.data.claim, deviceOf(req, res)) : undefined;
    res.status(c.newAccount ? 201 : 200).json({
      account: publicAccount(store.account(c.accountId)!),
      csrfToken: session?.csrf ?? sessionOf(req)?.csrf ?? null,
      claimed,
    });
  });

  router.post("/passkey/login/options", async (req, res) => {
    if (!allowStart(req)) return void res.status(429).json({ error: "too many passkey requests, wait a minute" });
    const origins = originsFor(req);
    const rpID = rpIdFor(origins);
    const options = await generateAuthenticationOptions({ rpID, userVerification: "preferred" });
    res.json({ ceremonyId: newCeremony({ kind: "login", challenge: options.challenge, origins, rpID }), options });
  });

  router.post("/passkey/login/verify", async (req, res) => {
    const body = LoginVerifyBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const c = takeCeremony(body.data.ceremonyId, "login");
    if (!c) return void res.status(400).json({ error: "this sign-in request expired, try again" });
    const pk = store.passkey(body.data.response.id);
    if (!pk) return void res.status(401).json({ error: "unknown passkey" });
    try {
      const v = await verifyAuthenticationResponse({
        response: body.data.response as unknown as AuthenticationResponseJSON,
        expectedChallenge: c.challenge,
        expectedOrigin: c.origins,
        expectedRPID: c.rpID,
        credential: { id: pk.id, publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64url")), counter: pk.counter, transports: JSON.parse(pk.transports) as string[] },
        requireUserVerification: false,
      });
      if (!v.verified) throw new Error("not verified");
      store.usePasskey(pk.id, v.authenticationInfo.newCounter);
    } catch (e) {
      return void res.status(401).json({ error: `sign-in failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    const s = signIn(req, res, pk.accountId);
    res.json({ account: publicAccount(store.account(pk.accountId)!), csrfToken: s.csrf });
  });

  router.get("/passkeys", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    res.json({ passkeys: store.passkeysOf(s.account.id).map((p) => ({ deviceName: p.deviceName, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })) });
  });

  router.post("/logout", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    store.deleteSession(s.token);
    res.append("set-cookie", cookie(SESSION_COOKIE, "", 0));
    res.status(204).end();
  });

  router.post("/claim", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const body = ClaimBody.safeParse(req.body ?? {});
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    const r = claimSeats(s.account.id, body.data.seats, deviceOf(req, res));
    const status = r.linked.length || r.already.length ? 200 : r.refused.some((x) => x.reason === "claimed-by-another-account") ? 409 : 400;
    res.status(status).json(r);
  });

  router.get("/me/games", async (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const rows = store.membersOf(s.account.id);
    const games: GameSummary[] = [];
    for (const r of rows) {
      const sum = await o.parties.summary(r.partyId, r.memberId);
      if (sum) games.push({ ...sum, role: r.role, memberId: r.memberId });
    }
    games.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
    res.set("cache-control", "no-store");
    res.json({ games });
  });

  router.post("/me/games/:partyId/continue", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const partyId = String(req.params.partyId);
    const row = store.membersOf(s.account.id).find((m) => m.partyId === partyId);
    if (!row) return void res.status(404).json({ error: "not one of your games" });
    const memberToken = o.parties.issueMemberToken(partyId, row.memberId, deviceOf(req, res));
    res.json({ partyId, memberId: row.memberId, memberToken, role: row.role });
  });

  // T-32a "My devices": every device signed in to one of this account's seats.
  router.get("/me/devices", async (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const current = parseCookies(req.headers.cookie)[DEVICE_COOKIE];
    const byId = new Map<string, { id: string; label: string; current: boolean; active: boolean; lastUsedAt: number; createdAt: number; games: { partyId: string; title: string }[] }>();
    for (const m of store.membersOf(s.account.id)) {
      const list = o.parties.devices?.(m.partyId, m.memberId) ?? [];
      if (!list.length) continue;
      const title = (await o.parties.summary(m.partyId, m.memberId))?.title ?? m.partyId;
      for (const d of list) {
        const e = byId.get(d.id) ?? { id: d.id, label: d.label ?? "Browser that joined by invite", current: d.id === current, active: false, lastUsedAt: 0, createdAt: d.createdAt, games: [] };
        e.active ||= d.active;
        e.lastUsedAt = Math.max(e.lastUsedAt, d.lastUsedAt);
        e.createdAt = Math.min(e.createdAt, d.createdAt);
        e.games.push({ partyId: m.partyId, title });
        byId.set(d.id, e);
      }
    }
    res.set("cache-control", "no-store");
    res.json({ devices: [...byId.values()].sort((a, b) => b.lastUsedAt - a.lastUsedAt) });
  });

  router.delete("/me/devices/:id", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    const id = String(req.params.id);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return void res.status(404).json({ error: "no such device" });
    let n = 0;
    for (const m of store.membersOf(s.account.id)) if (o.parties.revokeDevice?.(m.partyId, m.memberId, id)) n++;
    if (!n) return void res.status(404).json({ error: "no such device" });
    res.status(204).end();
  });

  router.get("/avatar/:file", (req, res) => {
    const m = /^(a_[A-Za-z0-9]{1,40})\.svg$/.exec(String(req.params.file));
    const a = m ? store.account(m[1]!) : undefined;
    if (!a) return void res.status(404).end();
    res.type("image/svg+xml").set("cache-control", "public, max-age=86400").send(avatarSvg(a.avatar));
  });

  router.get("/admin/summary", (req, res) => {
    const s = signedIn(req, res);
    if (!s) return;
    if (!s.account.isAdmin) return void res.status(403).json({ error: "admins only" });
    res.json({ accounts: store.accountCount() });
  });

  // ------------------------------------------------------------------ OAuth

  const provider = (req: Request, res: Response): AuthProvider | undefined => {
    const p = providers.find((x) => x.id === String(req.params.provider));
    if (!p) res.status(404).json({ error: "this sign-in option is not set up" });
    return p;
  };
  const callbackUrl = (req: Request, p: AuthProvider) => `${originsFor(req)[0]}/auth/oauth/${p.id}/callback`;

  /**
   * T-26d: bp_session is SameSite=Strict, so the provider's redirect back (a cross-site navigation)
   * arrives without it. The session that started the flow (start is a same-site navigation and
   * carries it) is remembered by its state for 10 minutes, so linking adds to that account and
   * signing in ends that session, as before.
   */
  const linking = new Map<string, { token: string; until: number }>();
  const LINK_MS = 600_000;
  const LINK_MAX = o.oauthLinksMax ?? 10_000;

  router.get("/oauth/:provider/start", (req, res) => {
    const p = provider(req, res);
    if (!p) return;
    const state = newSecret();
    const now = Date.now();
    const current = sessionOf(req);
    // Expired entries go, and so does this session's older flow (one per session: no account can fill the map).
    for (const [k, v] of linking) if (v.until <= now || v.token === current?.token) linking.delete(k);
    if (current) {
      // Full: refuse rather than carry on unlinked (that would sign the person into a new account).
      if (linking.size >= LINK_MAX) return void res.status(503).json({ error: "too many sign-ins in progress, try again in a few minutes" });
      linking.set(state, { token: current.token, until: now + LINK_MS });
    }
    res.append("set-cookie", cookie(OAUTH_COOKIE, state, 600, `/auth/oauth/${p.id}`));
    res.redirect(302, p.authorizeUrl(state, callbackUrl(req, p)));
  });

  router.get("/oauth/:provider/callback", async (req, res) => {
    const p = provider(req, res);
    if (!p) return;
    const expected = parseCookies(req.headers.cookie)[OAUTH_COOKIE] ?? "";
    res.append("set-cookie", cookie(OAUTH_COOKIE, "", 0, `/auth/oauth/${p.id}`));
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!expected || !safeEqual(state, expected)) return void res.status(400).json({ error: "sign-in link expired or was not started here" });
    const started = linking.get(state);
    linking.delete(state);
    const startedToken = started && started.until > Date.now() ? started.token : undefined;
    if (!code) return void res.status(400).json({ error: "the provider sent no code" });
    let profile;
    try {
      profile = await p.exchange(code, callbackUrl(req, p));
    } catch (e) {
      return void res.status(502).json({ error: `${p.label} sign-in failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    let accountId = store.identity(p.id, profile.providerUserId);
    const current = sessionOf(req) ?? (startedToken ? sessionByToken(startedToken) : undefined);
    if (!accountId) {
      const target = current ? current.account.id : newAccountId();
      // Create (when needed) and link in one transaction, so a lost race leaves no orphan account.
      const linked = o.sqlite.transaction(() => {
        if (!current) store.createAccount({ id: target, displayName: profile.displayName, avatar: profile.avatarUrl ?? newAvatarSeed(), isAdmin: false });
        const r = store.linkIdentity(p.id, profile.providerUserId, target);
        if (r === "taken") throw new Error("taken");
        if (!current) store.syncAdmins(o.adminIds ?? []);
        return r;
      });
      try {
        linked();
      } catch (e) {
        if (e instanceof Error && e.message === "taken") return void res.status(409).json({ error: "already linked elsewhere" });
        throw e;
      }
      accountId = target;
    }
    signIn(req, res, accountId, startedToken);
    res.redirect(302, "/me/games");
  });

  return {
    router,
    store,
    accountFor: (req) => sessionOf(req)?.account,
    requireAccount: (req, res) => {
      let ok = false;
      sameOriginJson(req, res, () => {
        ok = true;
      });
      if (!ok) return undefined;
      return signedIn(req, res)?.account;
    },
  };
}
