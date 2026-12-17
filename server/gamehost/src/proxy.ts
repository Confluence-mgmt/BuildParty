/**
 * The /play/:partyId WebSocket proxy (T-22). Browsers (phones too) reach a
 * party's game server on the app's own origin, so they need no extra port and
 * get wss:// from the same TLS that serves the page. The proxy pipes the raw
 * upgraded TCP stream to the game server's local port; the game server checks
 * the party's game token itself (Net's auth step).
 *
 * T-32a: with `authorize`, the proxy checks the caller first (the party server
 * passes a signed member ticket in `?ticket=`), before it takes a connection
 * slot or counts a player, so strangers who know a party id cannot fill the
 * world's slots or keep it from idling out. Failed attempts are rate-limited
 * per client (`clientKey`); the ticket is not passed on to the game server.
 */
import type { IncomingMessage, Server } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import type { ProxyTarget } from "./types.ts";
import { SAFE_ID } from "./util.ts";
import { closeFrame, FrameMeter, type MessageCaps } from "./wsframes.ts";

export const PLAY_PATH = /^\/play\/([^/?#]+)\/?(\?.*)?$/;

export interface PlayProxyOptions {
  /** Where a party's WebSocket goes; undefined = no world running. */
  target(partyId: string): ProxyTarget | undefined;
  opened?(partyId: string): void;
  closed?(partyId: string): void;
  /** Open connections allowed per party (Godot caps players itself). */
  maxPerParty?: number;
  /**
   * T-32a: may this request use the party's world? Gets the `ticket` query
   * parameter. Without it every request goes through (the game server's token
   * check only), as in T-22. `recheck` calls it again without `req`.
   */
  authorize?(partyId: string, ticket: string, req?: IncomingMessage): boolean | string;
  /** T-32a: the client a failed attempt counts against (default: the socket address). */
  clientKey?(req: IncomingMessage): string;
  /**
   * T-32a: open connections one seat may hold at once (a member's tabs and
   * reconnects). The seat is what `authorize` returns when it returns a string
   * (the member), else the ticket itself. Default 4.
   */
  perTicket?: number;
  /** T-32a: failed attempts per client: `burst` at once, refilled at `perMinute`. Default 10 and 10. */
  failures?: { perMinute: number; burst: number };
  /**
   * T-41: caps on what each client connection sends (message size, frames per
   * second); a client past them is closed (1009 too big, 1008 too many).
   * Without it bytes are piped unread, as before.
   */
  messages?: MessageCaps;
}

/** Token bucket per key (failed /play attempts). */
class Buckets {
  private b = new Map<string, { n: number; at: number }>();
  constructor(
    private perMs: number,
    private burst: number,
  ) {}
  take(key: string): boolean {
    const t = Date.now();
    if (this.b.size > 10_000) this.b.clear();
    const x = this.b.get(key) ?? { n: this.burst, at: t };
    x.n = Math.min(this.burst, x.n + (t - x.at) * this.perMs);
    x.at = t;
    const ok = x.n >= 1;
    if (ok) x.n -= 1;
    this.b.set(key, x);
    return ok;
  }
}

/** The query string without `ticket` (the game server never sees it). */
export function withoutTicket(query: string): { query: string; ticket: string } {
  if (!query || query === "?") return { query: "", ticket: "" };
  const params = new URLSearchParams(query.slice(1));
  const ticket = params.get("ticket") ?? "";
  params.delete("ticket");
  const rest = params.toString();
  return { query: rest ? `?${rest}` : "", ticket };
}

function refuse(socket: Duplex, code: number, text: string): void {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  }
  socket.destroy();
}

/** Detaches the proxy; `recheck` closes a party's connections whose ticket `authorize` now refuses. */
export type PlayProxy = (() => void) & { recheck(partyId: string): number };

/**
 * Takes `upgrade` requests for /play/... before any other upgrade handler
 * (Colyseus's WebSocket server answers every other path). Returns a detach
 * function with `recheck` (T-32a: call it when a token is revoked, so world
 * connections opened with its tickets close too).
 */
export function attachPlayProxy(server: Server, opts: PlayProxyOptions): PlayProxy {
  const open = new Map<string, number>();
  /** T-32a: live authorized connections: party -> (ticket, close). */
  const live = new Map<string, Set<{ ticket: string; end: () => void }>>();
  /** T-32a: open connections per ticket, so one ticket cannot fill the world's slots. */
  const perTicket = new Map<string, number>();
  const maxPerTicket = opts.perTicket ?? 4;
  const max = opts.maxPerParty ?? 16;
  const originalEmit = server.emit;
  const fails = new Buckets((opts.failures?.perMinute ?? 10) / 60_000, opts.failures?.burst ?? 10);

  function handle(req: IncomingMessage, client: Duplex, head: Buffer): void {
    const m = PLAY_PATH.exec(req.url ?? "");
    let partyId = "";
    try {
      partyId = m ? decodeURIComponent(m[1]!) : "";
    } catch {
      return refuse(client, 404, "no such party");
    }
    if (!SAFE_ID.test(partyId)) return refuse(client, 404, "no such party");
    if ((req.headers.upgrade ?? "").toLowerCase() !== "websocket") return refuse(client, 400, "WebSocket only");
    let query = m?.[2] ?? "";
    let ticket = "";
    let seat = "";
    if (opts.authorize) {
      const q = withoutTicket(query);
      query = q.query;
      ticket = q.ticket;
      let ok = false;
      try {
        const r = q.ticket ? opts.authorize(partyId, q.ticket, req) : false;
        ok = !!r;
        seat = typeof r === "string" && r ? r : q.ticket;
      } catch {
        ok = false;
      }
      if (!ok) {
        const key = opts.clientKey?.(req) ?? req.socket.remoteAddress ?? "?";
        if (!fails.take(key)) return refuse(client, 429, "too many failed attempts; wait a minute");
        return refuse(client, 401, "a party ticket is needed: open the world from the party page");
      }
    }
    const target = opts.target(partyId);
    if (!target) return refuse(client, 503, "the world is not running; press Join world");
    const ticketKey = seat ? `${partyId}\0${seat}` : "";
    if (ticketKey && (perTicket.get(ticketKey) ?? 0) >= maxPerTicket) return refuse(client, 429, "too many connections for this player");
    if ((open.get(partyId) ?? 0) >= max) return refuse(client, 503, "too many connections to this world");
    if (ticketKey) perTicket.set(ticketKey, (perTicket.get(ticketKey) ?? 0) + 1);

    // The slot is taken now, so a burst cannot get past the cap while connecting.
    open.set(partyId, (open.get(partyId) ?? 0) + 1);
    let slot = true;
    const freeSlot = () => {
      if (!slot) return;
      slot = false;
      if (ticketKey) {
        const n = (perTicket.get(ticketKey) ?? 1) - 1;
        if (n <= 0) perTicket.delete(ticketKey);
        else perTicket.set(ticketKey, n);
      }
      const n = (open.get(partyId) ?? 1) - 1;
      if (n <= 0) open.delete(partyId);
      else open.set(partyId, n);
    };
    const upstream: Socket = connect({ host: target.host, port: target.port });
    let counted = false;
    let ended = false;
    const entry = { ticket, end: () => end() };
    if (opts.authorize) {
      if (!live.has(partyId)) live.set(partyId, new Set());
      live.get(partyId)!.add(entry);
    }
    const end = () => {
      if (ended) return;
      ended = true;
      const set = live.get(partyId);
      if (set?.delete(entry) && set.size === 0) live.delete(partyId);
      client.destroy();
      upstream.destroy();
      freeSlot();
      if (counted) opts.closed?.(partyId);
    };
    upstream.setNoDelay(true);
    upstream.once("connect", () => {
      if (ended) return;
      counted = true;
      opts.opened?.(partyId);
      // Same request, path rewritten to "/" (plus the query, without the ticket) for the game server.
      const lines = [`GET /${query} HTTP/1.1`];
      const raw = req.rawHeaders;
      for (let i = 0; i < raw.length; i += 2) {
        const name = raw[i]!;
        if (/^x-forwarded-for$/i.test(name)) continue;
        lines.push(`${name}: ${raw[i + 1]}`);
      }
      const ip = req.socket.remoteAddress ?? "";
      const prior = req.headers["x-forwarded-for"];
      lines.push(`X-Forwarded-For: ${prior ? `${String(prior)}, ${ip}` : ip}`);
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (!opts.messages) {
        if (head.length) upstream.write(head);
        client.pipe(upstream);
        upstream.pipe(client);
        return;
      }
      // T-41: every client byte passes the frame meter before it goes upstream.
      const meter = new FrameMeter(opts.messages);
      const forward = (chunk: Buffer): void => {
        const v = meter.feed(chunk);
        if (v) {
          // Stop forwarding, send the client a close frame, then drop both sides.
          // If the game server was mid-frame, the close frame lands inside it and the
          // browser reports 1006 instead of 1009/1008; either way the connection ends.
          client.off("data", forward);
          upstream.unpipe(client);
          if (client.writable) client.end(closeFrame(v.code, v.reason), () => end());
          setTimeout(end, 1000).unref?.();
          return;
        }
        if (!upstream.write(chunk)) client.pause();
      };
      upstream.on("drain", () => client.resume());
      if (head.length) forward(head);
      client.on("data", forward);
      upstream.pipe(client);
    });
    upstream.once("error", () => {
      if (!counted) refuse(client, 502, "the world did not answer");
      end();
    });
    upstream.once("close", end);
    client.once("error", end);
    client.once("close", end);
    // T-32a: a client that half-closes (FIN) is gone too; upgrade sockets allow
    // half-open, so without this a vanished client could hold its slot.
    client.once("end", end);
  }

  // Intercept at emit so this runs before (and instead of) every other
  // upgrade listener, whatever order they were added in.
  server.emit = function (this: Server, event: string | symbol, ...args: unknown[]): boolean {
    if (event === "upgrade") {
      const req = args[0] as IncomingMessage;
      if (PLAY_PATH.test(req.url ?? "") || (req.url ?? "").startsWith("/play/")) {
        try {
          handle(req, args[1] as Duplex, args[2] as Buffer);
        } catch (e) {
          console.error("[gamehost] /play proxy", e);
          refuse(args[1] as Duplex, 500, "proxy error");
        }
        return true;
      }
    }
    return originalEmit.apply(this, [event, ...args] as Parameters<Server["emit"]>);
  } as Server["emit"];

  // Node only emits "upgrade" when someone listens; this listener sees only
  // non-/play upgrades and closes them when nobody else handles upgrades.
  const fallback = (_req: IncomingMessage, socket: Duplex) => {
    if (server.listenerCount("upgrade") === 1) socket.destroy();
  };
  server.on("upgrade", fallback);

  const detach = () => {
    server.off("upgrade", fallback);
    server.emit = originalEmit;
  };
  return Object.assign(detach, {
    recheck(partyId: string): number {
      let closed = 0;
      for (const c of [...(live.get(partyId) ?? [])]) {
        let ok = false;
        try {
          ok = !!opts.authorize?.(partyId, c.ticket);
        } catch {
          ok = false;
        }
        if (!ok) {
          c.end();
          closed++;
        }
      }
      return closed;
    },
  });
}
