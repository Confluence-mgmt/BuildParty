import { useEffect, useRef } from "react";
import type { PartyGame } from "@buildparty/protocol";

/**
 * T-24e: the party page hands its game world a fresh world ticket right before
 * every join and every retry. World tickets last two minutes, so the one in
 * the world's link goes stale; the game (Net, opened with ?fresh=1) asks this
 * page instead, and this page asks the party server with its own member or
 * host token, which never goes into a URL. Every request mints a new ticket:
 * nothing is cached.
 *
 * The game asks with {type: "bp-ticket-request", v: 1, nonce, party, member}
 * through window.parent.postMessage (a "Play here" frame) and the
 * BroadcastChannel "bp-ticket" (a game tab of this site); the answer is
 * {type: "bp-ticket", nonce, ticket}, sent back the way the request came.
 * Same origin, or (T-26d: builds are sandboxed, origin "null") a world tab this
 * page opened or a frame of this page, answered with targetOrigin "*" (an opaque
 * origin cannot be named; the window is one we checked). Only a request for this party that names this tab's own
 * member is answered; the game asks only when it joins this page's own /play.
 */
import { isOurWorldSource } from "./world";

export const TICKET_CHANNEL = "bp-ticket";

export interface TicketRequest {
  type: "bp-ticket-request";
  nonce: string;
  party: string;
  member: string;
}

export function readTicketRequest(data: unknown): TicketRequest | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  if (d.type !== "bp-ticket-request" || typeof d.nonce !== "string" || !d.nonce || d.nonce.length > 100) return undefined;
  return { type: d.type, nonce: d.nonce, party: typeof d.party === "string" ? d.party : "", member: typeof d.member === "string" ? d.member : "" };
}

export interface ServeOptions {
  partyId: string;
  /** Who this tab is (the welcome's member id); undefined until known. */
  memberId: () => string | undefined;
  /** Mints a fresh world ticket (POST /parties/:id/ticket). */
  fetchTicket: () => Promise<string>;
  win?: Window;
  /** BroadcastChannel constructor (tests). */
  Channel?: typeof BroadcastChannel;
}

/** Answers the game's ticket requests until the returned stop function is called. */
export function serveWorldTickets(o: ServeOptions): () => void {
  const win = o.win ?? window;
  const seen = new Set<string>();
  // Only a request that names this party and this tab's own member (from the link's ticket) is answered.
  const ours = (r: TicketRequest) => r.party === o.partyId && !!r.member && r.member === o.memberId();
  const answer = async (r: TicketRequest, reply: (m: unknown) => void) => {
    // One request reaches this page twice when a frame uses both ways: answer it once.
    if (seen.has(r.nonce)) return;
    seen.add(r.nonce);
    if (seen.size > 200) seen.delete(seen.values().next().value!);
    let ticket = "";
    try {
      ticket = await o.fetchTicket();
    } catch (e) {
      console.warn(`[world] could not get a fresh world ticket: ${(e as Error).message}`);
    }
    reply({ type: "bp-ticket", nonce: r.nonce, ticket });
  };
  const onMessage = (e: MessageEvent) => {
    const sandboxed = e.origin === "null" && isOurWorldSource(e.source, win);
    if (e.origin !== win.location.origin && !sandboxed) return;
    const r = readTicketRequest(e.data);
    if (!r || !ours(r)) return;
    const source = e.source as Window | null;
    void answer(r, (m) => source?.postMessage(m, sandboxed ? "*" : win.location.origin));
  };
  win.addEventListener("message", onMessage);
  const Channel = o.Channel ?? (typeof BroadcastChannel !== "undefined" ? BroadcastChannel : undefined);
  const channel = Channel ? new Channel(TICKET_CHANNEL) : undefined;
  if (channel) {
    channel.onmessage = (e: MessageEvent) => {
      const r = readTicketRequest(e.data);
      if (r && ours(r)) void answer(r, (m) => channel.postMessage(m));
    };
  }
  return () => {
    win.removeEventListener("message", onMessage);
    channel?.close();
  };
}

/**
 * T-20d: "the world is back, reconnect now" (after a crash restart or a
 * rolled-back reload). The game's Net otherwise waits out its backoff (up to
 * 8 s between tries); this hint makes it try at once. Discord's gateway sends
 * the same kind of hint (op 7 Reconnect). The message is
 * {type: "bp-world-back", v: 1, party}: the party id only, nothing secret.
 * It goes the ways the game asks for tickets: the BroadcastChannel (game tabs
 * of this site) and this page's own frames ("Play here"), same origin only.
 */
export interface WorldBack {
  type: "bp-world-back";
  v: 1;
  party: string;
}

/** True when `next` is the world running again after `prev`: from not running, or on another version or restart count. */
export function worldIsBack(prev: PartyGame | undefined, next: PartyGame | undefined): boolean {
  if (!next || next.status !== "running") return false;
  if (!prev || prev.status !== "running") return true;
  return prev.version !== next.version || prev.restarts !== next.restarts;
}

export function announceWorldBack(partyId: string, o: { win?: Window; Channel?: typeof BroadcastChannel } = {}): void {
  const win = o.win ?? window;
  const msg: WorldBack = { type: "bp-world-back", v: 1, party: partyId };
  const Channel = o.Channel ?? (typeof BroadcastChannel !== "undefined" ? BroadcastChannel : undefined);
  if (Channel) {
    const ch = new Channel(TICKET_CHANNEL);
    ch.postMessage(msg);
    ch.close();
  }
  // window.frames: this page's iframes; the target origin keeps it to same-origin ones.
  for (let i = 0; i < win.frames.length; i++) {
    try {
      win.frames[i]?.postMessage(msg, win.location.origin);
    } catch {
      /* a frame that went away */
    }
  }
}

/**
 * Announces the world back once per comeback, as the party's `game` message
 * changes. The page's first game message is not a comeback (also after an
 * empty first render): a game that opens then joins on its own.
 */
export function useWorldBackHint(partyId: string, game: PartyGame | undefined, announce: (partyId: string) => void = (p) => announceWorldBack(p)): void {
  const prev = useRef<{ game: PartyGame | undefined } | undefined>(undefined);
  useEffect(() => {
    const before = prev.current;
    prev.current = { game };
    // Only a world this page saw before (running or not) can come back.
    if (before?.game && worldIsBack(before.game, game)) announce(partyId);
    // announce is a stable default in the page; tests pass their own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, game]);
}
