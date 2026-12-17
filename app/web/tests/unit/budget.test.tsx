import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import type { Session } from "@buildparty/protocol";
import { type BudgetApi, type BudgetMeterView } from "../../party/src/lib/budget";
import { aboutTime, buildMinutes, planUsageNote, resetDate, usageHeadline } from "../../party/src/lib/usage";
import { UsageMeter } from "../../party/src/components/UsageMeter";
import { adminHeadline, suggestedRaise } from "../../party/src/components/UsageAdmin";
import { catchUpFor } from "../../party/src/components/CatchUpCard";
import { demoBoard, viewFor } from "./fixtures";

// T-32b/T-48: the host's usage meter (dollars for admins only) and the catch-up card, over the demo Board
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

// T-48: hosts and players never see money. A word list the strings check (tools/strings) uses too.
const MONEY = /\bbudget|\bcosts?\b|\bspen[dt]|\bdollar|\$\s?\d/i;
const JAN = new Date(2026, 11, 17).getTime();

function showUsage(api: BudgetApi, opts: { me?: string; admin?: boolean } = {}) {
  render(<PartyScreen view={viewFor(demoBoard(), opts.me ?? "m1")} send={vi.fn()} layout="desktop" budget={api} admin={opts.admin} />);
}

describe("Cost runaway: Building this month (T-48 usage, not budget)", () => {
  it("shows the host a calm percentage and what used it, never money", async () => {
    showUsage(fakeApi(meter()));
    const section = await screen.findByRole("region", { name: "Building this month" });
    expect(within(section).getByRole("meter", { name: "Building this month" })).toHaveAttribute("aria-valuenow", "33");
    expect(within(section).getByText("Your plan covers it. 33% of this month's building used so far.")).toBeInTheDocument();
    expect(within(section).getByRole("list", { name: "Usage per lane", hidden: true })).toHaveTextContent("World62% · 3 tasks");
    expect(section.textContent).not.toMatch(MONEY);
    expect(within(section).queryByText(/Admin/)).toBeNull();
  });

  it("is host only", async () => {
    const api = fakeApi(meter());
    show(api, "ana");
    expect(screen.queryByRole("region", { name: "Building this month" })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("near the allowance: a soft note with the reset date", () => {
    expect(usageHeadline(meter({ used: 0.85, spentUsd: 17, remainingUsd: 3, level: "warn" }), JAN)).toBe("You're close to this month's building allowance; your plan resets on January 1.");
    expect(resetDate(new Date(2027, 1, 20).getTime())).toBe("March 1");
  });

  it("at the allowance: building pauses until the reset date, or upgrade (placeholder); a host cannot raise anything", async () => {
    const full = meter({ used: 1, spentUsd: 20, remainingUsd: 0, level: "full", waiting: [{ what: "Robot wander AI", since: 1 }] });
    render(<UsageMeter api={fakeApi(full)} now={() => JAN} />);
    const section = await screen.findByRole("region", { name: "Building this month" });
    expect(within(section).getByRole("status")).toHaveTextContent("Building pauses until January 1, or upgrade your plan.");
    expect(within(section).getByRole("link", { name: "Upgrade your plan" })).toHaveAttribute("href", "/account#plan");
    expect(within(section).getByText("1 job paused until building resumes:")).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: /Raise/ })).toBeNull();
    expect(section.textContent).not.toMatch(MONEY);
  });

  it("a big job waits for the host's go-ahead in plain words, or not now", async () => {
    const ask = { id: "a1", memberId: "m1", what: "Build the plan (6 tasks)", usd: 6, jobs: 6, at: 1, held: false };
    const api = fakeApi(meter({ asks: [ask] }));
    show(api);
    const item = await screen.findByRole("listitem", { name: "Build the plan (6 tasks)" });
    expect(item).toHaveTextContent("Build the plan (6 tasks): this is a big one, it'll take a while. Go ahead?");
    expect(item.textContent).not.toMatch(MONEY);
    await userEvent.click(within(item).getByRole("button", { name: "Not now" }));
    expect(api.answer).toHaveBeenCalledWith("a1", false);
    const api2 = fakeApi(meter({ asks: [ask] }));
    document.body.innerHTML = "";
    show(api2);
    await userEvent.click(within(await screen.findByRole("listitem", { name: "Build the plan (6 tasks)" })).getByRole("button", { name: "Yes, go ahead" }));
    expect(api2.answer).toHaveBeenCalledWith("a1", true);
  });
});

describe("Admin only: dollars stay for admin accounts (T-48)", () => {
  it("an admin sees spent, per lane and per agent in dollars and can raise; a host doesn't", async () => {
    const full = meter({ used: 1, spentUsd: 20, remainingUsd: 0, level: "full", waiting: [{ what: "Robot wander AI", since: 1 }] });
    const api = fakeApi(full);
    showUsage(api, { admin: true });
    const section = await screen.findByRole("region", { name: "Building this month" });
    const admin = within(section).getByRole("group", { name: "Admin: dollars" });
    await userEvent.click(within(admin).getByText("Admin: dollars"));
    expect(within(admin).getByText("$20.00 of $20.00 spent, $0.00 left (100%).")).toBeInTheDocument();
    expect(within(admin).getByRole("list", { name: "Spent per lane" })).toHaveTextContent("World$4.00 · 3 tasks");
    expect(within(admin).getByRole("list", { name: "Spent per agent" })).toHaveTextContent("Studio (builds)$4.00");
    const raise = within(admin).getByRole("button", { name: /^Raise to \$/ });
    expect(raise).toHaveTextContent(`Raise to $${suggestedRaise(full)}.00`);
    await userEvent.click(raise);
    expect(api.raise).toHaveBeenCalledWith(suggestedRaise(full));
    document.body.innerHTML = "";
    showUsage(fakeApi(full), { admin: false });
    const hostView = await screen.findByRole("region", { name: "Building this month" });
    expect(hostView.textContent).not.toMatch(/\$/);
    expect(within(hostView).queryByRole("group", { name: "Admin: dollars" })).toBeNull();
  });

  it("an admin sets a typed budget", async () => {
    const api = fakeApi(meter());
    showUsage(api, { admin: true });
    const section = await screen.findByRole("region", { name: "Building this month" });
    await userEvent.click(within(section).getByText("Admin: dollars"));
    await userEvent.type(within(section).getByLabelText("New budget ($)"), "35");
    await userEvent.click(within(section).getByRole("button", { name: "Set" }));
    expect(api.raise).toHaveBeenCalledWith(35);
  });

  it("the admin headline is in dollars (the admin health page keeps its spend tile: health.test.tsx)", () => {
    expect(adminHeadline(meter())).toBe("$6.50 of $20.00 spent, $13.50 left (33%).");
  });
});

describe("Plan approval says what, how long, and a light usage note (T-48)", () => {
  const session: Session = { stage: "approval", plan: { revision: 1, approvals: [], rejections: [], rule: "majority" } };
  const realize = () => {
    const b = demoBoard();
    b.party.phase = "realize";
    return b;
  };

  it("the host sees the tasks, the time and the usage share; no money", async () => {
    const b = realize();
    const todo = b.tasks.filter((t) => t.status === "todo").length;
    render(<PartyScreen view={{ ...viewFor(b, "m1"), session }} send={vi.fn()} layout="desktop" budget={fakeApi(meter({ taskUsd: 1, budgetUsd: 20 }))} />);
    const panel = screen.getByRole("region", { name: /Approve the plan/ });
    expect(within(panel).getByRole("list", { name: "What gets built" })).toBeInTheDocument();
    const pct = Math.round((100 * todo) / 20);
    expect(await within(panel).findByText(new RegExp(`^Should take about \\d+ minutes\\. Uses about ${pct}% of this month's building\\.$`))).toBeInTheDocument();
    expect(panel.textContent).not.toMatch(MONEY);
  });

  it("a friend sees the time without the usage note, and a small share says nothing", async () => {
    const b = realize();
    render(<PartyScreen view={{ ...viewFor(b, "ana"), session }} send={vi.fn()} layout="desktop" budget={fakeApi(meter())} />);
    expect(screen.getByText(/^Should take about \d+ minutes\.$/)).toBeInTheDocument();
    expect(planUsageNote(meter({ taskUsd: 0.1, budgetUsd: 100 }), 3)).toBeUndefined();
    expect(planUsageNote(meter({ taskUsd: 1, budgetUsd: 100 }), 3)).toBe("Uses about 3% of this month's building.");
    expect(aboutTime(buildMinutes(12, 3))).toBe("about 20 minutes");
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
