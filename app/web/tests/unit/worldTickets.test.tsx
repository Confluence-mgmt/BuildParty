// T-24e: the party page hands its game world a fresh world ticket before
// every join and retry; the world's link and an open frame keep their URL
// while only the ticket changes; call-outs match their world whatever ticket.
import { act, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PartyGame } from "@buildparty/protocol";
import { announceWorldBack, readTicketRequest, serveWorldTickets, TICKET_CHANNEL, useWorldBackHint, worldIsBack } from "../../party/src/lib/worldTickets";
import { httpWorldTicket } from "../../party/src/net/tickets";
import { openWorld, sameWorldLink, withoutTicket, worldLink } from "../../party/src/lib/world";
import { calloutIsOurs } from "../../party/src/lib/callout";
import { renderParty } from "./fixtures";

/** A same-process stand-in for BroadcastChannel: every instance of a name hears the others. */
class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  closed = false;
  constructor(readonly name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all) if (c !== this && !c.closed && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    this.closed = true;
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  FakeChannel.all = [];
  vi.restoreAllMocks();
});

describe("T-24e fresh world tickets", () => {
  it("answers a game tab's request with a newly minted ticket every time (nothing cached)", async () => {
    let n = 0;
    const fetchTicket = vi.fn(async () => `bpt1.fresh${++n}.sig`);
    const stop = serveWorldTickets({ partyId: "p1", memberId: () => "m1", fetchTicket, Channel: FakeChannel as unknown as typeof BroadcastChannel });
    const game = new FakeChannel(TICKET_CHANNEL);
    const got: unknown[] = [];
    game.onmessage = (e) => got.push(e.data);
    game.postMessage({ type: "bp-ticket-request", v: 1, nonce: "a", party: "p1", member: "m1" });
    await flush();
    game.postMessage({ type: "bp-ticket-request", v: 1, nonce: "b", party: "p1", member: "m1" });
    await flush();
    expect(got).toEqual([
      { type: "bp-ticket", nonce: "a", ticket: "bpt1.fresh1.sig" },
      { type: "bp-ticket", nonce: "b", ticket: "bpt1.fresh2.sig" },
    ]);
    expect(fetchTicket).toHaveBeenCalledTimes(2);
    stop();
    game.postMessage({ type: "bp-ticket-request", v: 1, nonce: "c", party: "p1", member: "m1" });
    await flush();
    expect(fetchTicket).toHaveBeenCalledTimes(2);
  });

  it("answers only for this party and this member (named), once per request", async () => {
    const fetchTicket = vi.fn(async () => "bpt1.t.sig");
    serveWorldTickets({ partyId: "p1", memberId: () => "m1", fetchTicket, Channel: FakeChannel as unknown as typeof BroadcastChannel });
    const game = new FakeChannel(TICKET_CHANNEL);
    const got: unknown[] = [];
    game.onmessage = (e) => got.push(e.data);
    game.postMessage({ type: "bp-ticket-request", nonce: "x", party: "p2", member: "m1" });
    game.postMessage({ type: "bp-ticket-request", nonce: "y", party: "p1", member: "m9" });
    game.postMessage({ type: "something-else", nonce: "z", party: "p1" });
    await flush();
    expect(got).toEqual([]);
    // A request that names no member (a crafted link without a ticket) gets nothing.
    game.postMessage({ type: "bp-ticket-request", nonce: "e", party: "p1", member: "" });
    await flush();
    expect(got).toEqual([]);
    expect(fetchTicket).not.toHaveBeenCalled();
    game.postMessage({ type: "bp-ticket-request", nonce: "n", party: "p1", member: "m1" });
    game.postMessage({ type: "bp-ticket-request", nonce: "n", party: "p1", member: "m1" });
    await flush();
    expect(got).toEqual([{ type: "bp-ticket", nonce: "n", ticket: "bpt1.t.sig" }]);
    expect(readTicketRequest({ type: "bp-ticket-request", nonce: "" })).toBeUndefined();
  });

  it("a frame's postMessage is answered to that frame; other origins are ignored; a failed mint answers empty", async () => {
    const fetchTicket = vi.fn(async () => {
      throw new Error("401 member or host token required");
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const stop = serveWorldTickets({ partyId: "p1", memberId: () => "m1", fetchTicket, Channel: FakeChannel as unknown as typeof BroadcastChannel });
    const frame = { postMessage: vi.fn() };
    const req = { type: "bp-ticket-request", nonce: "f1", party: "p1", member: "m1" };
    window.dispatchEvent(new MessageEvent("message", { data: req, origin: "https://evil.example", source: frame as unknown as Window }));
    await flush();
    expect(fetchTicket).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: req, origin: window.location.origin, source: frame as unknown as Window }));
    await flush();
    await flush();
    expect(frame.postMessage).toHaveBeenCalledWith({ type: "bp-ticket", nonce: "f1", ticket: "" }, window.location.origin);
    stop();
  });

  it("T-26d: a sandboxed world (origin null) is answered only when it is a tab this page opened or its own frame, to targetOrigin *", async () => {
    const fetchTicket = vi.fn(async () => "bpt1.fresh");
    const stop = serveWorldTickets({ partyId: "p1", memberId: () => "m1", fetchTicket, Channel: FakeChannel as unknown as typeof BroadcastChannel });
    const stranger = { postMessage: vi.fn(), closed: false };
    window.dispatchEvent(new MessageEvent("message", { data: { type: "bp-ticket-request", nonce: "n1", party: "p1", member: "m1" }, origin: "null", source: stranger as unknown as Window }));
    await flush();
    expect(fetchTicket, "a null-origin window we never opened gets nothing").not.toHaveBeenCalled();
    const tab = { postMessage: vi.fn(), closed: false };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    expect(openWorld("/party-worlds/p1/k/v1/index.html#fresh=1")).toBe(true);
    window.dispatchEvent(new MessageEvent("message", { data: { type: "bp-ticket-request", nonce: "n2", party: "p1", member: "m1" }, origin: "null", source: tab as unknown as Window }));
    await flush();
    await flush();
    expect(tab.postMessage).toHaveBeenCalledWith({ type: "bp-ticket", nonce: "n2", ticket: "bpt1.fresh" }, "*");
    open.mockRestore();
    tab.closed = true;
    stop();
  });

  it("mints through POST /parties/:id/ticket with the seat's token", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ticket: "bpt1.a.b" }), { status: 201 }));
    expect(await httpWorldTicket("p 1", "tok", "http://srv")()).toBe("bpt1.a.b");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://srv/parties/p%201/ticket");
    expect(init).toMatchObject({ method: "POST", headers: { authorization: "Bearer tok" }, cache: "no-store" });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "member or host token required" }), { status: 401 }));
    await expect(httpWorldTicket("p1", "bad", "http://srv")()).rejects.toThrow(/token required/);
  });

  it("the world link asks for fresh tickets on the party's own server; links compare without tickets", () => {
    const g = { url: "/play/p1?ticket=bpt1.old", gameSlug: "mp-smoke", token: "tok" };
    const link = worldLink(g, { protocol: "https:", host: "h" });
    // T-26d: the settings are in the fragment.
    const frag = (u: string) => new URLSearchParams(new URL(u, "http://x").hash.slice(1));
    expect(frag(link).get("fresh")).toBe("1");
    expect(frag(worldLink({ ...g, url: "wss://x.edgegap.net:3" }, { protocol: "https:", host: "h" })).get("fresh")).toBeNull();
    expect(withoutTicket("/play/p1?ticket=a&x=1#f")).toBe("/play/p1?x=1#f");
    expect(withoutTicket("/play/p1?ticket=a")).toBe("/play/p1");
    const newer = worldLink({ ...g, url: "/play/p1?ticket=bpt1.new" }, { protocol: "https:", host: "h" });
    expect(newer).not.toBe(link);
    expect(sameWorldLink(link, newer)).toBe(true);
    expect(sameWorldLink(link, worldLink({ ...g, url: "/play/p2?ticket=bpt1.old" }, { protocol: "https:", host: "h" }))).toBe(false);
    // A call-out from a world opened with an older ticket is still this party's.
    const c = { world: "wss://h/play/p1?ticket=bpt1.old", objectId: "x" } as Parameters<typeof calloutIsOurs>[0];
    expect(calloutIsOurs(c, { url: "/play/p1?ticket=bpt1.new" } as PartyGame, { protocol: "https:", host: "h" })).toBe(true);
    expect(calloutIsOurs(c, { url: "/play/p2?ticket=bpt1.new" } as PartyGame, { protocol: "https:", host: "h" })).toBe(false);
  });

  it("an open Play here frame keeps its URL when only the ticket changes, and moves when the world does", async () => {
    const running: PartyGame = { status: "running", url: "/play/p1?ticket=bpt1.one", version: "main", gameSlug: "mp-smoke", token: "tok", players: 1, restarts: 0 };
    const r = renderParty({ view: { game: running } });
    // UI-5: Play here plays the world on the Stage (full-bleed, sandboxed frame).
    await userEvent.click(within(screen.getByRole("region", { name: "Game world" })).getByRole("button", { name: "Play here" }));
    const src = () => within(screen.getByTestId("play-view")).getByTitle("Game world").getAttribute("src")!;
    const first = src();
    expect(first).toContain("ticket%3Dbpt1.one");
    act(() => r.update({ view: { game: { ...running, url: "/play/p1?ticket=bpt1.two", players: 2 } } }));
    expect(src()).toBe(first);
    act(() => r.update({ view: { game: { ...running, url: "/play/p1?ticket=bpt1.three", version: "v2", web: "/party-worlds/p1/0123abcd/v2/index.html" } } }));
    expect(src()).not.toBe(first);
    expect(src()).toContain("ticket%3Dbpt1.three");
  });

  it("T-26d: the Join world link always carries the current ticket (a tab opened without the script cannot ask for one)", () => {
    const running: PartyGame = { status: "running", url: "/play/p1?ticket=bpt1.one", version: "main", gameSlug: "mp-smoke", token: "tok", players: 1, restarts: 0 };
    const r = renderParty({ view: { game: running } });
    const href = () => within(screen.getByRole("region", { name: "Game world" })).getByRole("link", { name: "Join world" }).getAttribute("href")!;
    expect(href()).toContain("ticket%3Dbpt1.one");
    act(() => r.update({ view: { game: { ...running, url: "/play/p1?ticket=bpt1.two", players: 2 } } }));
    expect(href()).toContain("ticket%3Dbpt1.two");
  });
});

// T-20d: when the party page sees its world come back (after a crash restart
// or a rolled-back reload), it tells its game to reconnect now instead of
// waiting out the backoff.
describe("T-20d world back hint", () => {
  const game = (o: Partial<PartyGame> = {}): PartyGame => ({ status: "running", url: "/play/p1", version: "v3", gameSlug: "jumpy", token: "t", players: 2, restarts: 0, ...o });

  it("the world is back when it runs again, or runs another version or restart", () => {
    expect(worldIsBack(game({ status: "crashed" }), game())).toBe(true);
    expect(worldIsBack(game({ status: "starting" }), game())).toBe(true);
    expect(worldIsBack(undefined, game())).toBe(true);
    expect(worldIsBack(game({ version: "v5b" }), game({ version: "v3" })), "a rollback").toBe(true);
    expect(worldIsBack(game(), game({ restarts: 1 })), "a crash restart seen only as a count").toBe(true);
    expect(worldIsBack(game(), game({ players: 1 })), "only the player count changed").toBe(false);
    expect(worldIsBack(game(), game({ status: "crashed" }))).toBe(false);
    expect(worldIsBack(game(), undefined)).toBe(false);
  });

  it("tells game tabs (BroadcastChannel) and this page's frames, same origin only, with the party id and nothing else", () => {
    const tab = new FakeChannel(TICKET_CHANNEL);
    const heard: unknown[] = [];
    tab.onmessage = (e) => heard.push(e.data);
    const frame = { postMessage: vi.fn() };
    const win = { location: { origin: "http://localhost" }, frames: { length: 1, 0: frame } } as unknown as Window;
    announceWorldBack("p1", { win, Channel: FakeChannel as unknown as typeof BroadcastChannel });
    const msg = { type: "bp-world-back", v: 1, party: "p1" };
    expect(heard).toEqual([msg]);
    expect(frame.postMessage).toHaveBeenCalledWith(msg, "http://localhost");
    expect(FakeChannel.all.filter((c) => c !== tab).every((c) => c.closed), "the page's channel is closed after").toBe(true);
  });

  it("the page announces once per comeback, not on every game update", () => {
    const announce = vi.fn();
    const { rerender } = renderHook(({ g }) => useWorldBackHint("p1", g, announce), { initialProps: { g: game({ status: "crashed" }) as PartyGame | undefined } });
    expect(announce).not.toHaveBeenCalled();
    rerender({ g: game() });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("p1");
    rerender({ g: game({ players: 1 }) });
    rerender({ g: game({ players: 2 }) });
    expect(announce).toHaveBeenCalledTimes(1);
    rerender({ g: game({ version: "v3", restarts: 1 }) });
    expect(announce).toHaveBeenCalledTimes(2);
    rerender({ g: undefined });
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it("the first game message of a page is not a comeback (the game joins on its own)", () => {
    const announce = vi.fn();
    renderHook(() => useWorldBackHint("p1", game(), announce));
    expect(announce).not.toHaveBeenCalled();
 
    // A page whose first render had no game yet: its first game message is not a comeback either.
    const later = vi.fn();
    const { rerender } = renderHook(({ g }) => useWorldBackHint("p1", g, later), { initialProps: { g: undefined as PartyGame | undefined } });
    rerender({ g: game() });
    expect(later).not.toHaveBeenCalled();
    rerender({ g: game({ status: "crashed" }) });
    rerender({ g: game() });
    expect(later).toHaveBeenCalledTimes(1);
  });
});
