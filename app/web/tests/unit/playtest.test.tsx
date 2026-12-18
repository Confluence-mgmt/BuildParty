// T-16: the Playtest button, the feedback form, the Director's next sprint with its notes, version history and the host-only rollback confirm.
import { screen, within } from "@testing-library/react";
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

  it("while playing: the frozen version's link, a countdown, and End for the host", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: playing(board) } });
    const panel = screen.getByRole("region", { name: "Playtest · version 1" });
    expect(within(panel).getByRole("link", { name: "Play version 1" }).getAttribute("href")).toMatch(/\/play\/glow--v1\/$/);
    expect(within(panel).getByText(/1:30 left|1:29 left/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "End playtest" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "playtest-end" });
    expect(phaseLine(board, playing(board))).toMatch(/everyone plays version 1/);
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
    expect(screen.getByRole("region", { name: /Lock in the plan \(revision 2\)/ })).toBeInTheDocument();
    expect(phaseLine(board, s)).toMatch(/next sprint/);
  });
});

describe("version history and rollback", () => {
  const history = (_b: BoardState): Session => ({
    ...built,
    playtest: { stage: "proposed", version: 2, playUrl: "/play/glow--v2/", endsAt: 0, responses: [] },
    versions: [
      { n: 1, tag: "bp-v1", buildId: "b1", playUrl: "/play/glow--v1/", at: 1, avgFun: 3.7, notes: 3, current: false },
      { n: 2, tag: "bp-v2", buildId: "b2", playUrl: "/play/glow--v2/", at: 2, notes: 0, current: true },
    ],
  });

  it("lists versions with play links and average fun; the host rolls back only after confirming", async () => {
    const board = builtBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: history(board) } });
    const panel = screen.getByRole("region", { name: "Versions" });
    expect(within(panel).getByRole("link", { name: "Version 1" }).getAttribute("href")).toMatch(/\/play\/glow--v1\/$/);
    expect(within(panel).getByText(/fun 3\.7 of 5/)).toBeInTheDocument();
    expect(within(panel).getByText("current")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Roll back to version 2" })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "Roll back to version 1" }));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "rollback" }));
    const dialog = within(panel).getByRole("alertdialog", { name: "Confirm roll back to version 1" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "rollback" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Roll back to version 1" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Yes, roll back" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "rollback", version: 1, confirm: true });
  });

  it("friends see the history but cannot roll back", () => {
    const board = builtBoard();
    renderParty({ board, me: friendOf(board), view: { session: history(board) } });
    expect(screen.getByRole("region", { name: "Versions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Roll back/ })).toBeNull();
  });
});
