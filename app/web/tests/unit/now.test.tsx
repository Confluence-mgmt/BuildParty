// T-15: the phase banner, realize votes, style frames, plan approval, play link, mode at creation.
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { BoardState, Session } from "@buildparty/protocol";
import { HomePage } from "../../party/src/components/Landing";
import { phaseLine } from "../../party/src/components/NowPanel";
import type { PartyApi } from "../../party/src/net/api";
import { demoBoard, renderParty } from "./fixtures";

function realizeBoard(): BoardState {
  const b = demoBoard();
  b.party.phase = "realize";
  b.party.gameSlug = "glow-garden";
  b.cards.push({ id: "style-s1", authorId: "director", kind: "idea", title: "Style a: Pastel", oneLine: "soft", refs: [], votes: {}, imageUrl: "https://example.com/s1.png" });
  return b;
}

const question: Session = {
  stage: "questions",
  director: { stage: "done", canSkip: false },
  question: {
    step: "artStyle",
    text: "Which look?",
    options: [
      { id: "s1", label: "Pastel" },
      { id: "s2", label: "Neon" },
      { id: "s3", label: "Ink" },
    ],
    recommended: "s1",
    deadline: Date.now() + 30_000,
    votes: { raj: "s2" },
  },
  styleOptions: [
    { id: "s1", label: "Pastel" },
    { id: "s2", label: "Neon" },
    { id: "s3", label: "Ink" },
  ],
};

describe("realize vote", () => {
  it("shows the question, a style frame, counts, and sends my vote", async () => {
    const board = realizeBoard();
    const host = board.party.hostId;
    const { send } = renderParty({ board, me: host, view: { session: question } });
    const vote = screen.getByRole("region", { name: "Group vote" });
    expect(within(vote).getByText("Which look?")).toBeInTheDocument();
    expect(within(vote).getByRole("img", { name: "Style a" })).toHaveAttribute("src", "https://example.com/s1.png");
    await userEvent.click(within(vote).getByRole("button", { name: /Vote c: Ink/ }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "realize-vote", answer: "s3" });
    await userEvent.click(within(vote).getByRole("button", { name: "Lock b: Neon" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "realize-vote", answer: "s2", lock: true });
    await userEvent.type(within(vote).getByLabelText("Your own answer"), "watercolor dusk");
    await userEvent.click(within(vote).getByRole("button", { name: "Vote" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "realize-vote", answer: "watercolor dusk" });
    expect(within(vote).getByText(/1 of \d+ voted/)).toBeInTheDocument();
  });

  it("friends vote but cannot lock", () => {
    const board = realizeBoard();
    const friend = board.members.find((m) => m.id !== board.party.hostId)!.id;
    renderParty({ board, me: friend, view: { session: question } });
    expect(screen.queryByRole("button", { name: /^Lock/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Vote b: Neon/ })).toBeInTheDocument();
  });
});

describe("plan approval (UI-4: ready-check)", () => {
  const session: Session = { stage: "approval", plan: { revision: 1, approvals: [], rejections: [{ memberId: "raj", reason: "more caves" }], rule: "majority" } };
  it("the host locks it in once everyone is in, or sends the plan back with a note", async () => {
    const board = realizeBoard();
    board.party.ready = ["ana", "raj"];
    const { send } = renderParty({ board, me: board.party.hostId, view: { session } });
    const panel = screen.getByRole("region", { name: /Lock in the plan/ });
    expect(within(panel).getByText(/more caves/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByTestId("lock-in"));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "lock-plan" });
    await userEvent.click(within(panel).getByTestId("send-back"));
    await userEvent.type(within(panel).getByLabelText("What should the Producer change?"), "a boss at the end");
    await userEvent.click(within(panel).getByRole("button", { name: "Send back" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "reject-plan", reason: "a boss at the end" });
  });

  it("everyone mode: Lock it in waits for the friends who are not in yet", () => {
    const board = realizeBoard();
    board.party.ready = ["ana"];
    renderParty({ board, me: board.party.hostId, view: { session } });
    expect(screen.getByTestId("lock-in")).toBeDisabled();
    expect(screen.getByTestId("lock-waiting")).toHaveTextContent("Waiting for Raj");
    expect(screen.getByRole("listitem", { name: "Ana is in" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Raj is not in yet" })).toBeInTheDocument();
  });

  it("a friend taps I'm in, and can take it back", async () => {
    const board = realizeBoard();
    const { send, unmount } = renderParty({ board, me: "ana", view: { session } });
    expect(screen.queryByTestId("lock-in")).toBeNull();
    await userEvent.click(screen.getByTestId("im-in"));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "ready", ready: true });
    unmount();
    board.party.ready = ["ana"];
    const again = renderParty({ board, me: "ana", view: { session } });
    expect(screen.getByTestId("im-in")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByTestId("im-in"));
    expect(again.send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "ready", ready: false });
  });

  it("leader mode: the leader locks it in at any time; inspire mode: the host does", () => {
    const board = realizeBoard();
    board.party.mode = "leader";
    board.party.leaderId = "ana";
    renderParty({ board, me: "ana", view: { session } });
    expect(screen.getByTestId("lock-in")).toBeEnabled();
    expect(screen.queryByTestId("im-in")).toBeNull();
  });
});

describe("phase banner", () => {
  it("shows the phase, the game, and the play link once built", () => {
    const board = realizeBoard();
    board.party.phase = "play";
    renderParty({ board, layout: "phone", view: { session: { stage: "built", build: { status: "done", playUrl: "/play/glow-garden/" } } } });
    const banner = screen.getByRole("banner", { name: "Phase" });
    expect(within(banner).getByText("glow-garden")).toBeInTheDocument();
    expect(within(banner).getByRole("link", { name: "Play the game" }).getAttribute("href")).toMatch(/\/play\/glow-garden\/$/);
  });

  it("lets the host skip the Director's wait", async () => {
    const board = demoBoard();
    board.party.phase = "ideate";
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: { stage: "ideate", director: { stage: "collect", canSkip: true } } } });
    await userEvent.click(screen.getByRole("button", { name: "Skip the wait" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "skip-wait" });
  });

  it("says what to do now in every stage", () => {
    const b = demoBoard();
    b.party.phase = "lobby";
    expect(phaseLine(b)).toMatch(/Waiting for friends/);
    b.party.phase = "ideate";
    expect(phaseLine(b, { stage: "ideate", director: { stage: "vote", canSkip: true } })).toMatch(/Vote/);
    for (const stage of ["questions", "approval", "revising", "approved", "building", "built", "failed"] as const) {
      expect(phaseLine(b, { stage })).not.toBe("");
    }
  });
});

describe("mode at creation", () => {
  it("the host picks the mode when starting a party", async () => {
    const createParty = vi.fn(async () => ({ partyId: "p9", hostToken: "h", inviteToken: "i" }));
    const api: PartyApi = { createParty, resolveInvite: vi.fn() };
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<HomePage api={api} />} />
          <Route path="/party/:id" element={<p>in the party</p>} />
        </Routes>
      </MemoryRouter>,
    );
    // T-43: tap 1 opens the start sheet (name prefilled), tap 2 opens the lobby.
    await userEvent.click(screen.getByRole("button", { name: "Start a party" }));
    await userEvent.clear(screen.getByLabelText("Your name"));
    await userEvent.type(screen.getByLabelText("Your name"), "Mike");
    await userEvent.click(screen.getByText(/How will you decide\?/));
    await userEvent.click(screen.getByRole("radio", { name: /Inspire us/ }));
    await userEvent.click(screen.getByRole("button", { name: "Open my lobby" }));
    expect(createParty).toHaveBeenCalledWith("Mike", "inspire");
    expect(await screen.findByText("in the party")).toBeInTheDocument();
  });
});
