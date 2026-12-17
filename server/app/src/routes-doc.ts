/**
 * T-41: writes docs/ops/routes.md from the route inventory in src/limits.ts.
 * Run `npm run routes` in server/app after adding or changing a route;
 * tests/routes-inventory.test.ts fails while the doc is stale or a route in the
 * code has no inventory entry.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_LIMITS, DEFAULT_PARTY_CREATE, ROUTE_CLASSES, ROUTES, SERVER_TIMEOUTS, WS_MESSAGES, WS_ROUTES, type ClassLimit } from "./limits.ts";

export const ROUTES_DOC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "ops", "routes.md");

const kb = (n: number) => (n >= 1024 * 1024 ? `${n / (1024 * 1024)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const rate = (l: ClassLimit) => `${l.perMinute}/min, burst ${l.burst}`;

export function routesMarkdown(): string {
  const out: string[] = [];
  out.push("# Route inventory", "");
  out.push(
    "Generated from `server/app/src/limits.ts` by `npm run routes` (in `server/app`). Do not edit by hand:",
    "`server/app/tests/routes-inventory.test.ts` fails when a route in the code has no entry there, or when this file is stale (T-41).",
    "",
  );
  out.push("## How limits work", "");
  out.push(
    "- One guard (`RequestGuard`) sits in front of the HTTP server: every request and WebSocket upgrade passes it before Express, Colyseus's `/matchmake` routes or the `/play` proxy see it.",
    "- Each route has a class. Limits are token buckets per client address (the trusted-proxy address from T-27b; IPv6 per /64) and, where the request names one, per account (session cookie) or member (Bearer token). Past either: 429 with `Retry-After`.",
    "- Body caps come from `Content-Length` before a byte is read: past the route's cap, 413. A body without a length (chunked) gets 411.",
    "- Slow clients: the whole body must arrive within the class's deadline (408); the server also has a headers timeout and a request timeout.",
    "- Paths no route answers: GET is `static`, anything else `write`.",
    "- Refusals are counted in `/metrics` as `bp_http_refused_total{class,status}`.",
    "- Route-specific limits that also apply (they stay where they are) are named in the Auth column.",
    "",
  );
  out.push("## Route classes", "");
  out.push("| Class | Per client | Per account or member | Body cap | Body deadline |", "|---|---|---|---|---|");
  for (const c of ROUTE_CLASSES) {
    const l = DEFAULT_LIMITS[c];
    out.push(`| ${c} | ${rate(l)} | ${l.perAccount ? `${l.perAccount.perMinute}/min, burst ${l.perAccount.burst}` : "none"} | ${c === "ws" ? "n/a" : kb(l.bodyBytes)} | ${l.bodyTimeoutMs / 1000} s |`);
  }
  out.push("");
  out.push(
    `Party creation (\`POST /parties\`, \`POST /games/:id/remix\`) also has its own limit: ${DEFAULT_PARTY_CREATE.perClient}/min per client, ${DEFAULT_PARTY_CREATE.perPrefix48}/min per IPv6 /48, ${DEFAULT_PARTY_CREATE.global}/min for the whole server.`,
    "",
    `Server timeouts: headers ${SERVER_TIMEOUTS.headersTimeoutMs / 1000} s, whole request ${SERVER_TIMEOUTS.requestTimeoutMs / 1000} s, keep-alive ${SERVER_TIMEOUTS.keepAliveTimeoutMs / 1000} s.`,
    "",
    "Every limiter's key map is bounded (10,000 keys; idle keys are dropped first, then the oldest half).",
    "",
  );
  out.push("## HTTP routes", "");
  out.push("| Method | Path | Class | Auth | Body cap | Owner | Defined in |", "|---|---|---|---|---|---|---|");
  const sorted = [...ROUTES].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  for (const r of sorted) {
    const body = r.method === "GET" ? "none read" : kb(r.bodyBytes ?? DEFAULT_LIMITS[r.class].bodyBytes);
    out.push(`| ${r.method} | \`${r.path}\` | ${r.class} | ${r.auth} | ${body} | ${r.owner} | \`${r.file}\` |`);
  }
  out.push("");
  out.push("## WebSocket endpoints", "");
  out.push("| Endpoint | What | Auth | Caps | Owner |", "|---|---|---|---|---|");
  for (const w of WS_ROUTES) out.push(`| \`${w.path}\` | ${w.what} | ${w.auth} | ${w.caps} | ${w.owner} |`);
  out.push("");
  out.push("## Party room messages (client to server)", "");
  out.push("Every message counts against the room limit (per connection and per member). Extra limits:", "");
  out.push("| Message | Limit |", "|---|---|");
  for (const [type, note] of Object.entries(WS_MESSAGES)) out.push(`| \`${type}\` | ${note} |`);
  out.push("");
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(ROUTES_DOC, routesMarkdown());
  console.log(`wrote ${ROUTES_DOC}`);
}
