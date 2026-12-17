import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import { budgetHeadline, suggestedRaise, type BudgetApi, type BudgetMeterView } from "../../party/src/lib/budget";
import { catchUpFor } from "../../party/src/components/CatchUpCard";
import { demoBoard, viewFor } from "./fixtures";

// T-32b: the host's budget meter and the catch-up card, over the demo Board
// (host m1; Ana has World; Raj has no lane; Robots and UI are open).

function meter(over: Partial<BudgetMeterView> = {}): BudgetMeterView {
  return {
    budgetUsd: 20,
    spentUsd: 6.5,
    remainingUsd: 13.5,
    used: 0.325,
    level: "ok",
    warnAt: 0.8,
    perLane: [{ laneId: "world", name: "World", usd: 4, tasks: 3 }],
    perAgent: [
      { agent: "studio", usd: 4, label: "Studio (builds)" },
      { agent: "buddy", usd: 2.5, label: "Buddies" },
    ],
    waiting: [],
    asks: [],
    taskUsd: 1,
    ...over,
  };
}

function fakeApi(view: BudgetMeterView): BudgetApi & { [k in keyof BudgetApi]: ReturnType<typeof vi.fn> } {
  return {
    get: vi.fn(async () => view),
    raise: vi.fn(async (n: number) => ({ ...view, budgetUsd: n, level: "ok" as const, waiting: [] })),
    answer: vi.fn(async () => ({ ...view, asks: [] })),
  };
}

function show(api: BudgetApi, me = "m1", layout: "phone" | "desktop" = "desktop") {
  const send = vi.fn();
  render(<PartyScreen view={viewFor(demoBoard(), me)} send={send} layout={layout} budget={api} />);
  return send;
}

describe("Cost runaway: budget meter", () => {
  it("shows the host spent, left, per lane and per agent", async () => {
    show(fakeApi(meter()));
    const section = await screen.findByRole("region", { name: "Budget" });
    expect(within(section).getByText("$6.50 of $20.00 spent, $13.50 left.")).toBeInTheDocument();
    expect(within(section).getByRole("meter", { name: "Budget used" })).toHaveAttribute("aria-valuenow", "33");
    expect(within(section).getByRole("list", { name: "Spent per lane" })).toHaveTextContent("World$4.00 · 3 tasks");
    expect(within(section).getByRole("list", { name: "Spent per agent" })).toHaveTextContent("Studio (builds)$4.00");
  });

  it("is host only", async () => {
    const api = fakeApi(meter());
    show(api, "ana");
    expect(screen.queryByRole("region", { name: "Budget" })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("warns at 80% and at 100% offers to raise the budget so waiting jobs start", async () => {
    expect(budgetHeadline(meter({ used: 0.85, spentUsd: 17, remainingUsd: 3, level: "warn" }))).toBe("85% used: $17.00 of $20.00, $3.00 left.");
    const full = meter({ used: 1, spentUsd: 20, remainingUsd: 0, level: "full", waiting: [{ what: "Robot wander AI", since: 1 }] });
    const api = fakeApi(full);
    show(api);
    const section = await screen.findByRole("region", { name: "Budget" });
    expect(within(section).getByRole("alert")).toHaveTextContent("Budget used up: $20.00 of $20.00. New jobs wait until you raise it.");
    expect(within(section).getByText("1 job waiting for budget:")).toBeInTheDocument();
    const raise = within(section).getByRole("button", { name: /^Raise to \$/ });
    expect(raise).toHaveTextContent(`Raise to $${suggestedRaise(full)}.00`);
    await userEvent.click(raise);
    expect(api.raise).toHaveBeenCalledWith(suggestedRaise(full));
    expect(await within(section).findByText(/spent, \$.* left\./)).toBeInTheDocument();
  });

  it("a cost estimate waits for the host's yes, or not now", async () => {
    const ask = { id: "a1", memberId: "m1", what: "Build the plan (6 tasks)", usd: 6, jobs: 6, at: 1, held: false };
    const api = fakeApi(meter({ asks: [ask] }));
    show(api);
    const item = await screen.findByRole("listitem", { name: "Build the plan (6 tasks)" });
    expect(item).toHaveTextContent("Build the plan (6 tasks) costs about $6.00 (6 jobs). Start it?");
    await userEvent.click(within(item).getByRole("button", { name: "Not now" }));
    expect(api.answer).toHaveBeenCalledWith("a1", false);
    const api2 = fakeApi(meter({ asks: [ask] }));
    document.body.innerHTML = "";
    show(api2);
    await userEvent.click(within(await screen.findByRole("listitem", { name: "Build the plan (6 tasks)" })).getByRole("button", { name: "Yes, start it" }));
    expect(api2.answer).toHaveBeenCalledWith("a1", true);
  });

  it("sets a typed budget", async () => {
    const api = fakeApi(meter());
    show(api);
    const section = await screen.findByRole("region", { name: "Budget" });
    await userEvent.click(within(section).getByText("Where it went"));
    await userEvent.type(within(section).getByLabelText("New budget ($)"), "35");
    await userEvent.click(within(section).getByRole("button", { name: "Set" }));
    expect(api.raise).toHaveBeenCalledWith(35);
  });
});

describe("Friend joins mid-session: catch-up card", () => {
  it("a friend with no lane sees the game, who has what, open lanes and the playtester role", async () => {
    const send = show(fakeApi(meter()), "raj");
    const card = screen.getByRole("region", { name: "Jump in" });
    expect(card).toHaveTextContent("Ana has World");
    await userEvent.click(within(card).getByRole("button", { name: "Take Robots" }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "claim-lane", laneId: "robots-lane" }));
    await userEvent.click(within(card).getByRole("button", { name: "Be the playtester" }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "chat-to-buddy", text: "I'll be the playtester" }));
  });

  it("on a phone, Be the playtester switches to the chat where the buddy answers", async () => {
    show(fakeApi(meter()), "raj", "phone");
    await userEvent.click(screen.getByRole("tab", { name: "Board" }));
    await userEvent.click(within(screen.getByRole("region", { name: "Jump in" })).getByRole("button", { name: "Be the playtester" }));
    expect(screen.getByRole("tab", { name: "Buddy chat" })).toHaveAttribute("aria-selected", "true");
  });

  it("not for the host, a friend who owns a lane, or before realize", () => {
    const b = demoBoard();
    expect(catchUpFor(b, "m1")).toBeUndefined();
    expect(catchUpFor(b, "ana")).toBeUndefined();
    expect(catchUpFor(b, "raj")?.open.map((l) => l.name)).toEqual(["Robots", "UI and sound"]);
    expect(catchUpFor({ ...b, party: { ...b.party, phase: "ideate" } }, "raj")).toBeUndefined();
  });
});
