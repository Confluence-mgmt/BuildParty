/**
 * T-41: per-connection caps on what a client sends through the /play proxy.
 * The proxy pipes raw bytes, so this reads only the WebSocket frame headers
 * (RFC 6455 section 5.2) as they pass: payload bytes are skipped, never
 * unmasked or copied. A message (a frame plus its continuations) bigger than
 * `maxBytes` closes the connection with 1009; more frames than the token
 * bucket allows (`perSecond`, `burst`) closes it with 1008.
 */

export interface MessageCaps {
  /** Largest client message in bytes (default 64 KiB). */
  maxBytes?: number;
  /** Frames per second per connection, sustained (default 120). */
  perSecond?: number;
  /** Frames at once (default 240). */
  burst?: number;
}

export interface Violation {
  code: 1008 | 1009 | 1002;
  reason: string;
}

export class FrameMeter {
  private readonly maxBytes: number;
  private readonly perMs: number;
  private readonly burst: number;
  private tokens: number;
  private at: number;
  /** Bytes of the current frame header seen so far. */
  private head: number[] = [];
  /** Payload bytes of the current frame still to skip. */
  private skip = 0;
  /** Bytes of the message being assembled (data frame plus continuations). */
  private message = 0;
  /** Frames counted (tests). */
  frames = 0;

  constructor(caps: MessageCaps = {}, private now: () => number = Date.now) {
    this.maxBytes = caps.maxBytes ?? 64 * 1024;
    this.perMs = (caps.perSecond ?? 120) / 1000;
    this.burst = caps.burst ?? 240;
    this.tokens = this.burst;
    this.at = now();
  }

  /** Reads a chunk of client bytes; a violation means: close, do not forward this chunk. */
  feed(chunk: Uint8Array): Violation | undefined {
    let i = 0;
    while (i < chunk.length) {
      if (this.skip > 0) {
        const n = Math.min(this.skip, chunk.length - i);
        this.skip -= n;
        i += n;
        continue;
      }
      this.head.push(chunk[i++]!);
      const need = headerLength(this.head);
      if (need === undefined || this.head.length < need) continue;
      const v = this.frame(this.head);
      this.head = [];
      if (v) return v;
    }
    return undefined;
  }

  private frame(h: number[]): Violation | undefined {
    this.frames++;
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + (t - this.at) * this.perMs);
    this.at = t;
    if (this.tokens < 1) return { code: 1008, reason: "too many messages" };
    this.tokens -= 1;
    const fin = (h[0]! & 0x80) !== 0;
    const opcode = h[0]! & 0x0f;
    const len = payloadLength(h);
    if (opcode >= 8) {
      // Control frames: at most 125 bytes, never fragmented.
      if (len > 125 || !fin) return { code: 1002, reason: "bad control frame" };
    } else {
      this.message = opcode === 0 ? this.message + len : len;
      if (this.message > this.maxBytes) return { code: 1009, reason: "message too big" };
      if (fin) this.message = 0;
    }
    this.skip = len;
    return undefined;
  }
}

/** Header length once enough bytes are known (2, 4 or 10, plus 4 for the mask). */
function headerLength(h: number[]): number | undefined {
  if (h.length < 2) return undefined;
  const mask = (h[1]! & 0x80) !== 0 ? 4 : 0;
  const short = h[1]! & 0x7f;
  return (short === 126 ? 4 : short === 127 ? 10 : 2) + mask;
}

function payloadLength(h: number[]): number {
  const short = h[1]! & 0x7f;
  if (short < 126) return short;
  if (short === 126) return (h[2]! << 8) | h[3]!;
  // 64-bit length: anything over 2^53 is over every cap anyway.
  let n = 0;
  for (let k = 2; k < 10; k++) n = n * 256 + h[k]!;
  return n;
}

/** A server-to-client close frame (unmasked) with a status code and reason. */
export function closeFrame(code: number, reason: string): Buffer {
  const r = Buffer.from(reason.slice(0, 120), "utf8");
  const b = Buffer.alloc(4 + r.length);
  b[0] = 0x88;
  b[1] = 2 + r.length;
  b.writeUInt16BE(code, 2);
  r.copy(b, 4);
  return b;
}
