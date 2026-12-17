/**
 * T-27b: accounts behind a TLS proxy (Fly, Cloudflare). The origin, passkey
 * domain and cookies come from PUBLIC_URL; X-Forwarded-* count only from a
 * configured TRUSTED_PROXY; production without PUBLIC_URL fails at boot.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Browser, startApp, type Reply, type TestApp } from "./helpers.ts";
import { SoftKey } from "./softkey.ts";
import { deployOriginFromEnv, parseTrustedProxy } from "../src/index.ts";

const PUBLIC = "https://party.example.com";

/** A browser on https://party.example.com whose requests reach the server through a proxy that adds X-Forwarded-*. */
class ProxiedBrowser extends Browser {
  forwarded: Record<string, string>;
  constructor(base: string, origin = PUBLIC, forwarded: Record<string, string> = { "x-forwarded-proto": "https", "x-forwarded-host": "party.example.com", "x-forwarded-for": "203.0.113.7" }) {
    super(base, origin);
    this.key = new SoftKey(origin);
    this.forwarded = forwarded;
  }
  override req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
    return super.req(method, path, body, { ...this.forwarded, ...extra });
  }
}

const apps: TestApp[] = [];
after(async () => {
  for (const a of apps) await a.close();
});
/** No fixed origins (unlike the other suites): the server must work them out itself. */
async function app(over: Parameters<typeof startApp>[0]) {
  const a = await startApp({ origins: undefined, ...over });
  apps.push(a);
  return a;
}

// ------------------------------------------------------------- boot settings

test("production without PUBLIC_URL fails at boot with a clear error", () => {
  assert.throws(() => deployOriginFromEnv({ NODE_ENV: "production" }), /PUBLIC_URL is required in production/);
  assert.throws(() => deployOriginFromEnv({ NODE_ENV: "production", PUBLIC_URL: "" }), /PUBLIC_URL is required/);
});

test("dev without PUBLIC_URL is fine (Host fallback)", () => {
  assert.deepEqual(deployOriginFromEnv({}), { publicUrl: undefined, trustedProxy: undefined });
  assert.deepEqual(deployOriginFromEnv({ NODE_ENV: "development" }), { publicUrl: undefined, trustedProxy: undefined });
});

test("PUBLIC_URL must be an http(s) origin; a trailing slash is trimmed", () => {
  assert.equal(deployOriginFromEnv({ NODE_ENV: "production", PUBLIC_URL: "https://party.example.com/" }).publicUrl, PUBLIC);
  assert.throws(() => deployOriginFromEnv({ PUBLIC_URL: "party.example.com" }), /PUBLIC_URL/);
  assert.throws(() => deployOriginFromEnv({ PUBLIC_URL: "ftp://party.example.com" }), /PUBLIC_URL/);
  assert.throws(() => deployOriginFromEnv({ PUBLIC_URL: "https://party.example.com/app" }), /PUBLIC_URL/);
});

test("TRUSTED_PROXY: addresses, CIDR ranges, loopback and private keywords, IPv4-mapped IPv6", () => {
  const t = parseTrustedProxy("10.1.2.3, 172.16.0.0/12, fdaa::/16, loopback")!;
  assert.ok(t("10.1.2.3"));
  assert.ok(t("::ffff:10.1.2.3"));
  assert.ok(t("172.19.4.5"));
  assert.ok(t("fdaa:0:1::3"));
  assert.ok(t("127.0.0.1"));
  assert.ok(t("::1"));
  assert.ok(!t("10.1.2.4"));
  assert.ok(!t("203.0.113.7"));
  assert.ok(parseTrustedProxy("private")!("192.168.1.1"));
  assert.equal(parseTrustedProxy(""), undefined);
  assert.equal(parseTrustedProxy(undefined), undefined);
  assert.throws(() => parseTrustedProxy("not-an-ip"), /TRUSTED_PROXY/);
  assert.throws(() => parseTrustedProxy("10.0.0.0/99"), /TRUSTED_PROXY/);
});

// ---------------------------------------------------- proxied HTTPS request

test("behind a trusted TLS proxy with PUBLIC_URL: origin check and passkey registration pass, cookie is Secure", async () => {
  const a = await app({ publicUrl: PUBLIC, trustedProxy: parseTrustedProxy("loopback") });
  const b = new ProxiedBrowser(a.base);
  const o = await b.req("POST", "/auth/passkey/register/options", { displayName: "Pia" });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.options.rp.id, "party.example.com", "passkey domain from PUBLIC_URL, not the Host header");
  const v = await b.req("POST", "/auth/passkey/register/verify", { ceremonyId: o.json.ceremonyId, response: b.key.register(o.json.options) });
  assert.equal(v.status, 201, JSON.stringify(v.json));
  const set = v.headers.getSetCookie().find((c) => c.startsWith("bp_session="))!;
  assert.match(set, /; Secure/);
  assert.equal((await b.req("GET", "/auth/me")).json.account.displayName, "Pia");
  // And sign-in on the same origin.
  await b.req("POST", "/auth/logout", {});
  assert.equal((await b.login()).status, 200);
});

test("PUBLIC_URL wins even when the proxy forwards a different host", async () => {
  const a = await app({ publicUrl: PUBLIC, trustedProxy: parseTrustedProxy("loopback") });
  const evil = new ProxiedBrowser(a.base, "https://evil.example", { "x-forwarded-proto": "https", "x-forwarded-host": "evil.example" });
  assert.equal((await evil.req("POST", "/auth/passkey/register/options", { displayName: "Eve" })).status, 403);
});

test("PUBLIC_URL alone (no proxy configured) still passes the origin check for the public origin", async () => {
  const a = await app({ publicUrl: PUBLIC });
  const b = new ProxiedBrowser(a.base, PUBLIC, {});
  const r = await b.register("Noor");
  assert.equal(r.status, 201, JSON.stringify(r.json));
});

test("without PUBLIC_URL, a trusted proxy's X-Forwarded-Proto and X-Forwarded-Host give the origin (dev behind a tunnel)", async () => {
  const a = await app({ trustedProxy: parseTrustedProxy("127.0.0.1, ::1") });
  const b = new ProxiedBrowser(a.base);
  const o = await b.req("POST", "/auth/passkey/register/options", { displayName: "Tia" });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.options.rp.id, "party.example.com");
});

// ----------------------------------------------------- untrusted forwarders

test("forwarded headers from an untrusted source are ignored", async () => {
  // The proxy list names some other address, so this loopback client is not trusted.
  const a = await app({ trustedProxy: parseTrustedProxy("10.9.9.9") });
  const spoof = new ProxiedBrowser(a.base);
  assert.equal((await spoof.req("POST", "/auth/passkey/register/options", { displayName: "Sam" })).status, 403, "X-Forwarded-Host ignored");
  // The request's own origin still works (dev Host fallback), and the passkey domain is the Host's.
  const direct = new ProxiedBrowser(a.base, a.base, { "x-forwarded-proto": "https", "x-forwarded-host": "party.example.com" });
  direct.key = new SoftKey(a.base);
  const o = await direct.req("POST", "/auth/passkey/register/options", { displayName: "Dee" });
  assert.equal(o.status, 200);
  assert.equal(o.json.options.rp.id, "localhost");
});

test("with no TRUSTED_PROXY at all, forwarded headers are ignored", async () => {
  const a = await app({});
  const spoof = new ProxiedBrowser(a.base);
  assert.equal((await spoof.req("POST", "/auth/passkey/register/options", { displayName: "Sam" })).status, 403);
});

test("rate limit: per client behind a trusted proxy, and X-Forwarded-For cannot be spoofed to dodge it", async () => {
  const limited = (trusted: string | undefined) => app({ publicUrl: PUBLIC, trustedProxy: parseTrustedProxy(trusted), ceremoniesPerMinute: 2 });
  const start = (base: string, xff: string) =>
    new ProxiedBrowser(base, PUBLIC, { "x-forwarded-proto": "https", "x-forwarded-host": "party.example.com", "x-forwarded-for": xff }).req("POST", "/auth/passkey/login/options", {});

  const behind = await limited("loopback");
  for (let i = 0; i < 2; i++) assert.equal((await start(behind.base, "198.51.100.1")).status, 200);
  assert.equal((await start(behind.base, "198.51.100.1")).status, 429, "one person is limited");
  assert.equal((await start(behind.base, "198.51.100.2")).status, 200, "another person behind the same proxy is not");
  // The proxy appends the real peer: only the last hop counts, so a client-sent first entry changes nothing.
  assert.equal((await start(behind.base, "1.2.3.4, 198.51.100.1")).status, 429);

  const open = await limited(undefined);
  for (let i = 0; i < 2; i++) assert.equal((await start(open.base, `192.0.2.${i}`)).status, 200);
  assert.equal((await start(open.base, "192.0.2.99")).status, 429, "untrusted X-Forwarded-For does not make a new client");
});

// ------------------------------------------------- review follow-ups (T-27b)

test("production refuses a plain-http PUBLIC_URL off localhost (the cookie would lose Secure)", () => {
  assert.throws(() => deployOriginFromEnv({ NODE_ENV: "production", PUBLIC_URL: "http://party.example.com" }), /https/);
  assert.equal(deployOriginFromEnv({ NODE_ENV: "production", PUBLIC_URL: "http://localhost:2567" }).publicUrl, "http://localhost:2567");
  assert.equal(
    deployOriginFromEnv({ NODE_ENV: "production", PUBLIC_URL: "http://party.example.com", AUTH_INSECURE_COOKIES: "1" }).publicUrl,
    "http://party.example.com",
    "explicit opt-out still allowed",
  );
  assert.equal(deployOriginFromEnv({ PUBLIC_URL: "http://party.example.com" }).publicUrl, "http://party.example.com", "dev is fine");
});

test("TRUSTED_PROXY: Object.prototype names give the clear error, not a TypeError", () => {
  for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.throws(() => parseTrustedProxy(name), /TRUSTED_PROXY/, name);
  }
});

test("without PUBLIC_URL, X-Forwarded-Proto from a proxy chain uses the first (client-facing) scheme", async () => {
  const a = await app({ trustedProxy: parseTrustedProxy("loopback") });
  const b = new ProxiedBrowser(a.base, PUBLIC, { "x-forwarded-proto": "https, http", "x-forwarded-host": "party.example.com" });
  assert.equal((await b.req("POST", "/auth/passkey/register/options", { displayName: "Cy" })).status, 200);
});
