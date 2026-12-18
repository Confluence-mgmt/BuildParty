import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { canPick, ConflictCard, countdown, safeFrame, type ConflictCardData } from "../../party/src/components/ConflictCard";

// T-51: the Board's conflict card (one component; the server side is server/mergequeue/src/director.ts).
const FRAME = "data:image/png;base64,iVBORw0KGgo=";
const card = (over: Partial<ConflictCardData> = {}): ConflictCardData => ({
  id: "conflict-1",
  text: 'Ben wants "Slower hero", Ana wants "Faster hero". Both change scripts/player.gd.',
  files: ["scripts/player.gd"],
  sides: [
    { pick: "change", ownerId: "ben", name: "Ben", title: "Slower hero", taskId: "ben-slower", frame: FRAME },
    { pick: "live", ownerId: "ana", name: "Ana", title: "Faster hero", taskId: "ana-faster", frame: "javascript:alert(1)" },
  ],
  options: [
    { pick: "change", label: '"Slower hero" (Ben)' },
    { pick: "live", label: '"Faster hero" (Ana)' },
  ],
  recommended: "live",
  recommendedWhy: "players already have it and it passed the checks",
  stage: "asking-owners",
  deadlineAt: 1_000_000 + 150_000,
  ...over,
});

describe("T-51 conflict card", () => {
  it("says who wants what, shows safe frames only, and lets an owner answer", async () => {
    const onPick = vi.fn();
    render(<ConflictCard card={card()} me="ben" onPick={onPick} onUndo={vi.fn()} now={1_000_000} />);
    expect(screen.getByText(/Ben wants "Slower hero", Ana wants "Faster hero"/)).toBeInTheDocument();
    expect(screen.getByAltText("Ben's version: Slower hero")).toHaveAttribute("src", FRAME);
    expect(screen.queryByAltText("Ana's version: Faster hero")).toBeNull();
    expect(screen.getByText("2:30")).toBeInTheDocument();
    expect(screen.getByText(/Director's pick: players already have it/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(onPick).toHaveBeenCalledWith("conflict-1", "change");
    await userEvent.click(screen.getByRole("button", { name: "Either is fine" }));
    expect(onPick).toHaveBeenLastCalledWith("conflict-1", "either");
  });

  it("only the owners pick first, then the leader, then everyone in a vote", () => {
    expect(canPick(card(), "cy", "cy")).toBe(false);
    expect(canPick(card(), "ana", undefined)).toBe(true);
    expect(canPick(card({ stage: "leader" }), "ana", "cy")).toBe(false);
    expect(canPick(card({ stage: "leader" }), "cy", "cy")).toBe(true);
    expect(canPick(card({ stage: "vote" }), "cy", undefined)).toBe(true);
    render(<ConflictCard card={card()} me="cy" onPick={vi.fn()} onUndo={vi.fn()} now={1_000_000} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a vote offers the Director's merged version as a third option", async () => {
    const onPick = vi.fn();
    const c = card({ stage: "vote", options: [...card().options, { pick: "merged", label: "the Director's merged version (a bit of both)" }], recommended: "merged" });
    render(<ConflictCard card={c} me="cy" onPick={onPick} onUndo={vi.fn()} now={1_000_000} />);
    const list = screen.getByRole("list", { name: "Versions" });
    expect(within(list).getAllByRole("button")).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: /merged version/ }));
    expect(onPick).toHaveBeenCalledWith("conflict-1", "merged");
  });

  it("after a timeout: says what was kept and why, nothing is lost, and Undo is one tap", async () => {
    const onUndo = vi.fn();
    const c = card({ stage: "timed-out", decided: { pick: "live", by: "timeout", why: "nobody decided in 3 min, so the Director's pick applies", decisionId: "decision-4", undoable: true } });
    render(<ConflictCard card={c} me="ben" onPick={vi.fn()} onUndo={onUndo} now={1_000_000} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent('Kept "Faster hero" (Ana), decided by the Director (time ran out)');
    expect(status).toHaveTextContent(/Nothing is lost: the other version is parked/);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith("decision-4");
  });

  it("a decision by the owners has no Undo; an undone card says so", () => {
    const { rerender } = render(
      <ConflictCard card={card({ stage: "decided", decided: { pick: "change", by: "owners", why: "both owners picked it", decisionId: "d1", undoable: false } })} onPick={vi.fn()} onUndo={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    rerender(<ConflictCard card={card({ stage: "undone" })} onPick={vi.fn()} onUndo={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(/Undone/);
  });

  it("helpers", () => {
    expect(countdown(-5)).toBe("0:00");
    expect(countdown(61_000)).toBe("1:01");
    expect(safeFrame("https://x/y.png")).toBe("https://x/y.png");
    expect(safeFrame("data:image/svg+xml;base64,AAAA")).toBeUndefined();
  });
});
