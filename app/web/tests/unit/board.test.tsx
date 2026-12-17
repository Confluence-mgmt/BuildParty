import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { demoBoard, renderParty } from "./fixtures";

describe("Board: pitch cards and votes", () => {
  it("shows author, title, one line and typed links on each card", () => {
    renderParty();
    const card = screen.getByRole("article", { name: "Glow garden" });
    expect(within(card).getByText("Ana")).toBeInTheDocument();
    expect(within(card).getByText(/glowing mushrooms at night/)).toBeInTheDocument();
    expect(within(card).getByText("Stardew Valley")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /night-palette\.png/ })).toHaveAttribute("href", "https://example.com/night-palette.png");
  });

  it("votes up and down with a tap and shows my current vote", async () => {
    const { send } = renderParty({ me: "raj" });
    const card = screen.getByRole("article", { name: "Robot swarm" });
    await userEvent.click(within(card).getByRole("button", { name: "Vote up Robot swarm" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "vote", cardId: "robots", value: 1 });
    await userEvent.click(within(card).getByRole("button", { name: "Vote down Robot swarm" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "vote", cardId: "robots", value: -1 });

    const glow = screen.getByRole("article", { name: "Glow garden" });
    const down = within(glow).getByRole("button", { name: "Vote down Glow garden" });
    expect(down).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(down);
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "vote", cardId: "glow", value: 0 });
  });

  it("shows the score", () => {
    renderParty();
    const card = screen.getByRole("article", { name: "Glow bots" });
    expect(within(card).getByRole("img", { name: "Score 2" })).toHaveTextContent("2");
  });

  it("merged cards show their parents and the Director as author", () => {
    renderParty();
    const card = screen.getByRole("article", { name: "Glow bots" });
    expect(within(card).getByText("Director")).toBeInTheDocument();
    const parents = within(card).getByRole("list", { name: "Merges" });
    expect(within(parents).getByText("Glow garden")).toBeInTheDocument();
    expect(within(parents).getByText("Robot swarm")).toBeInTheDocument();
  });

  it("objections are discussed, not voted on", () => {
    renderParty();
    const card = screen.getByRole("article", { name: "No combat please" });
    expect(within(card).queryByRole("button", { name: /Vote/ })).toBeNull();
    expect(within(card).getByText(/objection/i)).toBeInTheDocument();
  });
});

describe("Board: lanes and tasks", () => {
  it("lists lanes with owners and lets me claim a Director lane", async () => {
    const { send } = renderParty({ me: "raj" });
    const lanes = screen.getByRole("region", { name: "Lanes" });
    const world = within(lanes).getByRole("listitem", { name: "World" });
    expect(within(world).getByText("Ana")).toBeInTheDocument();
    expect(within(world).queryByRole("button")).toBeNull();
    const robots = within(lanes).getByRole("listitem", { name: "Robots" });
    expect(within(robots).getByText("Director")).toBeInTheDocument();
    await userEvent.click(within(robots).getByRole("button", { name: "Claim Robots" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "claim-lane", laneId: "robots-lane" });
  });

  it("lets the owner give a lane back", async () => {
    const { send } = renderParty({ me: "ana" });
    const world = within(screen.getByRole("region", { name: "Lanes" })).getByRole("listitem", { name: "World" });
    await userEvent.click(within(world).getByRole("button", { name: "Release World" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "claim-lane", laneId: "world", release: true });
  });

  it("groups tasks by lane with gate badges", () => {
    renderParty();
    const tasks = screen.getByRole("region", { name: "Tasks" });
    const world = within(tasks).getByRole("group", { name: "World" });
    expect(within(world).getByText("Garden tilemap")).toBeInTheDocument();
    expect(within(world).getByText("Day and night cycle")).toBeInTheDocument();
    const tilemap = within(world).getByRole("listitem", { name: "Garden tilemap" });
    expect(within(tilemap).getByText("review")).toBeInTheDocument();
    expect(within(tilemap).getByLabelText("build: pass")).toBeInTheDocument();
    expect(within(tilemap).getByLabelText("playtest: pass")).toBeInTheDocument();
    expect(within(tilemap).getByLabelText("reviewer: pending")).toBeInTheDocument();
    const robots = within(tasks).getByRole("group", { name: "Robots" });
    expect(within(robots).getByLabelText("playtest: fail")).toBeInTheDocument();
  });

  it("never hides a task whose lane is missing", () => {
    const board = demoBoard();
    board.tasks.push({ id: "t9", laneId: "gone", title: "Orphan task", acceptance: ["x"], status: "todo", agent: "worker" });
    renderParty({ board });
    const group = within(screen.getByRole("region", { name: "Tasks" })).getByRole("group", { name: "No lane" });
    expect(within(group).getByText("Orphan task")).toBeInTheDocument();
  });

  it("shows a live status line per agent", () => {
    renderParty();
    const status = screen.getByRole("region", { name: "Live status" });
    const worker = within(status).getByRole("listitem", { name: "worker-1" });
    expect(within(worker).getByText("Painting the garden tiles")).toBeInTheDocument();
    expect(within(worker).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
  });
});

describe("Board: links on version 1 cards (T-15)", () => {
  it("shows a version 1 card's free-text refs, hiding internal tags", async () => {
    const { shownLinks } = await import("../../party/src/lib/board");
    const card = { id: "c", authorId: "a", kind: "idea" as const, title: "t", oneLine: "o", votes: {}, refs: ["card:c1", "to:m2", "vibe:cozy", "Stardew", "https://x.dev/a"] };
    expect(shownLinks(card)).toEqual([
      { kind: "game", value: "Stardew" },
      { kind: "url", value: "https://x.dev/a" },
    ]);
    expect(shownLinks({ ...card, links: [{ kind: "member", value: "m2" }, { kind: "image", value: "https://x.dev/i.png" }] })).toEqual([{ kind: "image", value: "https://x.dev/i.png" }]);
  });
});
