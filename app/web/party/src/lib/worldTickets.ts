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
