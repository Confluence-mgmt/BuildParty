import { randomBytes } from "node:crypto";
import { createServer, connect } from "node:net";
import type { GameInfo, LogLine } from "./types.ts";

export function newGameToken(): string {
  return randomBytes(18).toString("base64url");
}

/** Party ids and game slugs end up in paths and command lines: keep them plain. */
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function checkId(kind: string, value: string): void {
  if (!SAFE_ID.test(value)) throw new Error(`bad ${kind}: ${JSON.stringify(value)}`);
}

/** Simple listener set. */
export class Emitter<T> {
  private listeners = new Set<(v: T) => void>();
  on(fn: (v: T) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(v: T): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(v);
      } catch (e) {
        console.error("[gamehost] listener failed", e);
      }
    }
  }
}

/** Per-party ring buffer of log lines; also prints one JSON line per entry when `print` is set. */
export class LogBook {
  private lines = new Map<string, LogLine[]>();
  constructor(
    private readonly max = 500,
    private readonly print: ((l: LogLine) => void) | undefined = undefined,
  ) {}
  add(partyId: string, stream: LogLine["stream"], line: string): void {
    const entry: LogLine = { t: Date.now(), partyId, stream, line: line.slice(0, 2000) };
    let list = this.lines.get(partyId);
    if (!list) this.lines.set(partyId, (list = []));
    list.push(entry);
    if (list.length > this.max) list.splice(0, list.length - this.max);
    this.print?.(entry);
  }
  get(partyId: string, limit = 200): LogLine[] {
    const list = this.lines.get(partyId) ?? [];
    return list.slice(Math.max(0, list.length - limit));
  }
  forget(partyId: string): void {
    this.lines.delete(partyId);
  }
}

/** Structured log printer: one JSON object per line on stdout. */
export const jsonLogPrinter = (l: LogLine): void => {
  process.stdout.write(JSON.stringify({ src: "gamehost", ...l }) + "\n");
};

export function copyInfo(info: GameInfo): GameInfo {
  return { ...info };
}

/** True when nothing listens on host:port and we may bind it. */
export function portIsFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}

/** Resolves true once a TCP connection to host:port succeeds. */
export function canConnect(port: number, host = "127.0.0.1", timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = connect({ port, host });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
