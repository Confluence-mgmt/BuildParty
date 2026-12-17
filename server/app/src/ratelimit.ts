import { isIP } from "node:net";

/** Past this many keys a limiter drops the ones that are full again (idle clients). */
const PRUNE_AT = 10_000;

/** Token bucket per key: `burst` messages at once, refilled at `perSecond`. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    readonly perSecond: number,
    readonly burst: number,
    private now: () => number = () => Date.now(),
    /** T-32a: the most keys kept; the map never grows past it (default 10,000). */
    private readonly maxKeys = PRUNE_AT,
  ) {}

  /** True when the key may send one more message now (and spends a token). */
  take(key: string): boolean {
    const t = this.now();
    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) this.prune(t);
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: t };
    b.tokens = Math.min(this.burst, b.tokens + ((t - b.at) / 1000) * this.perSecond);
    b.at = t;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    return ok;
  }

  forget(key: string): void {
    this.buckets.delete(key);
  }

  /** Keys tracked now (tests). */
  get size(): number {
    return this.buckets.size;
  }

  /**
   * T-32a: drops buckets that have refilled (forgetting them changes nothing);
   * if every key is still busy, the oldest half goes (a flood of fresh keys
   * cannot grow the map without bound).
   */
  private prune(t: number): void {
    for (const [k, b] of this.buckets) {
      if (b.tokens + ((t - b.at) / 1000) * this.perSecond >= this.burst) this.buckets.delete(k);
    }
    if (this.buckets.size < this.maxKeys) return;
    let drop = Math.ceil(this.buckets.size / 2);
    for (const k of this.buckets.keys()) {
      if (drop-- <= 0) break;
      this.buckets.delete(k);
    }
  }
}

/**
 * T-32a: the rate-limit key for a client address. One IPv6 subscriber gets a
 * whole /64 (they can pick any address in it), so IPv6 addresses count per
 * /64; IPv4 (also IPv4-mapped IPv6) per address.
 */
export function addressKey(ip: string): string {
  const a = ip.trim().toLowerCase().replace(/%.*$/, "");
  const kind = isIP(a);
  if (kind === 0) return ip;
  const mapped = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped) return mapped[1]!;
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1]!, 16);
    const lo = parseInt(hexMapped[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  if (kind === 4) return a;
  const [head, tail] = a.split("::");
  const h = head ? head.split(":") : [];
  const tl = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill("0"), ...tl];
  return `${groups.slice(0, 4).map((g) => (g.replace(/^0+(?=.)/, "") || "0")).join(":")}::/64`;
}
