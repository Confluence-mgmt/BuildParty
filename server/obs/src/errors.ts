// ErrorReporter (T-39): one place errors go. With SENTRY_DSN set, each error
// is also sent to Sentry (an envelope over HTTPS, no SDK); without it, errors
// go to the logs only. Either way the last ones are kept for the admin
// health page, redacted. Tests use MemoryReporter or a mock fetch.
import { randomUUID } from "node:crypto";
import { logContext, type Logger } from "./logger.ts";
import { redact, redactString } from "./redact.ts";

export interface ErrorContext {
  /** Where it happened: http, process, room, harness... */
  source?: string;
  reqId?: string;
  partyId?: string;
  route?: string;
  [field: string]: unknown;
}

export interface RecentError {
  at: number;
  source: string;
  name: string;
  message: string;
  reqId: string | null;
  partyId: string | null;
  route?: string;
  /** Sentry's event id when it was sent there. */
  eventId?: string;
}

export interface ErrorReporter {
  /** "logs" or "sentry". */
  readonly kind: string;
  capture(err: unknown, ctx?: ErrorContext): void;
  /** Newest first, at most `limit`. */
  recent(limit?: number): RecentError[];
  /** Waits for reports still being sent (shutdown, tests). */
  flush(): Promise<void>;
}

function asError(err: unknown): Error {
  if (err instanceof Error) return err;
  return new Error(typeof err === "string" ? err : JSON.stringify(redact(err)) ?? String(err));
}

/** Keeps the last `size` errors, redacted. */
export class RecentErrors {
  private items: RecentError[] = [];
  constructor(private readonly size = 50) {}
  add(e: RecentError): void {
    this.items.unshift(e);
    if (this.items.length > this.size) this.items.length = this.size;
  }
  list(limit = this.size): RecentError[] {
    return this.items.slice(0, limit).map((e) => ({ ...e }));
  }
}

function entry(err: Error, ctx: ErrorContext, at: number): RecentError {
  const store = logContext.getStore() ?? {};
  return {
    at,
    source: ctx.source ?? "app",
    name: err.name,
    message: redactString(err.message).slice(0, 500),
    reqId: ctx.reqId ?? store.reqId ?? null,
    partyId: ctx.partyId ?? store.partyId ?? null,
    ...(ctx.route ? { route: ctx.route } : {}),
  };
}

/** Logs only (no SENTRY_DSN). */
export class LogReporter implements ErrorReporter {
  readonly kind: string = "logs";
  protected readonly recentErrors: RecentErrors;
  constructor(
    protected readonly logger: Logger,
    opts: { keep?: number; now?: () => number } = {},
  ) {
    this.recentErrors = new RecentErrors(opts.keep);
    this.now = opts.now ?? Date.now;
  }
  protected now: () => number;
  capture(err: unknown, ctx: ErrorContext = {}): RecentError {
    const e = asError(err);
    const r = entry(e, ctx, this.now());
    const { source: _s, ...fields } = ctx;
    this.logger.error(`error: ${e.message}`, { ...fields, reqId: r.reqId ?? undefined, partyId: r.partyId ?? undefined, source: r.source, err: e });
    this.recentErrors.add(r);
    return r;
  }
  recent(limit?: number): RecentError[] {
    return this.recentErrors.list(limit);
  }
  async flush(): Promise<void> {}
}

export interface SentryDsn {
  /** https://o1.ingest.sentry.io/api/123/envelope/ */
  envelopeUrl: string;
  publicKey: string;
  projectId: string;
  /** The DSN as given, for the envelope header. */
  dsn: string;
}

/** Parses https://<key>@<host>[/<path>]/<project>; undefined when it is not a DSN. */
export function parseDsn(raw: string | undefined): SentryDsn | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    const publicKey = decodeURIComponent(u.username);
    const parts = u.pathname.split("/").filter(Boolean);
    const projectId = parts.pop();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return undefined;
    const path = parts.length ? `/${parts.join("/")}` : "";
    return { envelopeUrl: `${u.protocol}//${u.host}${path}/api/${projectId}/envelope/`, publicKey, projectId, dsn: raw.trim() };
  } catch {
    return undefined;
  }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number }>;

export interface SentryOptions {
  dsn: SentryDsn;
  fetch?: FetchLike;
  environment?: string;
  release?: string;
  /** Reports per minute at most (the rest are logged only) [guess: 30]. */
  perMinute?: number;
  keep?: number;
  now?: () => number;
}

/** Logs and sends to Sentry. A failed send is logged once per minute, never thrown. */
export class SentryReporter extends LogReporter {
  override readonly kind = "sentry";
  private pending = new Set<Promise<void>>();
  private window = { start: 0, sent: 0 };
  private lastFailLog = 0;
  private readonly fetchFn: FetchLike;
  constructor(
    logger: Logger,
    private readonly o: SentryOptions,
  ) {
    super(logger, { keep: o.keep, now: o.now });
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
  }

  override capture(err: unknown, ctx: ErrorContext = {}): RecentError {
    const r = super.capture(err, ctx);
    const now = this.now();
    if (now - this.window.start >= 60_000) this.window = { start: now, sent: 0 };
    if (this.window.sent >= (this.o.perMinute ?? 30)) return r;
    this.window.sent++;
    const eventId = randomUUID().replace(/-/g, "");
    r.eventId = eventId;
    const body = this.envelope(eventId, asError(err), ctx, r);
    const p = this.fetchFn(this.o.dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${this.o.dsn.publicKey}, sentry_client=buildparty-obs/0.1`,
      },
      body,
      signal: AbortSignal.timeout(5000),
    })
      .then((res) => {
        if (res.status >= 300) throw new Error(`Sentry answered ${res.status}`);
      })
      .catch((e: unknown) => {
        if (this.now() - this.lastFailLog > 60_000) {
          this.lastFailLog = this.now();
          this.logger.warn("error report not sent to Sentry", { reason: (e as Error).message });
        }
      })
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
    return r;
  }

  /** The Sentry envelope: header, item header, event. Everything redacted. */
  envelope(eventId: string, err: Error, ctx: ErrorContext, r: RecentError): string {
    const { source: _s, reqId: _q, partyId: _p, route: _r, ...extra } = ctx;
    const event = {
      event_id: eventId,
      timestamp: r.at / 1000,
      platform: "node",
      level: "error",
      logger: "buildparty",
      ...(this.o.environment ? { environment: this.o.environment } : {}),
      ...(this.o.release ? { release: this.o.release } : {}),
      tags: {
        source: r.source,
        ...(r.reqId ? { request_id: r.reqId } : {}),
        ...(r.partyId ? { party_id: r.partyId } : {}),
        ...(r.route ? { route: r.route } : {}),
      },
      exception: {
        values: [
          {
            type: err.name,
            value: r.message,
            stacktrace: { frames: frames(err.stack) },
          },
        ],
      },
      extra: redact(extra),
    };
    const header = { event_id: eventId, sent_at: new Date(r.at).toISOString(), dsn: this.o.dsn.dsn };
    const payload = JSON.stringify(event);
    return `${JSON.stringify(header)}\n${JSON.stringify({ type: "event", length: Buffer.byteLength(payload) })}\n${payload}\n`;
  }

  override async flush(): Promise<void> {
    await Promise.allSettled([...this.pending]);
  }
}

/** Stack frames, oldest first as Sentry wants them, file paths kept, text redacted. */
function frames(stack: string | undefined): { function?: string; filename?: string; lineno?: number; colno?: number }[] {
  if (!stack) return [];
  const out = [];
  for (const line of stack.split("\n").slice(1, 51)) {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    out.push({ ...(m[1] ? { function: redactString(m[1]) } : {}), filename: redactString(m[2]), lineno: Number(m[3]), colno: Number(m[4]) });
  }
  return out.reverse();
}

/** Sentry when SENTRY_DSN is a DSN, else logs only. A bad DSN is logged (without its value) and ignored. */
export function errorReporterFromEnv(logger: Logger, env: NodeJS.ProcessEnv = process.env, opts: { fetch?: FetchLike; now?: () => number } = {}): ErrorReporter {
  if (!env.SENTRY_DSN) return new LogReporter(logger, opts);
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) {
    logger.warn("SENTRY_DSN is not a Sentry DSN; errors go to the logs only");
    return new LogReporter(logger, opts);
  }
  return new SentryReporter(logger, {
    dsn,
    fetch: opts.fetch,
    now: opts.now,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || "development",
    release: env.SENTRY_RELEASE || env.BP_VERSION || undefined,
  });
}

/** For tests: keeps every capture, sends nothing. */
export class MemoryReporter implements ErrorReporter {
  readonly kind = "memory";
  readonly captured: { err: Error; ctx: ErrorContext }[] = [];
  private readonly recentErrors = new RecentErrors();
  capture(err: unknown, ctx: ErrorContext = {}): void {
    const e = asError(err);
    this.captured.push({ err: e, ctx });
    this.recentErrors.add(entry(e, ctx, Date.now()));
  }
  recent(limit?: number): RecentError[] {
    return this.recentErrors.list(limit);
  }
  async flush(): Promise<void> {}
}
