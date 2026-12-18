// UI-5: world toast (requester's colour, 4 s, Undo through the rewind confirm), the in-game HUD, and the call-out bottom sheet.
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION as v, type BoardState, type PartyGame, type Session, type WorldReload } from "@buildparty/protocol";
import { WorldToast } from "../../party/src/components/WorldToast";
import { buildingNow } from "../../party/src/components/play/PlayView";
import { ago, rewindChanges } from "../../party/src/components/play/savePoints";
import { demoBoard, renderParty } from "./fixtures";

const running: PartyGame = { status: "running", url: "/play/p1", version: "main", gameSlug: "glow", token: "tok", players: 2, restarts: 0 };
const versions = (b: BoardState): Session["versions"] => [
  { n: 1, tag: "bp-v1", buildId: "b1", playUrl: "/play/glow--v1/", at: 1, notes: 2, current: false, by: b.party.hostId, what: "Glowing caves" },
  { n: 2, tag: "bp-v2", buildId: "b2", playUrl: "/play/glow--v2/", at: 2, notes: 0, current: true, by: b.party.hostId, what: "Coins" },
];
const built = (b: BoardState): Session => ({ stage: "built", build: { status: "done", playUrl: "/play/glow/" }, versions: versions(b) });
const friend = (b: BoardState) => b.members.find((m) => m.id !== b.party.hostId)!;
const done = (who: string, id = 1): WorldReload & { id: number } => ({ event: "world.reloaded", path: "live", what: "scripts/player.gd", who, task: "jumps higher", version: "v2+1", ms: 3100, id });

describe("world toast (UI-5)", () => {
  it("says whose buddy changed what, in the requester's colour, and hides after 4 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const board = demoBoard();
      const ana = friend(board);
      const seat = board.members.indexOf(ana);
      render(<WorldToast reload={done(ana.name)} board={board} />);
      const toast = screen.getByRole("status");
      expect(toast).toHaveTextContent(`${ana.name}'s buddy: jumps higher · v2+1 · live in 3.1 s.`);
      expect(toast.getAttribute("style")).toContain(`--seat: var(--p${seat + 1})`);
      expect(screen.getByTestId("world-toast")).toHaveAttribute("data-event", "world.reloaded");
      await act(async () => {
        vi.advanceTimersByTime(3900);
      });
      expect(screen.getByRole("status")).toBeInTheDocument();
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the host's Undo opens the rewind confirmation for the latest save point and rolls back", async () => {
    const board = demoBoard();
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: built(board), reload: done(friend(board).name) } });
    await userEvent.click(within(screen.getByTestId("world-toast")).getByRole("button", { name: "Undo" }));
    expect(screen.queryByTestId("world-toast")).toBeNull();
    const dialog = screen.getByRole("dialog", { name: "Undo: back to save point v2?" });
    expect(dialog).toHaveTextContent("Changes made since the last save point go too.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Yes, rewind" }));
    expect(send).toHaveBeenLastCalledWith({ v, type: "rollback", version: 2, confirm: true });
  });

  it("no Undo for friends, without a save point, or while building", () => {
    const board = demoBoard();
    const r = renderParty({ board, me: friend(board).id, view: { session: built(board), reload: done("Ana") } });
    expect(within(screen.getByTestId("world-toast")).queryByRole("button", { name: "Undo" })).toBeNull();
    r.unmount();
    const h = renderParty({ board, me: board.party.hostId, view: { session: { stage: "built" }, reload: done("Ana") } });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    h.unmount();
    const b = renderParty({ board, me: board.party.hostId, view: { session: { ...built(board), stage: "building" }, reload: done("Ana") } });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    b.unmount();
    // Nor while a call-out fix runs (the server waits for it: one writer per game folder) ...
    const fixing = { id: "co1", memberId: friend(board).id, text: "too fast", status: "open" as const, routedTo: "director" as const, taskId: "t-co1", at: 1 };
    const task = (status: "doing" | "todo") => ({ id: "t-co1", laneId: board.lanes[0]!.id, title: "Slower critter", acceptance: ["ok"], status, agent: "worker" });
    const running = renderParty({ board: { ...board, tasks: [...board.tasks, task("doing")] }, me: board.party.hostId, view: { session: { ...built(board), callouts: [fixing] }, reload: done("Ana") } });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    running.unmount();
    // ... but an open call-out still waiting on the Board does not block it (the server takes the rollback).
    renderParty({ board: { ...board, tasks: [...board.tasks, task("todo")] }, me: board.party.hostId, view: { session: { ...built(board), callouts: [fixing] }, reload: done("Ana") } });
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});

describe("in-game HUD (UI-5)", () => {
  it("friends' avatars in their colours and who is building now", async () => {
    const board = demoBoard();
    const owner = friend(board);
    board.lanes = [{ id: "L1", name: "World", ownerId: owner.id }, { id: "L2", name: "Rules", ownerId: "director" }];
    board.tasks = [
      { id: "t1", laneId: "L1", title: "Caves", acceptance: ["ok"], status: "doing", agent: "worker" },
      { id: "t2", laneId: "L2", title: "Score", acceptance: ["ok"], status: "todo", agent: "worker" },
    ];
    expect(buildingNow(board)).toEqual([{ name: `${owner.name}'s buddy`, seat: board.members.indexOf(owner), lane: "World" }]);
    renderParty({ board, me: board.party.hostId, view: { game: running } });
    await userEvent.click(screen.getByRole("button", { name: "Play here" }));
    const hud = screen.getByTestId("world-hud");
    const friends = within(hud).getAllByRole("listitem");
    expect(friends).toHaveLength(board.members.length);
    expect(friends[0]!.getAttribute("style")).toContain("--seat: var(--p1)");
    expect(within(hud).getByTestId("hud-building")).toHaveTextContent(`${owner.name}'s buddy · World building now`);
    // Desktop: the phase bar collapses to the Back to party pill (the rail is gone too).
    expect(screen.getByTestId("party-shell").className).toContain("playing");
    expect(screen.queryByRole("complementary", { name: "Party" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to party" })).toBeInTheDocument();
  });

  it("phone: full-bleed world with the HUD, Back to party and the buddy in a sheet", async () => {
    const board = demoBoard();
    renderParty({ board, me: board.party.hostId, layout: "phone", view: { game: running } });
    await userEvent.click(screen.getByTestId("tab-party"));
    await userEvent.click(screen.getByRole("button", { name: "Play here" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByTestId("world-hud")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("open-buddy"));
    expect(screen.getByRole("dialog", { name: /Chat with/ })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Back to party" }));
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });
});

describe("play state (UI-5)", () => {
  it("a stopped world takes everyone back to the party; a restart does not pull them in", async () => {
    const board = demoBoard();
    const r = renderParty({ board, me: board.party.hostId, view: { game: running } });
    await userEvent.click(screen.getByRole("button", { name: "Play here" }));
    expect(screen.getByTestId("play-view")).toBeInTheDocument();
    act(() => r.update({ view: { game: { ...running, status: "stopped" } } }));
    expect(screen.queryByTestId("play-view")).toBeNull();
    act(() => r.update({ view: { game: running } }));
    expect(screen.queryByTestId("play-view")).toBeNull();
  });

  it("Play on a crashed world waits for the restart, then plays", async () => {
    const board = demoBoard();
    board.party.phase = "play";
    const r = renderParty({ board, me: board.party.hostId, view: { session: { stage: "built" }, game: { ...running, status: "crashed" } } });
    await userEvent.click(within(screen.getByTestId("play-stage")).getByRole("button", { name: "Play" }));
    expect(r.send).toHaveBeenLastCalledWith({ v, type: "join-world" });
    act(() => r.update({ view: { session: { stage: "built" }, game: { ...running, status: "starting" } } }));
    act(() => r.update({ view: { session: { stage: "built" }, game: running } }));
    expect(screen.getByTestId("play-view")).toBeInTheDocument();
  });
});

describe("save point helpers (UI-5)", () => {
  it("ago and what a rewind changes", () => {
    expect(ago(1_000, 1_000)).toBe("just now");
    expect(ago(0, 8 * 60_000)).toBe("8 min ago");
    expect(ago(0, 3 * 3_600_000)).toBe("3 h ago");
    expect(ago(0, 50 * 3_600_000)).toBe("2 days ago");
    const vs = [1, 2, 3, 4].map((n) => ({ n, tag: `bp-v${n}`, buildId: "b", playUrl: "/", at: n, notes: 0, current: n === 3 }));
    expect(rewindChanges(vs, 1)).toMatchObject({ direction: "back", versions: [{ n: 2 }, { n: 3 }] });
    expect(rewindChanges(vs, 4)).toMatchObject({ direction: "forward", versions: [{ n: 4 }] });
    expect(rewindChanges(vs, 3)).toEqual({ direction: "same", versions: [] });
  });
});
