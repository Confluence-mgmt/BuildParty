/**
 * T-27b: where requests come from, safely behind a TLS proxy.
 *
 * - PUBLIC_URL is the site's origin. In production it is required (boot fails
 *   without it); the origin check, the passkey domain (rpID) and the cookie's
 *   Secure flag all come from it. In dev the request's own origin is used.
 * - X-Forwarded-Proto, X-Forwarded-Host and X-Forwarded-For count only when
 *   the TCP peer is a configured TRUSTED_PROXY; from anyone else they are
 *   ignored, so a client cannot pick its own origin or rate-limit bucket.
 */
import { BlockList, isIP } from "node:net";
import type { Request } from "express";

/** True when the peer address is a trusted proxy. */
export type TrustedProxy = (address: string) => boolean;

// RFC 1918 plus IPv6 unique local (Fly's private network is fdaa::/16).
const PRIVATE = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"];
const KEYWORDS = new Map<string, string[]>([
  ["loopback", ["127.0.0.0/8", "::1/128"]],
  ["private", PRIVATE],
  ["uniquelocal", PRIVATE],
]);

/** "::ffff:10.0.0.1" -> "10.0.0.1"; anything else unchanged. */
function unmap(address: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return m ? m[1]! : address;
}

/**
 * TRUSTED_PROXY: comma-separated addresses, CIDR ranges and the keywords
 * `loopback` and `private` (alias `uniquelocal`). Empty or unset: trust no one.
 */
export function parseTrustedProxy(raw: string | undefined): TrustedProxy | undefined {
  const entries = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) return undefined;
  const list = new BlockList();
  const add = (entry: string) => {
    const [addr, bits, extra] = entry.split("/");
    const family = isIP(addr ?? "");
    if (!family || extra !== undefined) throw new Error(`TRUSTED_PROXY: "${entry}" is not an IP address, CIDR range, loopback or private`);
    const type = family === 4 ? "ipv4" : "ipv6";
    if (bits === undefined) return list.addAddress(addr!, type);
    const prefix = Number(bits);
    if (!/^\d+$/.test(bits) || prefix > (family === 4 ? 32 : 128)) throw new Error(`TRUSTED_PROXY: bad prefix in "${entry}"`);
    list.addSubnet(addr!, prefix, type);
  };
  for (const e of entries) for (const x of KEYWORDS.get(e.toLowerCase()) ?? [e]) add(x);
  return (address: string) => {
    const a = unmap(address);
    const family = isIP(a);
    return family !== 0 && list.check(a, family === 4 ? "ipv4" : "ipv6");
  };
}

/** PUBLIC_URL as a bare origin ("https://host[:port]"), or an error naming what is wrong. */
export function parsePublicUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`PUBLIC_URL must be a full origin like https://party.example.com, got "${raw}"`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`PUBLIC_URL must start with https:// (or http:// for local use), got "${raw}"`);
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash || u.username || u.password) {
    throw new Error(`PUBLIC_URL must be just the origin (no path, query or credentials), got "${raw}"`);
  }
  return u.origin;
}

export interface DeployOrigin {
  publicUrl?: string;
  trustedProxy?: TrustedProxy;
}

/** Reads PUBLIC_URL and TRUSTED_PROXY. Throws at boot when production has no PUBLIC_URL. */
export function deployOriginFromEnv(env: NodeJS.ProcessEnv): DeployOrigin {
  const raw = (env.PUBLIC_URL ?? "").trim();
  if (!raw && env.NODE_ENV === "production") {
    throw new Error(
      "PUBLIC_URL is required in production (NODE_ENV=production): set it to the site's public origin, e.g. https://buildparty.fly.dev. " +
        "Without it the origin check and passkeys follow the Host header, and every POST behind a TLS proxy returns 403.",
    );
  }
  const publicUrl = raw ? parsePublicUrl(raw) : undefined;
  // The session cookie's Secure flag follows PUBLIC_URL; never let production drop it by accident.
  if (publicUrl && env.NODE_ENV === "production" && env.AUTH_INSECURE_COOKIES !== "1") {
    const u = new URL(publicUrl);
    if (u.protocol !== "https:" && u.hostname !== "localhost") {
      throw new Error(`PUBLIC_URL must be https:// in production (got "${raw}"); set AUTH_INSECURE_COOKIES=1 only if you really serve plain http.`);
    }
  }
  return { publicUrl, trustedProxy: parseTrustedProxy(env.TRUSTED_PROXY) };
}

function hops(v: string | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
/** The last (proxy-appended) value of a comma-separated forwarded header: the address the trusted proxy saw. */
const lastHop = (v: string | undefined): string | undefined => hops(v).at(-1);
/** The first value: the scheme and host the browser used, as Express reads them. Dev only (production uses PUBLIC_URL). */
const firstHop = (v: string | undefined): string | undefined => hops(v)[0];

const peer = (req: Request): string => req.socket.remoteAddress ?? "";
const fromTrusted = (req: Request, trusted: TrustedProxy | undefined): boolean => !!trusted && trusted(peer(req));

/** The origin the browser used: forwarded headers from a trusted proxy, else the socket and Host header. */
export function requestOrigin(req: Request, trusted: TrustedProxy | undefined): string {
  const encrypted = (req.socket as { encrypted?: boolean }).encrypted === true;
  let proto = encrypted ? "https" : "http";
  let host = req.headers.host ?? "";
  if (fromTrusted(req, trusted)) {
    const p = firstHop(req.get("x-forwarded-proto"))?.toLowerCase();
    if (p === "https" || p === "http") proto = p;
    const h = firstHop(req.get("x-forwarded-host"));
    if (h) host = h;
  }
  return `${proto}://${host}`;
}

/** The client's address: the proxy-appended X-Forwarded-For hop from a trusted proxy, else the socket peer. */
export function clientAddress(req: Request, trusted: TrustedProxy | undefined): string {
  if (fromTrusted(req, trusted)) {
    const hop = lastHop(req.get("x-forwarded-for"));
    if (hop && isIP(unmap(hop))) return unmap(hop);
  }
  return unmap(peer(req)) || "?";
}
