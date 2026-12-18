// T-37: a small Roblox Open Cloud HTTP client (https://apis.roblox.com).
// Auth is the x-api-key header (Open Cloud API keys). The HTTP layer is
// injected (fetch-shaped), so tests run against mocks and never touch the
// network. Retries 429 (any method) and 5xx or network errors (GET only)
// with exponential backoff from 1 s (the Luau Execution docs' advice),
// honouring Retry-After. Error messages never include the key.
export const OPEN_CLOUD = "https://apis.roblox.com";

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type HttpFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | FormData }) => Promise<HttpResponse>;

export interface ClientOptions {
  apiKey: string;
  fetch?: HttpFetch;
  /** Waits between retries and polls (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  base?: string;
  /** Attempts per request for 429 and 5xx. Default 4. */
  attempts?: number;
}

export class OpenCloudError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export class OpenCloudClient {
  readonly sleep: (ms: number) => Promise<void>;
  private readonly fetch: HttpFetch;
  private readonly base: string;
  constructor(private readonly o: ClientOptions) {
    this.fetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.base = o.base ?? OPEN_CLOUD;
  }

  /** One Open Cloud call. path starts with "/". Returns the parsed JSON body. Errors never contain the key. */
  async request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.send<T>(method, path, body);
    } catch (e) {
      const key = this.o.apiKey;
      const msg = (e as Error).message;
      if (!key || !msg.includes(key)) throw e;
      throw new OpenCloudError(msg.split(key).join("[key]"), (e as OpenCloudError).status);
    }
  }

  private async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!path.startsWith("/") || path.includes("..")) throw new OpenCloudError(`bad Open Cloud path ${path}`);
    const headers: Record<string, string> = { "x-api-key": this.o.apiKey };
    let payload: string | FormData | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const attempts = this.o.attempts ?? 4;
    // Only reads are retried on network errors and 5xx: a retried upload or task POST could run twice
    // (Luau Execution allows 10 unfinished tasks per place). 429 means "not done", so every method retries it.
    const idempotent = method === "GET";
    for (let n = 1; ; n++) {
      let res: HttpResponse;
      try {
        res = await this.fetch(`${this.base}${path}`, { method, headers, body: payload });
      } catch (e) {
        if (!idempotent || n >= attempts) throw new OpenCloudError(`${method} ${path}: network error: ${(e as Error).message}`);
        await this.sleep(1000 * 2 ** (n - 1));
        continue;
      }
      const text = await res.text();
      if (res.status >= 200 && res.status < 300) {
        try {
          return (text ? JSON.parse(text) : {}) as T;
        } catch {
          throw new OpenCloudError(`${method} ${path}: the answer is not JSON`, res.status);
        }
      }
      if ((res.status === 429 || (idempotent && res.status >= 500)) && n < attempts) {
        const after = Number(res.headers.get("retry-after"));
        await this.sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : 1000 * 2 ** (n - 1));
        continue;
      }
      throw new OpenCloudError(`${method} ${path}: HTTP ${res.status}${hint(res.status)}: ${errorText(text)}`, res.status);
    }
  }
}

function hint(status: number): string {
  if (status === 401) return " (the API key is wrong or expired)";
  if (status === 403) return " (the API key lacks this permission, or this universe or place)";
  if (status === 404) return " (no such universe, place or task)";
  if (status === 429) return " (rate limited)";
  return "";
}

/** The message of an Open Cloud error body, short. */
function errorText(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: string; error?: string | { message?: string } };
    const m = j.message ?? (typeof j.error === "string" ? j.error : j.error?.message);
    if (m) return m.slice(0, 300);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 300) || "(no body)";
}
