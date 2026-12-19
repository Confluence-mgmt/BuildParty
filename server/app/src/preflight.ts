/**
 * `deploy/ops preflight` (T-44): is this server ready to be hosted?
 *
 * Run it where the server runs (inside the container, or `flyctl ssh
 * console -C "/app/deploy/ops preflight"`), so it sees the real environment.
 * It prints one line per check, PASS, FAIL or SKIP, and exits 1 on any FAIL.
 * SKIP means "off until Mike's key exists" (docs/launch.md); `--strict`
 * (the go-hosted bar) fails on a SKIP too.
 *
 * Checks: PUBLIC_URL, TRUSTED_PROXY, the data folder, backups on, off-site
 * backups (R2), the ObjectStore round trip, the admin account, the Anthropic
 * key, the legal pages, /metrics refusing anonymous requests, /health.
 */
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { objectStoreFromEnv } from "../../gamestore/src/objects.ts";

export type Status = "pass" | "fail" | "skip";
export interface Check {
  id: string;
  status: Status;
  detail: string;
}
export interface Report {
  ok: boolean;
  strict: boolean;
  checks: Check[];
}
export interface PreflightOptions {
  env: Record<string, string | undefined>;
  /** The running server (default http://127.0.0.1:$PORT). */
  base?: string;
  /** The repo or image root, for the legal pages (default: this file's parent folder). */
  root?: string;
  strict?: boolean;
  timeoutMs?: number;
}

/** The legal pages (T-42) the web app renders from docs/legal. */
export const LEGAL_PAGES = ["terms", "privacy", "cookies", "acceptable-use", "ai-content"];

/** Removes a folder only when it is empty (a live server may have written into it). */
function rmdirIfEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw e;
  }
}

const pass = (id: string, detail: string): Check => ({ id, status: "pass", detail });
const fail = (id: string, detail: string): Check => ({ id, status: "fail", detail });
const skip = (id: string, detail: string): Check => ({ id, status: "skip", detail });

function isLocalHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

function publicUrl(env: PreflightOptions["env"]): { check: Check; https: boolean; local: boolean } {
  const raw = env.PUBLIC_URL;
  if (!raw) return { check: fail("public-url", "PUBLIC_URL is not set (the server refuses to start in production without it)"), https: false, local: false };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { check: fail("public-url", `PUBLIC_URL is not a URL: ${raw}`), https: false, local: false };
  }
  const local = isLocalHost(u.hostname);
  if (u.pathname !== "/" || u.search || u.hash) return { check: fail("public-url", `PUBLIC_URL must be just the origin, got ${raw}`), https: false, local };
  if (u.protocol !== "https:" && !local) return { check: fail("public-url", `PUBLIC_URL must be https off localhost, got ${raw}`), https: false, local };
  return { check: pass("public-url", `${u.origin}${local ? " (local stack)" : ""}`), https: u.protocol === "https:", local };
}

async function fetchStatus(url: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<{ status: number; type: string } | { error: string }> {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    await r.arrayBuffer();
    return { status: r.status, type: r.headers.get("content-type") ?? "" };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function preflight(opts: PreflightOptions): Promise<Report> {
  const env = opts.env;
  const base = (opts.base ?? `http://127.0.0.1:${env.PORT || 2567}`).replace(/\/+$/, "");
  const root = resolve(opts.root ?? join(dirname(new URL(import.meta.url).pathname), "..", "..", ".."));
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const checks: Check[] = [];

  // Environment.
  const url = publicUrl(env);
  checks.push(url.check);
  if (env.TRUSTED_PROXY) checks.push(pass("trusted-proxy", `TRUSTED_PROXY=${env.TRUSTED_PROXY}`));
  else if (url.local || !url.https) checks.push(pass("trusted-proxy", "not needed: no TLS proxy in front of a local stack"));
  else checks.push(fail("trusted-proxy", "TRUSTED_PROXY is not set behind an https PUBLIC_URL: rate limits would count the proxy, not each person (deploy/fly.toml sets private)"));

  const dbPath = resolve(env.DATABASE_PATH || "./data/buildparty.sqlite");
  const dataDir = dirname(dbPath);
  try {
    accessSync(dataDir, constants.W_OK);
    checks.push(pass("data-dir", `${dataDir} is writable`));
  } catch {
    checks.push(fail("data-dir", `${dataDir} is missing or not writable (mount the data volume)`));
  }

  // Backups (T-40).
  const every = env.BACKUP_EVERY_MINUTES ?? "15";
  if (Number(every) > 0) checks.push(pass("backups", `every ${every} min, and one on shutdown`));
  else checks.push(fail("backups", `BACKUP_EVERY_MINUTES=${every}: backups are off`));
  const r2 = !!(env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET && (env.R2_ENDPOINT || env.R2_ACCOUNT_ID));
  checks.push(r2 ? pass("offsite-backups", `R2 bucket ${env.R2_BUCKET}`) : skip("offsite-backups", "backups stay on the data volume until the R2_ keys exist (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)"));

  // ObjectStore (T-28): a real round trip, R2 or the local folder.
  let probeDir: string | undefined;
  let cleanupLocal = () => {};
  try {
    const localDir = existsSync(dataDir) ? join(dataDir, "objects") : (probeDir = mkdtempSync(join("/tmp", "bp-preflight-")));
    const hadLocalDir = existsSync(localDir);
    // Never recursive: the running app may write its first object here meanwhile.
    cleanupLocal = () => { if (!hadLocalDir && !r2) rmdirIfEmpty(localDir); };
    const store = objectStoreFromEnv(env as NodeJS.ProcessEnv, localDir);
    const key = `preflight/${randomBytes(6).toString("hex")}`;
    const body = Buffer.from("preflight");
    await store.put(key, body);
    const back = await store.get(key);
    await store.delete(key);
    // Leave nothing behind on the data volume (the local store makes folders for a key).
    if (!r2) rmdirIfEmpty(join(localDir, "preflight"));
    if (back && back.equals(body)) checks.push(pass("object-store", `${store.describe}: put, get, delete ok${r2 ? "" : " (R2 off until its keys exist)"}`));
    else checks.push(fail("object-store", `${store.describe}: read back a different object`));
  } catch (e) {
    checks.push(fail("object-store", `not reachable: ${(e as Error).message}`));
  } finally {
    cleanupLocal();
    if (probeDir) rmSync(probeDir, { recursive: true, force: true });
  }

  // Keys only Mike can add.
  const admins = (env.ADMIN_ACCOUNT_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  checks.push(admins.length ? pass("admin", `${admins.length} admin account(s)`) : skip("admin", "no ADMIN_ACCOUNT_IDS: the /admin moderation queue and health page have no admin"));
  checks.push(env.ANTHROPIC_API_KEY ? pass("anthropic-key", "set (keep a spend limit on the key)") : skip("anthropic-key", "no ANTHROPIC_API_KEY: AI building is paused on this server"));

  // Over HTTP, against the running server.
  const health = await fetchStatus(`${base}/health`, timeoutMs);
  const up = "status" in health && health.status === 200;
  checks.push(up ? pass("health", `${base}/health 200`) : fail("health", `${base}/health: ${"error" in health ? health.error : health.status}`));

  const missing = LEGAL_PAGES.filter((p) => {
    const f = join(root, "docs", "legal", `${p}.md`);
    return !existsSync(f) || statSync(f).size < 100 || !readFileSync(f, "utf8").trim();
  });
  if (missing.length) checks.push(fail("legal-pages", `missing in ${join(root, "docs/legal")}: ${missing.join(", ")}`));
  else if (!up) checks.push(fail("legal-pages", "the server is not answering, so the pages were not checked"));
  else {
    const home = await fetchStatus(`${base}/`, timeoutMs);
    const servesWeb = "status" in home && home.status === 200 && home.type.includes("text/html");
    if (!servesWeb) checks.push(pass("legal-pages", `${LEGAL_PAGES.length} pages in docs/legal (this server serves no web build)`));
    else {
      const bad: string[] = [];
      for (const p of LEGAL_PAGES) {
        const r = await fetchStatus(`${base}/legal/${p}`, timeoutMs);
        if (!("status" in r) || r.status !== 200 || !r.type.includes("text/html")) bad.push(p);
      }
      checks.push(bad.length ? fail("legal-pages", `not served: /legal/${bad.join(", /legal/")}`) : pass("legal-pages", `${LEGAL_PAGES.length} pages in docs/legal, each served at /legal/<page>`));
    }
  }

  // /metrics (T-39): admins or METRICS_TOKEN only.
  const anon = await fetchStatus(`${base}/metrics`, timeoutMs);
  if (!("status" in anon)) checks.push(fail("metrics-protected", `${base}/metrics: ${anon.error}`));
  else if (anon.status === 200) checks.push(fail("metrics-protected", "/metrics answers anonymous requests"));
  else if (anon.status !== 401 && anon.status !== 403) checks.push(fail("metrics-protected", `/metrics answered ${anon.status}, expected 401 or 403`));
  else if (env.METRICS_TOKEN) {
    const withToken = await fetchStatus(`${base}/metrics`, timeoutMs, { authorization: `Bearer ${env.METRICS_TOKEN}` });
    const ok = "status" in withToken && withToken.status === 200;
    checks.push(ok ? pass("metrics-protected", `anonymous ${anon.status}, METRICS_TOKEN 200`) : fail("metrics-protected", "METRICS_TOKEN does not open /metrics"));
  } else checks.push(pass("metrics-protected", `anonymous ${anon.status} (admins only; METRICS_TOKEN not set)`));

  const strict = !!opts.strict;
  const ok = checks.every((c) => c.status === "pass" || (c.status === "skip" && !strict));
  return { ok, strict, checks };
}

export function formatReport(r: Report): string {
  const n = (s: Status) => r.checks.filter((c) => c.status === s).length;
  const lines = r.checks.map((c) => `${c.status.toUpperCase()}  ${c.id.padEnd(18)} ${c.detail}`);
  lines.push(`preflight: ${n("pass")} pass, ${n("fail")} fail, ${n("skip")} skip${r.strict ? " (strict: a skip fails)" : ""}: ${r.ok ? "READY" : "NOT READY"}`);
  return lines.join("\n");
}

async function main(argv: string[]): Promise<number> {
  const args = [...argv];
  let base: string | undefined;
  let strict = false;
  let json = false;
  while (args.length) {
    const a = args.shift()!;
    if (a === "--base") base = args.shift();
    else if (a === "--strict") strict = true;
    else if (a === "--json") json = true;
    else {
      console.error(`preflight: unknown option ${a} (use --base <url>, --strict, --json)`);
      return 2;
    }
  }
  const timeoutMs = Number(process.env.BP_PREFLIGHT_TIMEOUT_MS) || undefined;
  const r = await preflight({ env: process.env, base, strict, ...(timeoutMs ? { timeoutMs } : {}) });
  console.log(json ? JSON.stringify(r, null, 2) : formatReport(r));
  return r.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  process.exit(await main(process.argv.slice(2)));
}
