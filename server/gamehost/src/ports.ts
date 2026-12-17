import { portIsFree } from "./util.ts";

/** Parses "9100-9199" (or "9100") into an inclusive range. */
export function parsePortRange(raw: string): { from: number; to: number } {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(raw);
  if (!m) throw new Error(`BP_GAME_PORTS must look like 9100-9199, got ${raw}`);
  const from = Number(m[1]);
  const to = Number(m[2] ?? m[1]);
  if (from < 1024 || to > 65535 || to < from) throw new Error(`BP_GAME_PORTS out of range: ${raw}`);
  return { from, to };
}

/**
 * Hands out ports from a fixed range, one per running game server. A port is
 * only handed out when nothing else listens on it right now.
 */
export class PortPool {
  private used = new Set<number>();
  private next: number;
  constructor(
    readonly from: number,
    readonly to: number,
    private readonly host = "127.0.0.1",
  ) {
    this.next = from;
  }

  get size(): number {
    return this.to - this.from + 1;
  }

  get inUse(): number {
    return this.used.size;
  }

  /** Returns a free port, or undefined when the pool is exhausted. */
  async take(): Promise<number | undefined> {
    for (let i = 0; i < this.size; i++) {
      const port = this.next;
      this.next = port >= this.to ? this.from : port + 1;
      if (this.used.has(port)) continue;
      this.used.add(port); // reserve before the async check so two takes never race
      if (await portIsFree(port, this.host)) return port;
      this.used.delete(port);
    }
    return undefined;
  }

  release(port: number): void {
    this.used.delete(port);
  }
}
