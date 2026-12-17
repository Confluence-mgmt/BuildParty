/**
 * Talking to a running game server's Reload addon (T-20): files in its
 * control folder, the same pattern as T-24's world saver.
 *   <dir>/request.json        {seq, action, ...}   written by us (tmp + rename)
 *   <dir>/result-<seq>.json   {seq, ok, error?, ms, version, ...}   by the game
 *   <dir>/status.json         {mode, version, players, current, ...} every 0.25 s
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface ServerStatus {
  t: number;
  mode: string;
  version: { base: string; patches: string[] };
  /** Clients connected (server only). */
  players?: number;
  /** Clients whose version matches the server's (server only). */
  current?: number;
}

export interface ControlResult {
  seq: number;
  ok: boolean;
  error?: string;
  ms?: number;
  rolled_back?: boolean;
  version?: ServerStatus["version"];
  [k: string]: unknown;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

export function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

export class Control {
  private seq: number;

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    // A new process starts counting where the last request of this folder ended.
    this.seq = readJson<{ seq: number }>(join(dir, "request.json"))?.seq ?? 0;
  }

  status(): ServerStatus | undefined {
    return readJson<ServerStatus>(join(this.dir, "status.json"));
  }

  /** Sends one request and waits for its result (rejects after timeoutMs). */
  async request(body: Record<string, unknown>, timeoutMs: number): Promise<ControlResult> {
    const seq = ++this.seq;
    writeJsonAtomic(join(this.dir, "request.json"), { ...body, seq });
    const file = join(this.dir, `result-${seq}.json`);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (existsSync(file)) {
        const r = readJson<ControlResult>(file);
        if (r) return r;
      }
      await sleep(50);
    }
    throw new Error(`the game server did not answer "${String(body.action)}" within ${Math.round(timeoutMs / 1000)} s`);
  }

  /** Waits until the status file satisfies `ok` (returns the last status either way). */
  async waitStatus(ok: (s: ServerStatus) => boolean, timeoutMs: number, since = 0): Promise<{ ok: boolean; status?: ServerStatus }> {
    const end = Date.now() + timeoutMs;
    let last: ServerStatus | undefined;
    while (Date.now() < end) {
      last = this.status();
      if (last && last.t !== undefined && (since === 0 || Date.now() > since) && ok(last)) return { ok: true, status: last };
      await sleep(50);
    }
    return { ok: false, status: last };
  }
}
