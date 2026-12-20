// UI-4: the build lanes (Kanban of lane cards, ChangesChip list, preview) and
// the lane logic shared with the plan view.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BoardState, Session, Task } from "@buildparty/protocol";
import { BuildLanes } from "../../party/src/components/plan/BuildLanes";
import { laneColumn, laneViews, planEta } from "../../party/src/components/plan/lanes";
import { demoBoard, renderParty } from "./fixtures";

const task = (over: Partial<Task>): Task => ({ id: "t", laneId: "l", title: "Jump", acceptance: ["jumps"], status: "todo", agent: "worker", ...over });

describe("laneColumn", () => {
  it("puts a lane in Queued, Building, Testing or Ready from its tasks", () => {
    expect(laneColumn([task({}), task({ id: "b" })])).toBe("queued");
    expect(laneColumn([task({ status: "doing" }), task({ id: "b", status: "review" })])).toBe("building");
    expect(laneColumn([task({ status: "review" }), task({ id: "b", status: "done" })])).toBe("testing");
    expect(laneColumn([task({ status: "done" }), task({ id: "b", status: "todo" })])).toBe("building");
    expect(laneColumn([task({ status: "done" }), task({ id: "b", status: "done" })])).toBe("ready");
    expect(laneColumn([task({ status: "failed", gate: { build: "pass", playtest: "fail", reviewer: "pending" } })])).toBe("building");
  });
});

describe("laneViews", () => {
  it("uses the harness's status line, plain changes and owner colour; falls back to what got done", () => {
    const b = demoBoard();
    b.tasks = [
      task({ id: "a", laneId: "world", status: "doing", progress: { pct: 50, line: "Painting the garden tiles" } }),
      task({ id: "b", laneId: "robots-lane", status: "done", changes: ["Robots walk around the pond", "Robots glow at night"], gate: { build: "pass", playtest: "pass", reviewer: "pass" } }),
      task({ id: "c", laneId: "ui", title: "Spore counter", status: "done", gate: { build: "pass", playtest: "pass", reviewer: "pass" } }),
    ];
    const [world, robots, ui] = laneViews(b);
    expect(world!.column).toBe("building");
    expect(world!.detail).toBe("Painting the garden tiles");
    expect(world!.owner).toBe("Ana");
    expect(world!.seatIndex).toBe(1);
    expect(world!.progress).toBeCloseTo(0.4);
    expect(robots!.changes).toEqual(["Robots walk around the pond", "Robots glow at night"]);
    expect(robots!.detail).toBe("Playtest bot passed ✓");
    expect(robots!.owner).toBe("Director");
    expect(ui!.changes).toEqual(["Done: Spore counter"]);
  });

  it("hides the tasks a revision retired, and lanes with no work", () => {
    const b = demoBoard();
    b.party.planApproved = false;
    b.tasks = [task({ id: "old", laneId: "world", status: "failed" }), task({ id: "new", laneId: "robots-lane" })];
    expect(laneViews(b).map((l) => l.id)).toEqual(["robots-lane"]);
  });

  it("ETA: the harness's estimate for the longest lane, else the heuristic", () => {
    const b = demoBoard();
    b.tasks = [task({ id: "a", laneId: "world", etaMin: 6 }), task({ id: "b", laneId: "world", etaMin: 3 }), task({ id: "c", laneId: "ui", etaMin: 4 })];
    expect(planEta(laneViews(b))).toBe("about 9 minutes");
    b.tasks = b.tasks.map(({ etaMin: _, ...t }) => t);
    expect(planEta(laneViews(b))).toMatch(/^about \d+ minutes$/);
    b.tasks = [];
    expect(planEta(laneViews(b))).toBeUndefined();
  });
});

function building(): { board: BoardState; session: Session } {
  const board = demoBoard();
  board.party.phase = "implement";
  board.tasks = [
    task({ id: "a", laneId: "world", title: "Garden tilemap", status: "doing", progress: { pct: 30, line: "Painting the garden tiles" } }),
    task({ id: "b", laneId: "robots-lane", title: "Robot wander AI", status: "review", gate: { build: "pass", playtest: "pass", reviewer: "pending" } }),
    task({ id: "c", laneId: "ui", title: "Spore counter", status: "done", changes: ["A spore counter in the corner", "It pops when you collect one"], gate: { build: "pass", playtest: "pass", reviewer: "pass" } }),
  ];
  return { board, session: { stage: "building", build: { status: "running" } } };
}

describe("BuildLanes", () => {
  it("shows Queued, Building, Testing and Ready columns of lane cards", () => {
    const { board, session } = building();
    render(<BuildLanes board={board} session={session} />);
    expect(within(screen.getByTestId("col-building")).getByRole("article", { name: "World" })).toBeInTheDocument();
    const testing = within(screen.getByTestId("col-testing")).getByRole("article", { name: "Robots" });
    expect(testing).toHaveTextContent("Playtest bot passed ✓");
    expect(within(screen.getByTestId("col-ready")).getByRole("article", { name: "UI and sound" })).toBeInTheDocument();
    expect(screen.getByTestId("col-queued")).toHaveAccessibleName("Queued: 0");
    expect(screen.getByRole("progressbar", { name: "World progress" })).toHaveAttribute("aria-valuenow", "24");
    expect(screen.getByText("1 of 3 lanes ready")).toBeInTheDocument();
  });

  it("the ChangesChip opens a plain-language list", async () => {
    const { board, session } = building();
    render(<BuildLanes board={board} session={session} />);
    await userEvent.click(screen.getByRole("button", { name: "2 things changed" }));
    const sheet = screen.getByTestId("changes-sheet");
    expect(within(sheet).getByRole("heading", { name: "What changed in UI and sound" })).toBeInTheDocument();
    expect(within(sheet).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["A spore counter in the corner", "It pops when you collect one"]);
    expect(sheet.textContent).not.toMatch(/\.gd|func |\+\+\+|@@/);
  });

  it("the live preview shows the latest build, or a placeholder; phones switch with a tab", async () => {
    const { board, session } = building();
    const { rerender } = render(<BuildLanes board={board} session={session} />);
    expect(screen.getByTestId("build-preview")).toHaveTextContent("The game fills in here as lanes land.");
    rerender(<BuildLanes board={board} session={{ ...session, build: { status: "running", playUrl: "/play/glow-garden/" } }} />);
    const frame = screen.getByTitle("Live preview of the game");
    expect(frame.getAttribute("src")).toMatch(/\/play\/glow-garden\/$/);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock");
    await userEvent.click(screen.getByTestId("build-tab-preview"));
    expect(screen.getByTestId("build-lanes")).toHaveClass("show-preview");
  });

  it("UI-10: once built with every lane Ready, the lanes fold to one line that opens again", async () => {
    const { board } = building();
    board.tasks = board.tasks.map((t) => ({ ...t, status: "done" as const, gate: { build: "pass", playtest: "pass", reviewer: "pass" } }));
    const { rerender } = render(<BuildLanes board={board} session={{ stage: "building", build: { status: "running" } }} />);
    expect(screen.getAllByTestId("lane-card")).toHaveLength(3);
    rerender(<BuildLanes board={board} session={{ stage: "built", build: { status: "done", playUrl: "/play/glow/" } }} />);
    const lanes = screen.getByTestId("build-lanes");
    expect(lanes).toHaveClass("is-folded");
    expect(within(lanes).getByText("3 of 3 lanes ready")).toBeInTheDocument();
    expect(screen.queryAllByTestId("lane-card")).toHaveLength(0);
    expect(screen.queryByTestId("build-preview")).toBeNull();
    const toggle = screen.getByTestId("build-lanes-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByTestId("lane-card")).toHaveLength(3);
  });

  it("UI-10: a built game with a lane still not Ready keeps the lanes open", () => {
    const { board } = building();
    render(<BuildLanes board={board} session={{ stage: "built", build: { status: "done" } }} />);
    expect(screen.getByTestId("build-lanes")).not.toHaveClass("is-folded");
    expect(screen.getAllByTestId("lane-card")).toHaveLength(3);
  });

  it("appears on the Stage while the studio builds", () => {
    const { board, session } = building();
    renderParty({ board, view: { session } });
    expect(screen.getByTestId("build-lanes")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-view")).toBeNull();
  });
});
