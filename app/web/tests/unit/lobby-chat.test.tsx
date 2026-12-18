// UI-2: invite, lobby and buddy chat (hybrid spec 4.2 and 4.3).
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { hostOnly } from "../../mock/demo";
import { ChatPanel } from "../../party/src/components/ChatPanel";
import { buddyMood, openQuestion } from "../../party/src/components/chat/mood";
import { JoinCodePage, NameForm } from "../../party/src/components/JoinPage";
import { cleanCode } from "../../party/src/components/lobby/JoinByCode";
import { rollName } from "../../party/src/components/lobby/nameDice";
import { ShareSheet } from "../../party/src/components/ShareSheet";
import { initialView, reducePartyView, type ChatEntry } from "../../party/src/lib/partyState";
import { HttpError } from "../../party/src/lib/errors";
import { fetchRoomCode, turnRoomCodeOff, type PartyApi } from "../../party/src/net/api";
import { join, must } from "./util";
import { renderParty } from "./fixtures";

const v = PROTOCOL_VERSION;

describe("room code", () => {
  it("cleanCode reads what people type", () => {
    expect(cleanCode("moss")).toBe("MOSS");
    expect(cleanCode(" m o-s s ")).toBe("MOSS");
    expect(cleanCode("mos")).toBeUndefined();
    expect(cleanCode("m0ss")).toBeUndefined();
  });

  it("the invite card shows the code at display size, a QR and Copy link", () => {
    render(<ShareSheet url="http://localhost/join/tok1" code="moss" />);
    expect(screen.getByTestId("room-code")).toHaveTextContent("MOSS");
    expect(screen.getByRole("img", { name: "QR code to join this party" })).toBeInTheDocument();
    expect(screen.getByTestId("copy-link")).toHaveTextContent("Copy link");
    expect(screen.getByLabelText("Invite link")).toHaveValue("http://localhost/join/tok1");
  });

  it("join by code: the code opens the invite's join page (which still asks for a name)", async () => {
    const resolveCode = vi.fn(async () => ({ partyId: "p1", inviteToken: "tok9", hostName: "Mike" }));
    const api: PartyApi = { createParty: vi.fn(), resolveInvite: vi.fn(), resolveCode };
    render(
      <MemoryRouter initialEntries={["/join"]}>
        <Routes>
          <Route path="/join" element={<JoinCodePage api={api} />} />
          <Route path="/join/:token" element={<p>join page for the invite</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const join = screen.getByTestId("code-join");
    expect(join).toBeDisabled();
    await userEvent.type(screen.getByTestId("code-input"), "moss");
    await userEvent.click(join);
    expect(resolveCode).toHaveBeenCalledWith("MOSS");
    expect(await screen.findByText("join page for the invite")).toBeInTheDocument();
  });

  it("join by code: an unknown code and too many tries say so in plain words", async () => {
    const resolveCode = vi.fn().mockRejectedValueOnce(new HttpError("no party with that code", 404)).mockRejectedValueOnce(new HttpError("slow down", 429));
    const api: PartyApi = { createParty: vi.fn(), resolveInvite: vi.fn(), resolveCode };
    render(
      <MemoryRouter>
        <JoinCodePage api={api} />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByTestId("code-input"), "fern");
    await userEvent.click(screen.getByTestId("code-join"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/No party is using FERN/);
    await userEvent.click(screen.getByTestId("code-join"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Too many tries/));
  });
});

describe("fetchRoomCode", () => {
  it("sends the token, reads the code, and treats 404 (none yet, or off) and 503 (none free) as no code", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const replies = [
      new Response(JSON.stringify({ code: "MOSS", off: false })),
      new Response("{}", { status: 404 }),
      new Response("{}", { status: 503 }),
      new Response(JSON.stringify({ code: null, off: true }), { status: 404 }),
      new Response(JSON.stringify({ code: "FERN", off: false })),
      new Response(null, { status: 204 }),
    ];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (calls.push([url, init]), replies.shift()!));
    expect(await fetchRoomCode("p1", "tok", "http://x")).toEqual({ code: "MOSS", off: false });
    expect(await fetchRoomCode("p1", "tok", "http://x")).toEqual({ off: false });
    expect(await fetchRoomCode("p1", "tok", "http://x")).toEqual({ off: false });
    expect(await fetchRoomCode("p1", "tok", "http://x")).toEqual({ off: true });
    expect(await fetchRoomCode("p1", "tok", "http://x", true)).toEqual({ code: "FERN", off: false });
    await turnRoomCodeOff("p1", "host", "http://x");
    expect(calls[0]![0]).toBe("http://x/parties/p1/code");
    expect((calls[0]![1]!.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(calls[0]![1]!.body).toBe("{}");
    expect(calls[4]![1]!.body).toBe(JSON.stringify({ enable: true }));
    expect(calls[5]![1]!.method).toBe("DELETE");
    vi.unstubAllGlobals();
  });
});

describe("the host's room-code switch", () => {
  it("shows Turn room code off with a code, Turn room code on once off, and nothing on a friend's page", async () => {
    const setOn = vi.fn();
    const { rerender } = render(<ShareSheet url="http://localhost/join/tok1" code="MOSS" control={{ off: false, setOn }} />);
    const toggle = screen.getByTestId("room-code-toggle");
    expect(toggle).toHaveTextContent("Turn room code off");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(toggle);
    expect(setOn).toHaveBeenLastCalledWith(false);
    rerender(<ShareSheet url="http://localhost/join/tok1" control={{ off: true, setOn }} />);
    expect(screen.getByTestId("room-code-off")).toHaveTextContent(/Room code is off/);
    expect(screen.getByRole("img", { name: "QR code to join this party" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn room code on" }));
    expect(setOn).toHaveBeenLastCalledWith(true);
    rerender(<ShareSheet url="http://localhost/join/tok1" code="MOSS" />);
    expect(screen.queryByTestId("room-code-toggle")).toBeNull();
  });
});

describe("seats and the start button", () => {
  it("6 seats: friends filled in their colours, the rest dashed Invite slots", () => {
    const board = must(join(hostOnly(), { id: "ana", name: "Ana" }));
    renderParty({ board, me: "m1", layout: "desktop" });
    const members = screen.getByRole("region", { name: "Members" });
    expect(within(members).getAllByTestId("seat-filled")).toHaveLength(2);
    expect(within(members).getAllByTestId("seat-open")).toHaveLength(4);
    expect(within(members).getByRole("listitem", { name: /^Mike/ })).toBeInTheDocument(); expect(within(members).getByRole("listitem", { name: /\(host, you\)/ })).toBeInTheDocument();
    expect(within(members).getByRole("button", { name: "Invite a friend to seat 3" })).toBeInTheDocument();
    const style = within(members).getAllByTestId("seat-filled")[1]!.getAttribute("style") ?? "";
    expect(style).toMatch(/--seat/);
  });

  it("with friends in, the host's lobby button reads Everyone's in, start", async () => {
    const board = must(join(hostOnly(), { id: "ana", name: "Ana" }));
    const { send } = renderParty({ board, me: "m1", layout: "desktop" });
    const start = screen.getByTestId("start-phase");
    expect(start).toHaveTextContent("Everyone's in, start");
    await userEvent.click(start);
    expect(send).toHaveBeenLastCalledWith({ v, type: "start-phase", phase: "ideate" });
    expect(screen.queryByText("Play solo?")).toBeNull();
  });

  it("alone, the one start button is Play solo?", () => {
    renderParty({ board: hostOnly(), me: "m1", layout: "desktop" });
    expect(screen.getAllByTestId("start-phase")).toHaveLength(1);
    expect(screen.getByTestId("start-phase")).toHaveTextContent("Play solo?");
  });

  it("the dice gives a fun name that differs from the one showing", async () => {
    const onSubmit = vi.fn();
    render(<NameForm busy={false} submitLabel="Join" initial="Pixel Fox" onSubmit={onSubmit} />);
    await userEvent.click(screen.getByTestId("name-dice"));
    const name = (screen.getByLabelText("Your name") as HTMLInputElement).value;
    expect(name).toMatch(/^\w+ \w+$/);
    expect(name).not.toBe("Pixel Fox");
    let n = 0;
    expect(rollName("Pixel Fox", () => [0, 0, 0.2, 0.2][n++ % 4]!)).not.toBe("Pixel Fox");
  });
});

describe("buddy chat", () => {
  const ask: ChatEntry = { id: 2, from: "buddy", buddyName: "Pip", text: 'Here\'s your pitch card:\n"Glow Caves": light the caves\nMay I post this to the Board?', choices: ["Yes, post it", "Change something", "Drop it"] };

  it("a buddy question ends with its chips plus Say it my way; a chip sends its words", async () => {
    const send = vi.fn();
    render(<ChatPanel buddyName="Pip" chat={[{ id: 1, from: "me", text: "a cave game" }, ask]} typing={false} send={send} seatIndex={1} />);
    const chips = screen.getAllByTestId("quick-reply");
    expect(chips.map((c) => c.textContent)).toEqual(["Yes, post it", "Change something", "Drop it"]);
    expect(screen.getByTestId("say-my-way")).toBeInTheDocument();
    await userEvent.click(chips[0]!);
    expect(send).toHaveBeenLastCalledWith({ v, type: "chat-to-buddy", text: "Yes, post it" });
    await userEvent.click(screen.getByTestId("say-my-way"));
    expect(screen.getByLabelText("Message your buddy")).toHaveFocus();
  });

  it("chips go once I answer; only the open question has them", () => {
    render(<ChatPanel buddyName="Pip" chat={[ask, { id: 3, from: "me", text: "yes" }]} typing={false} send={vi.fn()} />);
    expect(screen.queryByTestId("quick-reply")).toBeNull();
    expect(screen.queryByTestId("pinned-question")).toBeNull();
  });

  it("no pin while the question itself is on screen (no second copy of its words)", () => {
    render(<ChatPanel buddyName="Pip" chat={[ask]} typing={false} send={vi.fn()} />);
    expect(screen.queryByTestId("pinned-question")).toBeNull();
    expect(screen.getAllByText(/May I post this to the Board\?/)).toHaveLength(1);
  });

  it("the header shows the buddy, a mood dot, and pins the open question while it is scrolled away", () => {
    // The question bubble is off screen (the friend scrolled up).
    const observed: Element[] = [];
    class OffScreen {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe(el: Element) {
        observed.push(el);
        this.cb([{ isIntersecting: false }]);
      }
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", OffScreen);
    const { rerender } = render(<ChatPanel buddyName="Pip" chat={[ask]} typing={false} send={vi.fn()} />);
    expect(screen.getByTestId("chat-head")).toHaveTextContent("Pip");
    expect(screen.getByTestId("buddy-mood")).toHaveTextContent("Needs you");
    expect(screen.getByTestId("pinned-question")).toHaveTextContent("Needs you · May I post this to the Board?");
    expect(observed[0]).toHaveTextContent("Glow Caves");
    vi.unstubAllGlobals();
    rerender(<ChatPanel buddyName="Pip" chat={[ask, { id: 3, from: "me", text: "yes" }]} typing send={vi.fn()} />);
    expect(screen.getByTestId("buddy-mood")).toHaveTextContent("Thinking");
    expect(buddyMood([], false)).toBe("ready");
    expect(openQuestion([{ id: 1, from: "buddy", text: "Done: I gave it a +1." }])).toBeUndefined();
    expect(openQuestion([{ id: 1, from: "buddy", text: "Love it, not for you, or a worry?" }])?.id).toBe(1);
  });

  it("bubbles carry the owner's colour; the log holds no list items (axe)", () => {
    render(<ChatPanel buddyName="Pip" chat={[{ id: 1, from: "me", text: "hi" }, { id: 2, from: "buddy", text: "hey" }]} typing={false} send={vi.fn()} seatIndex={2} />);
    expect(screen.getByTestId("buddy-chat").getAttribute("style")).toMatch(/--seat/);
    const log = screen.getByRole("log");
    expect(log.tagName).toBe("DIV");
    expect(log.querySelector("li")).toBeNull();
  });

  it("a card my buddy posts while we chat shows as a mini sticky card with Posted to Board", async () => {
    let view = reducePartyView(initialView(), { type: "connected", me: "m1" });
    view = reducePartyView(view, { type: "server", msg: { v, type: "state", seq: 1, full: hostOnly() } });
    view = reducePartyView(view, { type: "chat-sent", text: "a cave game" });
    const cards = [{ id: "c1", authorId: "m1", kind: "pitch", title: "Glow Caves", oneLine: "Light the caves together.", refs: [], votes: {} }];
    view = reducePartyView(view, { type: "server", msg: { v, type: "state", seq: 2, patch: [{ op: "replace", path: "/cards", value: cards }] } });
    const posted = view.chat.at(-1)!;
    expect(posted).toMatchObject({ from: "board", card: { id: "c1", title: "Glow Caves" } });
    // Someone else's card, or a full state, adds nothing.
    const other = [...cards, { ...cards[0]!, id: "c2", authorId: "ana", title: "Theirs" }];
    const after = reducePartyView(view, { type: "server", msg: { v, type: "state", seq: 3, patch: [{ op: "replace", path: "/cards", value: other }] } });
    expect(after.chat).toHaveLength(view.chat.length);

    const onOpenBoard = vi.fn();
    render(<ChatPanel buddyName="Pip" chat={view.chat} typing={false} send={vi.fn()} onOpenBoard={onOpenBoard} />);
    const card = screen.getByTestId("posted-card");
    expect(card).toHaveTextContent("Glow Caves");
    expect(within(card).queryByRole("article")).toBeNull();
    await userEvent.click(screen.getByTestId("posted-to-board"));
    expect(onOpenBoard).toHaveBeenCalledWith("c1");
  });

  it("buddy-say choices reach the chat entry", () => {
    let view = reducePartyView(initialView(), { type: "connected", me: "m1" });
    view = reducePartyView(view, { type: "server", msg: { v, type: "buddy-say", memberId: "m1", buddyName: "Pip", text: "Post it?", choices: ["Yes", "No"] } });
    expect(view.chat[0]!.choices).toEqual(["Yes", "No"]);
  });
});
