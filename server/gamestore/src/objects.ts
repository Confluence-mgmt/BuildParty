/**
 * ObjectStore (T-28): web builds and assets per game version.
 *
 * - LocalObjectStore: files under a folder on the data volume (default).
 * - R2ObjectStore: any S3-compatible bucket (Cloudflare R2), signed with AWS
 *   Signature Version 4 over fetch, no SDK. On only when the R2 keys exist
 *   (`objectStoreFromEnv`); without them the local store is used and nothing
 *   is blocked.
 */
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export interface ObjectStore {
  /** Plain words for logs: "local /data/objects" or "r2 bucket". */
  readonly describe: string;
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | undefined>;
  list(prefix: string): Promise<string[]>;
  delete(key: string): Promise<void>;
}

/** Keys: relative slash paths, no "..", no empty parts, printable. */
export function checkKey(key: string): string {
  if (typeof key !== "string" || key.length === 0 || key.length > 1024 || /[\0-\x1f\\]/.test(key) || key.startsWith("/")) throw new Error(`bad object key ${JSON.stringify(key)}`);
  if (key.split("/").some((p) => p === "" || p === "." || p === "..")) throw new Error(`bad object key ${JSON.stringify(key)}`);
  return key;
}

function checkPrefix(prefix: string): string {
  if (prefix === "") return prefix;
  return checkKey(prefix.endsWith("/") ? prefix.slice(0, -1) : prefix) && prefix;
}

export class LocalObjectStore implements ObjectStore {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  get describe() {
    return `local ${this.root}`;
  }
  private path(key: string): string {
    const p = join(this.root, checkKey(key));
    if (!p.startsWith(this.root + sep)) throw new Error(`bad object key ${JSON.stringify(key)}`);
    return p;
  }
  async put(key: string, body: Buffer): Promise<void> {
    const p = this.path(key);
    mkdirSync(dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    writeFileSync(tmp, body);
    renameSync(tmp, p);
  }
  async get(key: string): Promise<Buffer | undefined> {
    const p = this.path(key);
    return existsSync(p) && statSync(p).isFile() ? readFileSync(p) : undefined;
  }
  async list(prefix: string): Promise<string[]> {
    checkPrefix(prefix);
    const out: string[] = [];
    const walk = (d: string) => {
      if (!existsSync(d)) return;
      for (const n of readdirSync(d)) {
        const abs = join(d, n);
        if (statSync(abs).isDirectory()) walk(abs);
        else if (!n.includes(".tmp-")) out.push(relative(this.root, abs).split(sep).join("/"));
      }
    };
    walk(this.root);
    return out.filter((k) => k.startsWith(prefix)).sort();
  }
  async delete(key: string): Promise<void> {
    rmSync(this.path(key), { force: true });
  }
}

// ------------------------------------------------------------- SigV4 signing

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();

/** RFC 3986 encoding as SigV4 wants it (slashes kept in paths). */
export function uriEncode(s: string, keepSlash: boolean): string {
  return Array.from(Buffer.from(s, "utf8"))
    .map((b) => {
      const c = String.fromCharCode(b);
      if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === "/")) return c;
      return "%" + b.toString(16).toUpperCase().padStart(2, "0");
    })
    .join("");
}

export interface SignInput {
  method: string;
  host: string;
  /** Already-encoded path, e.g. /bucket/games/a.txt */
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** sha256 hex of the body. */
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  /** YYYYMMDDTHHMMSSZ */
  amzDate: string;
}

/** AWS Signature Version 4: returns the headers to send (Authorization, x-amz-date, x-amz-content-sha256, plus the input's). */
export function signV4(i: SignInput): Record<string, string> {
  const service = i.service ?? "s3";
  const date = i.amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...(i.headers ?? {}), host: i.host, "x-amz-date": i.amzDate, "x-amz-content-sha256": i.payloadHash };
  const names = Object.keys(headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = String(v).trim().replace(/\s+/g, " ");
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join("");
  const signedHeaders = names.join(";");
  const query = Object.entries(i.query ?? {})
    .map(([k, v]) => [uriEncode(k, false), uriEncode(v, false)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonical = [i.method, i.path, query, canonicalHeaders, signedHeaders, i.payloadHash].join("\n");
  const scope = `${date}/${i.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", i.amzDate, scope, sha256(canonical)].join("\n");
  const kDate = hmac(`AWS4${i.secretAccessKey}`, date);
  const kSigning = hmac(hmac(hmac(kDate, i.region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (k !== "host") out[k] = v;
  out.authorization = `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return out;
}

export interface R2Options {
  /** https://<account>.r2.cloudflarestorage.com (or any S3 endpoint; path-style requests). */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

export class R2ObjectStore implements ObjectStore {
  private readonly url: URL;
  constructor(private o: R2Options) {
    this.url = new URL(o.endpoint);
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(o.bucket)) throw new Error(`bad bucket name ${o.bucket}`);
  }
  get describe() {
    return `r2 ${this.o.bucket}`;
  }

  private async req(method: string, key: string | undefined, query: Record<string, string> = {}, body?: Buffer): Promise<Response> {
    const path = `/${this.o.bucket}/${key === undefined ? "" : uriEncode(checkKey(key), true)}`;
    const amzDate = (this.o.now?.() ?? new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const payloadHash = sha256(body ?? Buffer.alloc(0));
    const headers = signV4({
      method,
      host: this.url.host,
      path,
      query,
      payloadHash,
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      region: this.o.region ?? "auto",
      amzDate,
      headers: body ? { "content-length": String(body.length) } : {},
    });
    const qs = Object.entries(query)
      .map(([k, v]) => `${uriEncode(k, false)}=${uriEncode(v, false)}`)
      .join("&");
    const url = `${this.url.origin}${path}${qs ? `?${qs}` : ""}`;
    const f = this.o.fetch ?? fetch;
    return f(url, { method, headers, body: body ? new Uint8Array(body) : undefined });
  }

  async put(key: string, body: Buffer): Promise<void> {
    const r = await this.req("PUT", key, {}, body);
    if (!r.ok) throw new Error(`r2 put ${key}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
  async get(key: string): Promise<Buffer | undefined> {
    const r = await this.req("GET", key);
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`r2 get ${key}: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  async list(prefix: string): Promise<string[]> {
    checkPrefix(prefix);
    const out: string[] = [];
    let token: string | undefined;
    do {
      const q: Record<string, string> = { "list-type": "2", prefix };
      if (token) q["continuation-token"] = token;
      const r = await this.req("GET", undefined, q);
      if (!r.ok) throw new Error(`r2 list ${prefix}: ${r.status}`);
      const xml = await r.text();
      for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) out.push(unxml(m[1]));
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unxml(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "") || undefined : undefined;
    } while (token);
    return out.sort();
  }
  async delete(key: string): Promise<void> {
    const r = await this.req("DELETE", key);
    if (!r.ok && r.status !== 404) throw new Error(`r2 delete ${key}: ${r.status}`);
  }
}

function unxml(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/**
 * R2 when R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and either
 * R2_ENDPOINT or R2_ACCOUNT_ID are set; otherwise local disk under `localDir`.
 */
export function objectStoreFromEnv(env: NodeJS.ProcessEnv, localDir: string): ObjectStore {
  const endpoint = env.R2_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : "");
  if (env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET && endpoint) {
    return new R2ObjectStore({ endpoint, bucket: env.R2_BUCKET, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY });
  }
  return new LocalObjectStore(localDir);
}
