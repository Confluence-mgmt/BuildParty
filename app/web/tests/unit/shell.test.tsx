import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { layoutFor } from "../../party/src/shell/useLayout";
import { demoBoard, renderParty } from "./fixtures";

// UI-1: the Party Room shell around the existing screens (spec section 3).

describe("layout breakpoints", () => {
  it("phone under 720 px, tablet 720 to 1099 px, desktop from 1100 px", () => {
    expect(layoutFor(360)).toBe("phone");
    expect(layoutFor(719)).toBe("phone");
    expect(layoutFor(720)).toBe("tablet");
    expect(layoutFor(1099)).toBe("tablet");
    expect(layoutFor(1100)).toBe("desktop");
  });
});

describe("desktop Party Room", () => {
  it("top bar with the phase bar, seats rail, stage and buddy dock", () => {
    renderParty({ layout: "desktop" });
    const top = screen.getByTestId("shell-top");
    expect(within(top).getByRole("navigation", { name: "Party phase" })).toBeInTheDocument();
    expect(top).toHaveTextContent("Mike's party");
    const rail = screen.getByRole("complementary", { name: "Party" });
    expect(within(rail).getAllByTestId("seat")).toHaveLength(3);
    expect(screen.getByRole("main", { name: "Stage" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Buddy chat" })).toBeInTheDocument();
    // The existing screens still mount inside the stage, unchanged.
    expect(within(screen.getByRole("main", { name: "Stage" })).getByRole("region", { name: "Lanes" })).toBeInTheDocument();
  });

  it("every friend keeps one colour: seat index from the party state", () => {
    const board = demoBoard();
    renderParty({ board, layout: "desktop" });
    const seats = within(screen.getByRole("complementary", { name: "Party" })).getAllByTestId("seat");
    seats.forEach((s, i) => expect(s.style.getPropertyValue("--seat")).toBe(`var(--p${i + 1})`));
    expect(seats[0]).toHaveTextContent(board.members[0]!.name);
  });
});

describe("tablet Party Room", () => {
  it("64 px avatar rail; party details and buddy open as drawers", async () => {
    renderParty({ layout: "tablet" });
    const rail = screen.getByRole("complementary", { name: "Party" });
    expect(within(rail).getAllByTestId("seat")[0]).toHaveClass("compact");
    expect(screen.queryByRole("complementary", { name: "Buddy chat" })).toBeNull();
    await userEvent.click(screen.getByTestId("open-buddy"));
    const drawer = screen.getByRole("dialog", { name: /Chat with/ });
    expect(within(drawer).getByLabelText("Message your buddy")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: /Chat with/ })).toBeNull();
    await userEvent.click(screen.getByTestId("open-party"));
    expect(within(screen.getByRole("dialog", { name: "Party" })).getByLabelText("Invite link")).toBeInTheDocument();
  });
});

describe("phone Party Room", () => {
  it("Buddy, Stage and Party bottom tabs; buddy first while the group ideates", async () => {
    const board = demoBoard();
    board.party.phase = "ideate";
    renderParty({ board, layout: "phone" });
    const tabs = screen.getByRole("tablist", { name: "Party views" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Buddy", "Stage", "Party"]);
    expect(screen.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Message your buddy")).toBeVisible();
    await userEvent.click(screen.getByTestId("tab-stage"));
    expect(screen.getByRole("region", { name: "Lanes" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Message your buddy")).toBeNull();
  });

  it("Stage is the default once the party is past ideating", () => {
    const board = demoBoard();
    board.party.phase = "implement";
    renderParty({ board, layout: "phone" });
    expect(screen.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
  });

  it("the phase bar becomes a 4-dot stepper", () => {
    renderParty({ layout: "phone" });
    expect(screen.getByRole("navigation", { name: "Party phase" })).toHaveTextContent(/Step 2 of 4: Realize/);
  });

  it("a sticky primary action on the Stage while ideating sends you to your buddy", async () => {
    const board = demoBoard();
    board.party.phase = "ideate";
    renderParty({ board, layout: "phone" });
    await userEvent.click(screen.getByTestId("tab-stage"));
    const buddy = board.members[0]!.buddy.name;
    await userEvent.click(screen.getByRole("button", { name: `Talk to ${buddy}` }));
    expect(screen.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
  });

  it("Party tab: seats first, then the party panel", async () => {
    renderParty({ layout: "phone" });
    await userEvent.click(screen.getByTestId("tab-party"));
    expect(screen.getAllByTestId("seat")).toHaveLength(3);
    expect(screen.getByLabelText("Invite link")).toBeInTheDocument();
  });
});
