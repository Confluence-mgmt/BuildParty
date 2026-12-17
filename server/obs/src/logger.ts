// Structured JSON logs (T-39), one object per line:
//   {"time":"2026-12-17T18:00:00.000Z","level":"info","msg":"http","reqId":"r_...","partyId":"p_...", ...}
//
// Every line carries `reqId` and `partyId` (null when the line is not about a
// request or a party). They come from the request context (AsyncLocalStorage,
// set by the HTTP middleware), from the fields passed in, or, for console
// lines, from a party id found in the text. Every field is redacted
// (src/redact.ts) before it is written.
//
// A small equivalent of pino with no dependency: the same line shape (time,
// level, msg, bindings) and child loggers.
import { AsyncLocalStorage } from "node:async_hooks";
import { format } from "node:util";
import { redact, redactString } from "./redact.ts";

export type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LogContext {
  reqId?: string;
  partyId?: string;
}

/** The request (or job) a line belongs to. */
export const logContext = new AsyncLocalStorage<LogContext>();

/** Runs `fn` with a party id (and request id) on every line it logs. */
export function withLogContext<T>(ctx: LogContext, fn: () => T): T {
  return logContext.run({ ...logContext.getStore(), ...ctx }, fn);
}

/** `p_` + 12 letters or digits (server/app/src/party.ts randomId). */
export const PARTY_ID = /\bp_[A-Za-z0-9]{12}\b/;

export interface LogLine {
  time: string;
  level: Level;
  msg: string;
  reqId: string | null;
  partyId: string | null;
  [field: string]: unknown;
}

export interface LoggerOptions {
  /** Where lines go. Default: process.stdout (process.stderr for warn and error is not used: one stream keeps order). */
  write?: (line: string) => void;
  level?: Level;
  /** Fields on every line (service, version). */
  base?: Record<string, unknown>;
  now?: () => Date;
}

export class Logger {
  private readonly write: (line: string) => void;
  private readonly min: number;
  private readonly now: () => Date;
  constructor(
    private readonly opts: LoggerOptions = {},
    private readonly bindings: Record<string, unknown> = {},
  ) {
    this.write = opts.write ?? ((l) => void process.stdout.write(l + "\n"));
    this.min = ORDER[opts.level ?? "info"];
    this.now = opts.now ?? (() => new Date());
  }

  get level(): Level {
    return (Object.keys(ORDER) as Level[]).find((l) => ORDER[l] === this.min) ?? "info";
  }

  /** A logger whose lines all carry these fields. */
  child(bindings: Record<string, unknown>): Logger {
    return new Logger(this.opts, { ...this.bindings, ...bindings });
  }

  debug(msg: string, fields?: Record<string, unknown>): void {
    this.log("debug", msg, fields);
  }
  info(msg: string, fields?: Record<string, unknown>): void {
    this.log("info", msg, fields);
  }
  warn(msg: string, fields?: Record<string, unknown>): void {
    this.log("warn", msg, fields);
  }
  error(msg: string, fields?: Record<string, unknown>): void {
    this.log("error", msg, fields);
  }

  /** The line as it would be written (tests, the console bridge). */
  line(level: Level, msg: string, fields: Record<string, unknown> = {}): LogLine {
    const ctx = logContext.getStore() ?? {};
    const all = { ...this.opts.base, ...this.bindings, ...fields };
    const text = redactString(String(msg));
    const partyId =
      str(all.partyId) ?? ctx.partyId ?? (PARTY_ID.exec(text)?.[0] ?? undefined);
    const reqId = str(all.reqId) ?? ctx.reqId;
    const { partyId: _p, reqId: _r, time: _t, level: _l, msg: _m, ...rest } = all;
    return {
      time: this.now().toISOString(),
      level,
      msg: text,
      reqId: reqId ?? null,
      partyId: partyId ?? null,
      ...(redact(rest) as Record<string, unknown>),
    };
  }

  log(level: Level, msg: string, fields?: Record<string, unknown>): void {
    if (ORDER[level] < this.min) return;
    let out: string;
    try {
      out = JSON.stringify(this.line(level, msg, fields));
    } catch {
      out = JSON.stringify(this.line(level, msg, { note: "fields could not be written" }));
    }
    this.write(out);
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export function levelFromEnv(raw: string | undefined): Level {
  const l = (raw ?? "").toLowerCase();
  return l === "debug" || l === "info" || l === "warn" || l === "error" ? l : "info";
}

/** The process logger: LOG_LEVEL (default info), service "buildparty". */
export function createLogger(env: NodeJS.ProcessEnv = process.env, opts: LoggerOptions = {}): Logger {
  return new Logger({ level: levelFromEnv(env.LOG_LEVEL), base: { service: "buildparty" }, ...opts });
}

let bridged: { restore: () => void } | undefined;

/**
 * Sends console.log/info/warn/error/debug through the logger, so the many
 * `[buildparty] ...` lines in the party server and agents come out as JSON
 * lines with request and party ids, redacted. Once per process; returns a
 * restore function (tests).
 */
export function bridgeConsole(logger: Logger): () => void {
  if (bridged) return bridged.restore;
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  const to = (level: Level) => (...args: unknown[]) => {
    const err = args.find((a): a is Error => a instanceof Error);
    // Objects are redacted by key before util.format prints them (a short secret has no shape to find in text).
    const safe = args.map((a) => (a !== null && typeof a === "object" && !(a instanceof Error) ? redact(a) : a));
    logger.log(level, format(...safe), err ? { err } : undefined);
  };
  console.log = to("info");
  console.info = to("info");
  console.warn = to("warn");
  console.error = to("error");
  console.debug = to("debug");
  const restore = () => {
    Object.assign(console, original);
    bridged = undefined;
  };
  bridged = { restore };
  return restore;
}

/** JSON console lines: BP_LOG_FORMAT=json, or production unless BP_LOG_FORMAT=text. */
export function jsonConsoleWanted(env: NodeJS.ProcessEnv = process.env): boolean {
  const f = (env.BP_LOG_FORMAT ?? "").toLowerCase();
  if (f === "json") return true;
  if (f === "text") return false;
  return env.NODE_ENV === "production";
}
