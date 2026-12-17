// Polite, cached, checksummed downloads for the mirror. Every request sends
// one unique generic User-Agent (Poly Haven's API requires one); bytes are
// cached by URL under the cache folder; the first sha256 seen for a URL is
// pinned in catalog.lock.json and a later different answer is refused, so a
// changed pack never slips in silently.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Generic on purpose: names the product and its docs, not a person or a party. */
export const USER_AGENT = "BuildParty-AssetCatalog/1.0 (+https://github.com/Confluence-mgmt/BuildParty/blob/main/docs/features/assets.md)";

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export interface Lock {
  version: 1;
  files: Record<string, { sha256: string; bytes: number }>;
}

export interface FetcherOptions {
  cacheDir: string;
  /** Where pins live; default <cacheDir>/catalog.lock.json. */
  lockFile?: string;
  fetch?: typeof fetch;
  /** Pause between network requests, ms (default 250). Cached hits do not wait. */
  delayMs?: number;
  /** Refuse anything bigger (default 512 MiB). */
  maxBytes?: number;
  log?: (line: string) => void;
}

export class CachedFetcher {
  readonly lockFile: string;
  private lock: Lock;
  private fetchFn: typeof fetch;
  private last = 0;
  /** Network requests made (cache misses), for tests and logs. */
  requests = 0;

  constructor(private o: FetcherOptions) {
    this.lockFile = o.lockFile ?? join(o.cacheDir, "catalog.lock.json");
    this.lock = existsSync(this.lockFile) ? (JSON.parse(readFileSync(this.lockFile, "utf8")) as Lock) : { version: 1, files: {} };
    this.fetchFn = o.fetch ?? fetch;
  }

  private cachePath(url: string): string {
    return join(this.o.cacheDir, "blobs", sha256(url));
  }

  /** JSON from an API (not cached: listings change; not pinned). */
  async json<T>(url: string): Promise<T> {
    const res = await this.request(url);
    return JSON.parse(res.toString("utf8")) as T;
  }

  /** Text of a page (not cached), for finding a pack's download link. */
  async text(url: string): Promise<string> {
    return (await this.request(url)).toString("utf8");
  }

  /** A file: from cache when its pin matches, else downloaded, checked and pinned. */
  async file(url: string, expectSha256?: string): Promise<Buffer> {
    // A pin given by sources.json wins over an older one in the lock.
    if (expectSha256 && this.lock.files[url] && this.lock.files[url].sha256 !== expectSha256) delete this.lock.files[url];
    const pin = expectSha256 ?? this.lock.files[url]?.sha256;
    const p = this.cachePath(url);
    if (existsSync(p)) {
      const b = readFileSync(p);
      if (!pin || sha256(b) === pin) {
        this.pinned(url, b);
        return b;
      }
    }
    const b = await this.request(url);
    const got = sha256(b);
    if (pin && got !== pin) throw new Error(`checksum mismatch for ${url}: pinned ${pin.slice(0, 12)}, got ${got.slice(0, 12)} (delete its line in ${this.lockFile} to accept the new file)`);
    mkdirSync(dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    writeFileSync(tmp, b);
    renameSync(tmp, p);
    this.pinned(url, b);
    return b;
  }

  private pinned(url: string, b: Buffer): void {
    if (this.lock.files[url]) return;
    this.lock.files[url] = { sha256: sha256(b), bytes: b.length };
    mkdirSync(dirname(this.lockFile), { recursive: true });
    const sorted: Lock = { version: 1, files: Object.fromEntries(Object.entries(this.lock.files).sort(([a], [b]) => a.localeCompare(b))) };
    const tmp = `${this.lockFile}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    writeFileSync(tmp, JSON.stringify(sorted, null, 2) + "\n");
    renameSync(tmp, this.lockFile);
  }

  private async request(url: string): Promise<Buffer> {
    if (!/^https:\/\//.test(url)) throw new Error(`only https downloads: ${url}`);
    const wait = this.last + (this.o.delayMs ?? 250) - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();
    this.requests++;
    const res = await this.fetchFn(url, { headers: { "User-Agent": USER_AGENT, Accept: "*/*" }, redirect: "follow", signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
    // Redirects are followed, but must stay on https.
    if (res.url && !/^https:\/\//.test(res.url)) throw new Error(`GET ${url}: redirected off https to ${res.url}`);
    const max = this.o.maxBytes ?? 512 * 1024 * 1024;
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > max) throw new Error(`GET ${url}: ${declared} bytes is over the limit`);
    const b = await readCapped(res, max, url);
    this.o.log?.(`GET ${url} ${b.length} bytes`);
    return b;
  }
}

/** The body, stopping as soon as it passes `max` bytes. */
async function readCapped(res: Response, max: number, url: string): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const parts: Buffer[] = [];
  let n = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel();
      throw new Error(`GET ${url}: over the ${max} byte limit`);
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}
