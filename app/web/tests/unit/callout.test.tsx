import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Callout, CalloutRequest, PartyGame } from "@buildparty/protocol";
import { CalloutRequest as CalloutRequestSchema } from "@buildparty/protocol";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import { calloutIsOurs, calloutRequest, listenForCallouts, readGameCallout, thingName } from "../../party/src/lib/callout";
import { openWorld } from "../../party/src/lib/world";
import { demoBoard, renderParty, viewFor } from "./fixtures";

const SHOT = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
const fromGame = {
  type: "bp-callout",
  v: 1,
  game: "BuildParty kit: platformer",
  objectId: "coin_5_7",
  label: "coin_5_7",
  scene: "res://kit/scenes/Coin.tscn",
  script: "res://kit/coin.gd",
  pos: { x: 176, y: 240, z: 0 },
  marker: { x: 0.165, y: 0.7 },
  screenshot: SHOT,
};

function post(data: unknown, origin = window.location.origin, source: MessageEventSource | null = null) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
  });
}

describe("T-21 call-outs: the game's message", () => {
  it("reads only well-formed fields", () => {
    expect(readGameCallout(fromGame)).toEqual(fromGame);
    expect(readGameCallout({ ...fromGame, type: "other" })).toBeUndefined();
    expect(readGameCallout({ ...fromGame, v: 2 })).toBeUndefined();
    const bad = readGameCallout({ ...fromGame, screenshot: "javascript:alert(1)", pos: { x: "1" }, marker: { x: 3, y: -1 }, objectId: 7 });
    expect(bad?.screenshot).toBeUndefined();
    expect(bad?.pos).toBeUndefined();
    expect(bad?.objectId).toBeUndefined();
    expect(bad?.marker).toEqual({ x: 1, y: 0 });
  });

  it("becomes a protocol CalloutRequest with game-relative files", () => {
    const req = calloutRequest(readGameCallout(fromGame)!, "  too shiny ", ["too-big"]);
    expect(req).toEqual({
      text: "too shiny",
      chips: ["too-big"],
      objectId: "coin_5_7",
      label: "coin_5_7",
      scene: "kit/scenes/Coin.tscn",
      script: "kit/coin.gd",
      pos: fromGame.pos,
      marker: fromGame.marker,
      screenshot: SHOT,
    } satisfies CalloutRequest);
    expect(CalloutRequestSchema.safeParse(req).success).toBe(true);
    expect(calloutRequest({ type: "bp-callout", v: 1, scene: "res://../x" }, "x", []).scene).toBeUndefined();
    expect(thingName({ objectId: "enemy_12" })).toBe("enemy");
    expect(thingName({})).toBe("this spot");
  });

  it("takes call-outs from this party's world only", () => {
    const page = { protocol: "https:", host: "bp.example" };
    const game = { url: "/play/p1" };
    const ours = readGameCallout({ ...fromGame, world: "wss://bp.example/play/p1" })!;
    const theirs = readGameCallout({ ...fromGame, world: "wss://bp.example/play/p2" })!;
    expect(ours.world).toBe("wss://bp.example/play/p1");
    expect(calloutIsOurs(ours, game, page)).toBe(true);
    expect(calloutIsOurs(theirs, game, page)).toBe(false);
    expect(calloutIsOurs(ours, undefined, page)).toBe(false);
    expect(calloutIsOurs(readGameCallout(fromGame)!, undefined, page)).toBe(true);
    const got = vi.fn();
    const stop = listenForCallouts(got, window, (c) => calloutIsOurs(c, game, page));
    post({ ...fromGame, world: "wss://bp.example/play/p2" });
    expect(got).not.toHaveBeenCalled();
    post({ ...fromGame, world: "wss://bp.example/play/p1" });
    expect(got).toHaveBeenCalledTimes(1);
    stop();
  });

  it("T-26b: a world the party ran a moment ago still counts; every drop is counted and logged", () => {
    const page = { protocol: "https:", host: "bp.example" };
    const ours = readGameCallout({ ...fromGame, world: "wss://bp.example/play/p1" })!;
    // view.game is briefly null while the world restarts: the recent world still matches.
    expect(calloutIsOurs(ours, [null, { url: "/play/p1" }], page)).toBe(true);
    expect(calloutIsOurs(ours, [null, { url: "/play/p2" }], page)).toBe(false);
    const w = window as unknown as { __bpCalloutDrops?: { count: number; last?: { world?: string } } };
    delete w.__bpCalloutDrops;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const got = vi.fn();
    const stop = listenForCallouts(got, window, (c) => calloutIsOurs(c, { url: "/play/p1" }, page));
    post({ ...fromGame, world: "wss://bp.example/play/p2" });
    post({ ...fromGame, world: "wss://bp.example/play/p2" });
    stop();
    expect(got).not.toHaveBeenCalled();
    const drops = () => w.__bpCalloutDrops;
    expect(drops()?.count).toBe(2);
    expect(drops()?.last?.world).toBe("wss://bp.example/play/p2");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/dropped a call-out .*2 so far/));
    warn.mockRestore();
  });

  it("listens to same-origin frames only", () => {
    const got = vi.fn();
    const stop = listenForCallouts(got);
    post(fromGame, "https://evil.example");
    expect(got).not.toHaveBeenCalled();
    post(fromGame);
    expect(got).toHaveBeenCalledTimes(1);
    stop();
    post(fromGame);
    expect(got).toHaveBeenCalledTimes(1);
  });

  it("T-26d: from a sandboxed build (origin null) only when it is a world tab this page opened or a frame of this page", () => {
    const got = vi.fn();
    const stop = listenForCallouts(got);
    const stranger = { closed: false } as unknown as Window;
    post(fromGame, "null", stranger);
    post(fromGame, "null", null);
    expect(got, "a null-origin message from a window we never opened").not.toHaveBeenCalled();
    // A world tab opened with openWorld.
    const tab = { closed: false } as unknown as Window;
    const open = vi.spyOn(window, "open").mockReturnValue(tab);
    expect(openWorld("/party-worlds/p1/k/v1/index.html#server=x")).toBe(true);
    expect(open).toHaveBeenCalledWith("/party-worlds/p1/k/v1/index.html#server=x", "_blank");
    post(fromGame, "null", tab);
    expect(got).toHaveBeenCalledTimes(1);
    // Once closed it no longer counts (the WindowProxy may be reused).
    (tab as unknown as { closed: boolean }).closed = true;
    post(fromGame, "null", tab);
    expect(got).toHaveBeenCalledTimes(1);
    // A sandboxed frame of this page ("Play here").
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    post(fromGame, "null", frame.contentWindow);
    expect(got).toHaveBeenCalledTimes(2);
    frame.remove();
    open.mockRestore();
    stop();
  });

  it("T-26d: a popup blocker leaves the link to open normally", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    expect(openWorld("/x")).toBe(false);
    open.mockRestore();
  });
});

describe("T-21 call-outs: the sheet", () => {
  function setup(sendImpl?: (r: CalloutRequest) => Promise<Callout>) {
    const sent: CalloutRequest[] = [];
    const api = {
      send: vi.fn(async (r: CalloutRequest) => {
        sent.push(r);
        return sendImpl ? sendImpl(r) : ({ id: "co_1", memberId: "m1", text: r.text || "x", status: "confirming" } as Callout);
      }),
    };
    const utils = render(<PartyScreen view={viewFor(demoBoard(), "m1")} send={vi.fn()} layout="desktop" callouts={api} />);
    return { ...utils, api, sent };
  }

  it("opens over the game with the screenshot and marker; chips and words go out", async () => {
    const { sent } = setup();
    expect(screen.queryByRole("dialog")).toBeNull();
    post(fromGame);
    const sheet = screen.getByRole("dialog", { name: "What's wrong with the coin?" });
    // UI-5: a bottom Sheet (UI-1) with big chips; the words box has focus.
    expect(sheet.closest(".sheet-layer")).toHaveClass("sheet-bottom");
    expect(within(sheet).getByRole("group", { name: "Quick picks" }).querySelectorAll("button.chip").length).toBeGreaterThanOrEqual(4);
    await waitFor(() => expect(within(sheet).getByLabelText("Say it your way")).toHaveFocus());
    expect(within(sheet).getByRole("img", { name: /pointed at the coin/ })).toHaveAttribute("src", SHOT);
    const marker = within(sheet).getByTestId("callout-marker");
    expect(marker.style.left).toBe("16.5%");
    expect(marker.style.top).toBe("70%");
    const send = within(sheet).getByRole("button", { name: "Send call-out" });
    expect(send).toBeDisabled();
    await userEvent.click(within(sheet).getByRole("button", { name: "Too big" }));
    expect(within(sheet).getByRole("button", { name: "Too big" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(within(sheet).getByLabelText("Say it your way"), "it covers the path");
    await userEvent.click(send);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ text: "it covers the path", chips: ["too-big"], objectId: "coin_5_7", scene: "kit/scenes/Coin.tscn" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the sheet open with the error when sending fails; Cancel closes it", async () => {
    setup(async () => {
      throw new Error("one call-out at a time: wait a moment");
    });
    post(fromGame);
    await userEvent.click(screen.getByRole("button", { name: "Broken" }));
    await userEvent.click(screen.getByRole("button", { name: "Send call-out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("wait a moment");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("without a call-out API (tests, the mock) nothing opens", () => {
    renderParty();
    post(fromGame);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("T-21 call-outs: the Board list and Play here", () => {
  it("shows open call-outs with thumbnail, status and a link to the task; dropped ones are hidden", () => {
    const board = demoBoard();
    const lane = board.lanes[0]!;
    board.tasks.push({ id: "t-co_2", laneId: lane.id, title: "Make the coin smaller", acceptance: ["smaller"], status: "doing", agent: `lane:${lane.id}` });
    const who = board.members[1]!;
    const callouts: Callout[] = [
      { id: "co_1", memberId: who.id, text: "meh", status: "dropped" },
      { id: "co_2", memberId: who.id, text: "too big", objectId: "coin_5_7", status: "open", taskId: "t-co_2", screenshotUrl: "http://localhost/callout-shots/p1/co_2.jpg", marker: { x: 0.5, y: 0.5 } },
      { id: "co_3", memberId: board.members[0]!.id, text: "broken", status: "confirming", confirm: "Make the door work again?" },
    ];
    renderParty({ board, view: { session: { stage: "built", callouts } } });
    const list = screen.getByRole("region", { name: "Call-outs" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("waiting for a yes");
    expect(items[0]).toHaveTextContent("Make the door work again?");
    expect(items[1]).toHaveTextContent(`${who.name} on coin_5_7: too big`);
    expect(within(items[1]!).getByRole("link", { name: /Task: Make the coin smaller/ })).toHaveAttribute("href", "#task-t-co_2");
    expect(document.getElementById("task-t-co_2")).not.toBeNull();
  });

  it("Play here runs the world in the page", async () => {
    const running: PartyGame = { status: "running", url: "/play/p1", version: "main", gameSlug: "mp-platformer", token: "tok", players: 1, restarts: 0 };
    renderParty({ view: { game: running } });
    await userEvent.click(screen.getByRole("button", { name: "Play here" }));
    // UI-5: on the Stage, full-bleed, in a sandboxed frame (T-26d), with the HUD; "Back to party" leaves.
    const frame = within(screen.getByRole("main", { name: "Stage" })).getByTitle("Game world");
    expect(frame.getAttribute("src")).toMatch(/^\/worlds\/mp-platformer\/index\.html#server=/);
    expect(frame.getAttribute("sandbox"), "T-26d: scripts only, never the app origin").toBe("allow-scripts allow-pointer-lock");
    expect(screen.getByTestId("world-hud")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to party" }));
    expect(screen.queryByTitle("Game world")).toBeNull();
  });
});
