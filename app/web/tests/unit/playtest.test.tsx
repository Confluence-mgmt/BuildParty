// T-16: the Playtest button, the feedback form, the Director's next sprint with its notes, version history and the host-only rollback confirm.
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION as v, type BoardState, type Session } from "@buildparty/protocol";
import { phaseLine } from "../../party/src/components/NowPanel";
import { demoBoard, renderParty } from "./fixtures";

function builtBoard(): BoardState {
  const b = demoBoard();
  b.party.phase = "play";
  b.party.gameSlug = "glow";
  return b;
}
const friendOf = (b: BoardState) => b.members.find((m) => m.id !== b.party.hostId)!.id;
const built: Session = { stage: "built", build: { status: "done", playUrl: "/play/glow/" } };
const playing = (b: BoardState): Session => ({
  ...built,
  playtest: { stage: "playing", version: 1, playUrl: "/play/glow--v1/", endsAt: Date.now() + 90_000, responses: b.members.map((m) => ({ memberId: m.id, done: false })) },
  versions: [{ n: 1, tag: "bp-v1", buildId: "glow-v1-abc", playUrl: "/play/glow--v1/", at: 1, notes: 0, current: true }],
});

describe("playtest", () => {
  it("the host starts a playtest on a built game with a chosen play time", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: built } });
    const panel = screen.getByRole("region", { name: "Playtest" });
    await userEvent.selectOptions(within(panel).getByLabelText("Play for"), "3");
    await userEvent.click(within(panel).getByRole("button", { name: "Playtest" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest-start", minutes: 3 });
  });

  it("friends cannot start one", () => {
    const board = builtBoard();
    renderParty({ board, me: friendOf(board), view: { session: built } });
    expect(screen.queryByRole("button", { name: "Playtest" })).toBeNull();
    expect(screen.getByText(/host starts a playtest/)).toBeInTheDocument();
  });

  it("while playing: a big Play for the frozen version on the Stage, a new-tab link, a countdown, and End for the host", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: playing(board) } });
    const panel = screen.getByRole("region", { name: "Playtest · version 1" });
    expect(within(panel).getByRole("link", { name: "Open in a new tab" }).getAttribute("href")).toMatch(/\/play\/glow--v1\/$/);
    expect(within(panel).getByText(/1:30 left|1:29 left/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "End playtest" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest-end" });
    expect(phaseLine(board, playing(board))).toMatch(/everyone plays version 1/);
    // UI-5: Play puts the frozen version on the Stage, sandboxed (T-26d), with the HUD and the timer.
    await userEvent.click(within(panel).getByRole("button", { name: "Play version 1" }));
    const frame = screen.getByTitle("Version 1");
    expect(frame.getAttribute("src")).toMatch(/\/play\/glow--v1\/$/);
    expect(screen.getByTestId("hud-timer")).toHaveTextContent(/v1 · 1:(30|29) left/);
  });

  it("feedback: fun 1 to 5 and one thing to change, sent as one playtest message", async () => {
    const board = builtBoard();
    const me = friendOf(board);
    const s = playing(board);
    s.playtest!.stage = "feedback";
    const { send } = renderParty({ board, me, view: { session: s } });
    const form = screen.getByRole("form", { name: "Your feedback" });
    const send1 = within(form).getByRole("button", { name: "Send feedback" });
    expect(send1).toBeDisabled();
    await userEvent.click(within(form).getByRole("button", { name: "Fun 4 of 5" }));
    expect(within(form).getByRole("button", { name: "Fun 4 of 5" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(within(form).getByLabelText("One thing to change?"), "floatier jump");
    await userEvent.click(send1);
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest", fun: 4, note: "floatier jump" });
  });

  it("after I answered: thanks instead of the form", () => {
    const board = builtBoard();
    const me = friendOf(board);
    const s = playing(board);
    s.playtest!.stage = "feedback";
    s.playtest!.responses = s.playtest!.responses.map((r) => (r.memberId === me ? { ...r, fun: 4, done: true } : r));
    renderParty({ board, me, view: { session: s } });
    expect(screen.queryByRole("form", { name: "Your feedback" })).toBeNull();
    expect(screen.getByText(/your feedback is in/)).toBeInTheDocument();
  });

  it("the next sprint lists each task with the notes that caused it, above the approval", () => {
    const board = builtBoard();
    board.lanes = [{ id: "L1", name: "Player and controls", ownerId: "director" }];
    board.tasks = [{ id: "r2-F-01", laneId: "L1", title: "Floatier jump", acceptance: ["clears the ledge"], status: "todo", agent: "worker" }];
    const host = board.party.hostId;
    const s: Session = {
      stage: "approval",
      build: built.build,
      plan: { revision: 2, approvals: [], rejections: [], rule: "majority" },
      playtest: { stage: "proposed", version: 1, playUrl: "/play/glow--v1/", endsAt: 0, responses: [] },
      sprint: {
        version: 1,
        clusters: [{ theme: "jump", noteIds: ["v1-a"] }],
        tasks: [{ taskId: "r2-F-01", title: "Floatier jump", laneId: "L1", noteIds: ["v1-a"] }],
        notes: [{ id: "v1-a", memberId: host, fun: 4, text: "the jump feels too short" }],
      },
    };
    renderParty({ board, me: host, view: { session: s } });
    const because = screen.getByRole("list", { name: "Because" });
    expect(within(because).getByText(/fun 4.*the jump feels too short/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Approve the plan \(revision 2\)/ })).toBeInTheDocument();
    expect(phaseLine(board, s)).toMatch(/next sprint/);
  });
});

describe("save points and rewind (UI-5)", () => {
  const history = (b: BoardState): Session => ({
    ...built,
    playtest: { stage: "proposed", version: 2, playUrl: "/play/glow--v2/", endsAt: 0, responses: [] },
    versions: [
      { n: 1, tag: "bp-v1", buildId: "b1", playUrl: "/play/glow--v1/", at: Date.now() - 20 * 60_000, avgFun: 3.7, notes: 3, current: false, by: b.party.hostId, what: "Glowing caves" },
      { n: 2, tag: "bp-v2", buildId: "b2", playUrl: "/play/glow--v2/", at: Date.now() - 8 * 60_000, notes: 0, current: true, by: friendOf(b), what: "Jumps higher" },
    ],
  });
  const nameOf = (b: BoardState, id: string) => b.members.find((m) => m.id === id)!.name;

  it("each save point says what changed, who and when; the current one is Now", () => {
    const board = builtBoard();
    renderParty({ board, me: board.party.hostId, view: { session: history(board) } });
    const panel = screen.getByRole("region", { name: "Save points" });
    const rows = within(panel).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(`v2 · Jumps higher · ${nameOf(board, friendOf(board))} · 8 min ago`);
    expect(rows[0]).toHaveTextContent("Now");
    expect(rows[1]).toHaveTextContent(`v1 · Glowing caves · fun 3.7 of 5 · ${nameOf(board, board.party.hostId)} · 20 min ago`);
    expect(rows[1]!.getAttribute("style")).toContain("--seat: var(--p1)");
    expect(within(panel).getByText("Rewinding is free and keeps everyone's notes.")).toBeInTheDocument();
    // T-16: each save point keeps its own play link.
    expect(within(panel).getByRole("link", { name: "Play v1" }).getAttribute("href")).toMatch(/\/play\/glow--v1\/$/);
    expect(within(panel).getByRole("link", { name: "Play v2" }).getAttribute("href")).toMatch(/\/play\/glow--v2\/$/);
  });

  it("the host rewinds only after a confirmation that names what changes", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: history(board) } });
    const panel = screen.getByRole("region", { name: "Save points" });
    expect(within(panel).queryByTestId("rewind-2")).toBeNull();
    await userEvent.click(within(panel).getByTestId("rewind-1"));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "rollback" }));
    const dialog = screen.getByRole("dialog", { name: "Rewind to v1?" });
    expect(dialog).toHaveTextContent("back to how it was at v1 (Glowing caves");
    expect(within(within(dialog).getByRole("list", { name: "Undone" })).getByRole("listitem")).toHaveTextContent("v2 · Jumps higher");
    expect(dialog).toHaveTextContent("Rewinding is free and keeps everyone's notes.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "rollback" }));
    await userEvent.click(within(panel).getByTestId("rewind-1"));
    await userEvent.click(screen.getByRole("button", { name: "Yes, rewind" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "rollback", version: 1, confirm: true });
  });

  it("a waiting next sprint is named in the confirmation (the server drops it)", async () => {
    const board = builtBoard();
    const s = { ...history(board), stage: "approval" as const, sprint: { version: 2, clusters: [], tasks: [], notes: [] } };
    renderParty({ board, me: board.party.hostId, view: { session: s } });
    await userEvent.click(screen.getByTestId("rewind-1"));
    expect(screen.getByRole("dialog", { name: "Rewind to v1?" })).toHaveTextContent("The next sprint waiting for approval is dropped");
  });

  it("friends see the save points but cannot rewind; nobody can while a build runs", () => {
    const board = builtBoard();
    renderParty({ board, me: friendOf(board), view: { session: history(board) } });
    expect(screen.getByRole("region", { name: "Save points" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rewind/ })).toBeNull();
    cleanup();
    renderParty({ board, me: board.party.hostId, view: { session: { ...history(board), stage: "building" } } });
    expect(screen.queryByRole("button", { name: /Rewind/ })).toBeNull();
  });

  it("older saves without who and what still read well", () => {
    const board = builtBoard();
    const s = history(board);
    s.versions = s.versions!.map(({ by: _b, what: _w, ...rest }) => rest);
    renderParty({ board, me: board.party.hostId, view: { session: s } });
    const rows = within(screen.getByRole("region", { name: "Save points" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("v2 · Played again · The group");
    expect(rows[1]).toHaveTextContent("v1 · First version · fun 3.7 of 5 · The group");
  });
});

describe("the fun card (UI-5)", () => {
  const feedback = (b: BoardState): Session => {
    const s = playing(b);
    s.playtest!.stage = "feedback";
    return s;
  };

  it("How fun? 1 to 5 plus tag chips, sent with the score as one playtest message", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: friendOf(board), view: { session: feedback(board) } });
    const card = screen.getByRole("form", { name: "Your feedback" });
    expect(within(card).getByRole("heading", { name: "How fun was v1? 1 to 5" })).toBeInTheDocument();
    const go = within(card).getByRole("button", { name: "Send feedback" });
    expect(go).toBeDisabled();
    await userEvent.click(within(card).getByRole("button", { name: "too hard" }));
    expect(go).toBeEnabled();
    await userEvent.click(within(card).getByRole("button", { name: "Fun 2 of 5" }));
    await userEvent.click(within(card).getByRole("button", { name: "confusing" }));
    await userEvent.click(within(card).getByRole("button", { name: "more!" }));
    await userEvent.click(within(card).getByRole("button", { name: "more!" }));
    expect(within(card).getByRole("button", { name: "confusing" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(go);
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest", fun: 2, tags: ["too-hard", "confusing"] });
  });

  it("Say more keeps the score and tags and hands over to the buddy (phone: the Buddy tab)", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: friendOf(board), layout: "phone", view: { session: feedback(board) } });
    await userEvent.click(screen.getByTestId("tab-stage"));
    const card = screen.getByRole("form", { name: "Your feedback" });
    await userEvent.click(within(card).getByRole("button", { name: "Fun 4 of 5" }));
    await userEvent.click(within(card).getByRole("button", { name: "too easy" }));
    await userEvent.click(within(card).getByRole("button", { name: "Say more" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest", fun: 4, tags: ["too-easy"], more: true });
    expect(screen.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
  });

  it("play time ending takes everyone off the game and onto the fun card", async () => {
    const board = builtBoard();
    const r = renderParty({ board, me: friendOf(board), view: { session: playing(board) } });
    await userEvent.click(screen.getByRole("button", { name: "Play version 1" }));
    expect(screen.getByTestId("play-view")).toBeInTheDocument();
    act(() => r.update({ view: { session: feedback(board) } }));
    expect(screen.queryByTestId("play-view")).toBeNull();
    expect(screen.getByRole("form", { name: "Your feedback" })).toBeInTheDocument();
  });

  it("a built game shows a big Play that starts the world and plays it on the Stage", async () => {
    const board = builtBoard();
    const r = renderParty({ board, me: friendOf(board), view: { session: built } });
    await userEvent.click(within(screen.getByTestId("play-stage")).getByRole("button", { name: "Play" }));
    expect(r.send).toHaveBeenLastCalledWith({ v, type: "join-world" });
    expect(screen.queryByTestId("play-view")).toBeNull();
    act(() => r.update({ view: { session: built, game: { status: "running", url: "/play/p1", version: "main", gameSlug: "glow", token: "tok", players: 1, restarts: 0 } } }));
    expect(within(screen.getByTestId("play-view")).getByTitle("Game world").getAttribute("src")).toMatch(/^\/worlds\/glow\/index\.html/);
  });
});
