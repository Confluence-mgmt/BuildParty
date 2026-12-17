/**
 * The /play/:partyId WebSocket proxy (T-22). Browsers (phones too) reach a
 * party's game server on the app's own origin, so they need no extra port and
 * get wss:// from the same TLS that serves the page. The proxy pipes the raw
 * upgraded TCP stream to the game server's local port; the game server checks
 * the party's game token itself (Net's auth step).
 */
import type { IncomingMessage, Server } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import type { ProxyTarget } from "./types.ts";
import { SAFE_ID } from "./util.ts";

export const PLAY_PATH = /^\/play\/([^/?#]+)\/?(\?.*)?$/;

export interface PlayProxyOptions {
  /** Where a party's WebSocket goes; undefined = no world running. */
  target(partyId: string): ProxyTarget | undefined;
  opened?(partyId: string): void;
  closed?(partyId: string): void;
  /** Open connections allowed per party (Godot caps players itself). */
  maxPerParty?: number;
}

function refuse(socket: Duplex, code: number, text: string): void {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
  }
  socket.destroy();
}

/**
 * Takes `upgrade` requests for /play/... before any other upgrade handler
 * (Colyseus's WebSocket server answers every other path). Returns a detach
 * function.
 */
export function attachPlayProxy(server: Server, opts: PlayProxyOptions): () => void {
  const open = new Map<string, number>();
  const max = opts.maxPerParty ?? 16;
  const originalEmit = server.emit;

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
    const target = opts.target(partyId);
    if (!target) return refuse(client, 503, "the world is not running; press Join world");
    if ((open.get(partyId) ?? 0) >= max) return refuse(client, 503, "too many connections to this world");

    // The slot is taken now, so a burst cannot get past the cap while connecting.
    open.set(partyId, (open.get(partyId) ?? 0) + 1);
    let slot = true;
    const freeSlot = () => {
      if (!slot) return;
      slot = false;
      const n = (open.get(partyId) ?? 1) - 1;
      if (n <= 0) open.delete(partyId);
      else open.set(partyId, n);
    };
    const upstream: Socket = connect({ host: target.host, port: target.port });
    let counted = false;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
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
      // Same request, path rewritten to "/" (plus the query) for the game server.
      const query = m?.[2] ?? "";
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
      if (head.length) upstream.write(head);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.once("error", () => {
      if (!counted) refuse(client, 502, "the world did not answer");
      end();
    });
    upstream.once("close", end);
    client.once("error", end);
    client.once("close", end);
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

  return () => {
    server.off("upgrade", fallback);
    server.emit = originalEmit;
  };
}
