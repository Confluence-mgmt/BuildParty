// UI-3: the Board canvas (frames, agents on cards), the hidden vote bar and reveal, and the style vote.
import { PROTOCOL_VERSION, type BoardState, type Session } from "@buildparty/protocol";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { frameOf } from "../../party/src/lib/votes";
import { demoBoard, renderParty } from "./fixtures";

const v = PROTOCOL_VERSION;

/** The demo board with a vote session open over the two pitches (picks: 1). */
function voting(over: Partial<NonNullable<BoardState["vote"]>> = {}): BoardState {
  const b = demoBoard();
  b.party.phase = "ideate";
  for (const m of b.members) m.connected = true;
  // What a member's own view looks like: only my vote shows, on the session's cards.
  for (const c of b.cards) if (c.id === "glow" || c.id === "robots") c.votes = {};
  b.vote = { id: "v1", kind: "pitches", options: ["glow", "robots"], perPerson: 1, startedAt: Date.now(), endsAt: Date.now() + 90_000, done: ["ana"], status: "open", ...over };
  return b;
}

describe("UI-3 Board canvas", () => {
  it("puts cards in three starter frames: Game idea, World, Rules", () => {
    renderParty();
    for (const [frame, title] of [["Game idea", "Glow bots"], ["Rules", "No combat please"]] as const) {
      const region = screen.getByRole("region", { name: frame });
      expect(within(region).getByRole("article", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByRole("region", { name: "World" })).toHaveTextContent("Nothing here yet.");
    const base = { refs: [] as string[], votes: {}, authorId: "m1", oneLine: "x" };
    expect(frameOf({ ...base, id: "style-s1", kind: "idea", title: "Style a", imageUrl: "https://e.x/a.png" })).toBe("world");
    expect(frameOf({ ...base, id: "i1", kind: "idea", title: "A glowing cave map" })).toBe("world");
    expect(frameOf({ ...base, id: "i2", kind: "idea", title: "Double jump" })).toBe("rules");
    expect(frameOf({ ...base, id: "v1", kind: "idea", title: "Vibe", links: [{ kind: "vibe", value: "cozy" }] })).toBe("world");
  });

  it("an agent working on a card shows on it as an avatar with one status line", () => {
    const b = demoBoard();
    b.status = [{ agent: "director", text: "Merging 2 pitches…", pct: 30, cardIds: ["glow", "robots"] }];
    const { container } = renderParty({ board: b });
    const card = screen.getByRole("article", { name: "Glow garden" });
    expect(within(card).getByText("Director: Merging 2 pitches…")).toBeInTheDocument();
    expect(container.querySelector('[data-card-id="glow"] .board-agent')).toHaveTextContent("D");
    expect(within(screen.getByRole("article", { name: "Glow bots" })).queryByText(/Merging/)).toBeNull();
  });
});

describe("UI-3 vote session", () => {
  it("shows Pick your N, the timer, N of M done and I'm done; picks are hidden; no scores until the reveal", async () => {
    const { send } = renderParty({ board: voting(), me: "raj" });
    const bar = screen.getByTestId("vote-bar");
    expect(within(bar).getByText("Pick your 1")).toBeInTheDocument();
    expect(within(bar).getByRole("timer")).toHaveTextContent(/01:(29|30)/);
    expect(within(bar).getByText("1 of 3 done")).toBeInTheDocument();
    const card = screen.getByRole("article", { name: "Robot swarm" });
    expect(within(card).queryByRole("img", { name: /^Score/ })).toBeNull();
    expect(within(card).getByText("Hidden until the reveal")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Vote down/ })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Pick Robot swarm" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote", cardId: "robots", value: 1 });
    await userEvent.click(within(bar).getByRole("button", { name: "I'm done" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote-done" });
    expect(screen.queryByTestId("vote-reveal")).toBeNull();
    // Cards outside the vote keep their up and down votes.
    expect(within(screen.getByRole("article", { name: "Glow bots" })).getByRole("button", { name: "Vote up Glow bots" })).toBeInTheDocument();
  });

  it("caps picks, un-picks, and locks after I'm done", async () => {
    const b = voting();
    b.cards.find((c) => c.id === "glow")!.votes = { raj: 1 };
    const { send, unmount } = renderParty({ board: b, me: "raj" });
    const glow = screen.getByRole("article", { name: "Glow garden" });
    const pick = within(glow).getByRole("button", { name: "Picked Glow garden" });
    expect(pick).toHaveAttribute("aria-pressed", "true");
    expect(pick).toHaveTextContent("Picked ✓");
    expect(within(screen.getByRole("article", { name: "Robot swarm" })).getByRole("button", { name: "Pick Robot swarm" })).toBeDisabled();
    await userEvent.click(pick);
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote", cardId: "glow", value: 0 });
    unmount();
    b.vote!.locked = ["raj"];
    b.vote!.done = ["ana", "raj"];
    renderParty({ board: b, me: "raj" });
    expect(within(screen.getByRole("article", { name: "Glow garden" })).getByRole("button", { name: "Picked Glow garden" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "I'm done" })).toBeDisabled();
    expect(screen.getByText(/Your picks are in/)).toBeInTheDocument();
  });

  it("swipe right picks and swipe left un-picks a card (phone)", async () => {
    const b = voting();
    const { send, container } = renderParty({ board: b, me: "raj", layout: "phone" });
    await userEvent.click(screen.getByTestId("tab-stage"));
    const el = container.querySelector('[data-card-id="robots"]')!;
    fireEvent.pointerDown(el, { clientX: 20, clientY: 100 });
    fireEvent.pointerUp(el, { clientX: 140, clientY: 104 });
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote", cardId: "robots", value: 1 });
    send.mockClear();
    fireEvent.pointerDown(el, { clientX: 20, clientY: 100 });
    fireEvent.pointerUp(el, { clientX: 40, clientY: 100 });
    fireEvent.pointerDown(el, { clientX: 20, clientY: 100 });
    fireEvent.pointerUp(el, { clientX: 140, clientY: 200 });
    expect(send).not.toHaveBeenCalled();
  });

  it("swipe left un-picks my pick", async () => {
    const b = voting();
    b.cards.find((c) => c.id === "glow")!.votes = { raj: 1 };
    const { send, container } = renderParty({ board: b, me: "raj", layout: "phone" });
    await userEvent.click(screen.getByTestId("tab-stage"));
    const el = container.querySelector('[data-card-id="glow"]')!;
    fireEvent.pointerDown(el, { clientX: 200, clientY: 100 });
    fireEvent.pointerUp(el, { clientX: 60, clientY: 100 });
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote", cardId: "glow", value: 0 });
  });

  it("the host can reveal now", async () => {
    const b = voting();
    const { send } = renderParty({ board: b, me: b.party.hostId });
    await userEvent.click(screen.getByRole("button", { name: "Reveal now" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote-reveal" });
  });

  it("after the reveal: dots in each voter's colour, the score, a crown on the winner, and how it ended", () => {
    const b = voting({ status: "revealed", endedBy: "all-done", result: { kind: "winner", cardIds: ["robots"] }, done: ["m1", "ana", "raj"] });
    b.cards.find((c) => c.id === "robots")!.votes = { m1: 1, ana: 1 };
    b.cards.find((c) => c.id === "glow")!.votes = { raj: 1 };
    renderParty({ board: b, me: "raj" });
    const robots = screen.getByRole("article", { name: "Robot swarm" });
    expect(within(robots).getByRole("list", { name: "2 picks" }).querySelectorAll(".vote-dot")).toHaveLength(2);
    expect(within(robots).getByRole("img", { name: "Score 2" })).toBeInTheDocument();
    expect(screen.getByTestId("vote-result")).toHaveTextContent("Everyone's done. Robot swarm wins!");
    expect(robots.closest('[data-card-id="robots"]')!.querySelector('[aria-label="Winner"]')).not.toBeNull();
    expect(screen.getByRole("article", { name: "Glow garden" }).closest('[data-card-id="glow"]')!.querySelector('[aria-label="Winner"]')).toBeNull();
  });

  it("names a runoff, a timer end, a host reveal and no votes", () => {
    const cases: [Partial<NonNullable<BoardState["vote"]>>, string][] = [
      [{ endedBy: "timer", result: { kind: "runoff", cardIds: ["glow", "robots"] } }, "Time's up. A tie between Glow garden and Robot swarm: runoff!"],
      [{ endedBy: "host", result: { kind: "no-votes", cardIds: ["glow", "robots"] } }, "Revealed by the host. Nobody picked"],
      [{ endedBy: "host" }, "Counting the picks"],
    ];
    for (const [over, text] of cases) {
      const { unmount } = renderParty({ board: voting({ status: "revealed", ...over }), me: "raj" });
      expect(screen.getByTestId("vote-result")).toHaveTextContent(text);
      unmount();
    }
  });
});

const styleSession = (over: Partial<NonNullable<Session["question"]>> = {}): Session => ({
  stage: "questions",
  question: {
    step: "artStyle",
    text: "Pick a look from the three style frames, or describe it in a few words.",
    options: [
      { id: "s1", label: "Glowing pixel caves" },
      { id: "s2", label: "Soft ink sketches" },
      { id: "s3", label: "Flat paper cut-outs" },
    ],
    recommended: "s1",
    deadline: Date.now() + 60_000,
    votes: {},
    hidden: true,
    voted: ["ana"],
    ...over,
  },
  styleOptions: [
    { id: "s1", label: "Glowing pixel caves" },
    { id: "s2", label: "Soft ink sketches" },
    { id: "s3", label: "Flat paper cut-outs" },
  ],
});

function realizeBoard(): BoardState {
  const b = demoBoard();
  for (const m of b.members) m.connected = true;
  for (const n of [1, 2, 3]) b.cards.push({ id: `style-s${n}`, authorId: "director", kind: "idea", title: `Style ${n}`, oneLine: "frame", refs: [], votes: {}, imageUrl: `https://example.com/s${n}.png` });
  return b;
}

describe("UI-3 style vote", () => {
  it("three large style frames with the same vote bar; tap to pick; I'm done takes the recommended look", async () => {
    const { send } = renderParty({ board: realizeBoard(), me: "raj", view: { session: styleSession() } });
    const vote = screen.getByTestId("style-vote");
    const cards = within(vote).getAllByTestId("style-card");
    expect(cards).toHaveLength(3);
    expect(cards[1]!.querySelector("img")).toHaveAttribute("src", "https://example.com/s2.png");
    expect(within(vote).getByText("Pick your 1")).toBeInTheDocument();
    expect(within(vote).getByText("1 of 3 done")).toBeInTheDocument();
    await userEvent.click(within(vote).getByRole("button", { name: /^Pick style b:\s*Soft ink sketches/ }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "realize-vote", answer: "s2" });
    await userEvent.click(within(vote).getByRole("button", { name: "I'm done" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "realize-vote", answer: "ok" });
    // The old per-option counts and lock buttons are gone: votes are hidden.
    expect(within(vote).queryByRole("button", { name: /^Lock/ })).toBeNull();
  });

  it("describe your own is a quiet link; the host reveals", async () => {
    const b = realizeBoard();
    const { send } = renderParty({ board: b, me: b.party.hostId, view: { session: styleSession({ votes: { [b.party.hostId]: "s3" }, voted: [b.party.hostId] }) } });
    const vote = screen.getByTestId("style-vote");
    expect(within(vote).getByRole("button", { name: /Pick style c/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(vote).getByRole("button", { name: "I'm done" })).toBeDisabled();
    await userEvent.click(within(vote).getByRole("button", { name: "Describe your own" }));
    await userEvent.type(within(vote).getByLabelText("Describe your own look"), "watercolour at dusk");
    await userEvent.click(within(vote).getByRole("button", { name: "Vote" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "realize-vote", answer: "watercolour at dusk" });
    await userEvent.click(within(vote).getByRole("button", { name: "Reveal now" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "vote-reveal" });
  });

  it("after it settles, the Board shows the looks with their votes and crowns the winner", () => {
    const b = realizeBoard();
    const session: Session = { stage: "questions", styleOptions: styleSession().styleOptions, answers: [{ step: "artStyle", label: "Soft ink sketches", how: "votes", value: "s2", counts: { s2: 2, s1: 1 } }] };
    renderParty({ board: b, me: "raj", view: { session } });
    const reveal = screen.getByTestId("style-reveal");
    expect(within(reveal).getByRole("status")).toHaveTextContent(/^Soft ink sketches wins!$/);
    expect(within(reveal).getByRole("list", { name: "2 votes" })).toBeInTheDocument();
    expect(within(reveal).getByRole("list", { name: "1 vote" })).toBeInTheDocument();
    expect(within(reveal).getAllByRole("img", { name: "Winner" })).toHaveLength(1);
  });

  it("UI-10: the reveal names who didn't vote instead of a warning-like aside", () => {
    const b = realizeBoard();
    const answer = { step: "artStyle", label: "Glowing pixel caves", how: "timeout" as const, value: "s1", counts: { s1: 2, s2: 1 } };
    const reveal = (a: NonNullable<Session["answers"]>[number]) => {
      const { unmount } = renderParty({ board: b, me: "raj", view: { session: { stage: "questions", styleOptions: styleSession().styleOptions, answers: [a] } } });
      const text = within(screen.getByTestId("style-reveal")).getByRole("status").textContent;
      unmount();
      return text;
    };
    expect(reveal({ ...answer, defaulted: ["m1"] })).toBe("Glowing pixel caves wins! (Mike didn't vote, so they took the recommended look.)");
    expect(reveal({ ...answer, defaulted: ["m1", "ana"] })).toBe("Glowing pixel caves wins! (Mike and Ana didn't vote, so they took the recommended look.)");
    // An older server sends no names: no aside at all (never "Votes are in (anyone who didn't vote…)").
    expect(reveal(answer)).toBe("Glowing pixel caves wins!");
    expect(reveal({ ...answer, how: "lock" })).toBe("Glowing pixel caves wins! (The host locked it in.)");
  });
});
