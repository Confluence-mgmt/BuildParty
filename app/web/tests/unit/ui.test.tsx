import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BottomTabs,
  ChangesChip,
  GameTile,
  LaneCard,
  PhaseBar,
  PrimaryAction,
  ReadyCheck,
  RoomCode,
  SavePointTimeline,
  Seat,
  Sheet,
  StickyCard,
  Toast,
  VoteSession,
} from "../../party/src/components/ui";
import { SEAT_COLOURS, seatColour, seatColourOf, seatIndexOf } from "../../party/src/lib/partyState";
import { demoBoard } from "./fixtures";

// UI-1: the shared primitives (components/ui) and the seat colour helper.

describe("seat colours", () => {
  it("one colour per seat, p1 to p6, wrapping after six", () => {
    expect(SEAT_COLOURS).toHaveLength(6);
    expect(seatColour(0)).toBe("var(--p1)");
    expect(seatColour(5)).toBe("var(--p6)");
    expect(seatColour(6)).toBe("var(--p1)");
  });

  it("comes from the party state: a member's seat is their place in the party", () => {
    const board = demoBoard();
    const [first, second] = board.members;
    expect(seatIndexOf(board, first!.id)).toBe(0);
    expect(seatIndexOf(board, second!.id)).toBe(1);
    expect(seatColourOf(board, second!.id)).toBe("var(--p2)");
    expect(seatIndexOf(board, "director")).toBeUndefined();
    expect(seatColourOf(board, "director")).toBe("var(--muted)");
  });
});

describe("PhaseBar", () => {
  it("shows the four phases and marks the current one", () => {
    render(<PhaseBar phase="realize" />);
    const bar = screen.getByRole("navigation", { name: "Party phase" });
    const steps = within(bar).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual(["Ideate", "Realize", "Implement", "Play"]);
    expect(steps[1]).toHaveAttribute("aria-current", "step");
    expect(steps[0]).toHaveClass("done");
  });

  it("lobby: nothing is current yet", () => {
    render(<PhaseBar phase="lobby" />);
    expect(screen.getByRole("navigation", { name: "Party phase" }).querySelector("[aria-current]")).toBeNull();
  });

  it("phone stepper: four dots and the current step in words", () => {
    render(<PhaseBar phase="implement" variant="stepper" />);
    const bar = screen.getByRole("navigation", { name: "Party phase" });
    expect(bar).toHaveTextContent("Step 3 of 4: Implement");
    expect(bar.querySelectorAll(".phase-dot")).toHaveLength(4);
  });
});

describe("Seat", () => {
  it("avatar in the seat colour, name, buddy status and badges", () => {
    render(<Seat name="Ana" index={1} status="Pip is thinking" host you />);
    const seat = screen.getByTestId("seat");
    expect(seat.style.getPropertyValue("--seat")).toBe("var(--p2)");
    expect(seat).toHaveTextContent("Ana");
    expect(seat).toHaveTextContent("Pip is thinking");
    expect(seat).toHaveTextContent("host");
    expect(seat).toHaveTextContent("you");
  });

  it("compact: the avatar alone still says who it is", () => {
    render(<Seat name="Ben" index={2} compact online={false} />);
    expect(screen.getByLabelText("Ben, away")).toBeInTheDocument();
  });
});

describe("RoomCode", () => {
  it("shows the code big and reads it letter by letter", () => {
    render(<RoomCode code="moss" />);
    const code = screen.getByTestId("room-code");
    expect(code).toHaveTextContent("MOSS");
    expect(code).toHaveAttribute("aria-label", "Room code M O S S");
  });
});

describe("PrimaryAction", () => {
  it("one big button; sticky on phone", async () => {
    const onClick = vi.fn();
    render(
      <PrimaryAction sticky onClick={onClick}>
        Lock it in
      </PrimaryAction>,
    );
    const b = screen.getByRole("button", { name: "Lock it in" });
    expect(b).toHaveClass("primary-action", "sticky");
    await userEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("cards", () => {
  it("StickyCard: an article in the poster's colour", () => {
    render(<StickyCard title="Glow garden" body="Grow mushrooms" author="Ana" seatIndex={0} />);
    const card = screen.getByRole("article", { name: "Glow garden" });
    expect(card.style.getPropertyValue("--seat")).toBe("var(--p1)");
    expect(card).toHaveTextContent("Ana");
  });

  it("LaneCard: owner, status, progress and changes", () => {
    render(<LaneCard title="Robots" owner="Raj" seatIndex={2} status="building" detail="Adding patrols" progress={0.4} changes={3} />);
    const card = screen.getByRole("article", { name: "Robots" });
    expect(card).toHaveTextContent("Building");
    expect(card).toHaveTextContent("Adding patrols");
    expect(within(card).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    expect(within(card).getByRole("button", { name: "3 things changed" })).toBeInTheDocument();
  });

  it("ChangesChip: says how many things changed, one or many", async () => {
    const onOpen = vi.fn();
    const { rerender } = render(<ChangesChip count={1} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "1 thing changed" }));
    expect(onOpen).toHaveBeenCalled();
    rerender(<ChangesChip count={4} />);
    expect(screen.getByRole("button", { name: "4 things changed" })).toBeInTheDocument();
  });

  it("GameTile: art, title, makers and social proof", () => {
    render(<GameTile title="Crate Doors" href="/gallery/crate-doors" makers={[{ name: "Ana", seatIndex: 0 }, { name: "Ben", seatIndex: 1 }]} loved={92} friendsPlayed={2} />);
    const tile = screen.getByRole("link", { name: /Crate Doors/ });
    expect(tile).toHaveAttribute("href", "/gallery/crate-doors");
    expect(tile).toHaveTextContent("92% loved");
    expect(tile).toHaveTextContent("2 friends played");
    expect(tile).toHaveTextContent("by Ana, Ben");
  });
});

describe("Toast", () => {
  it("a status line in the friend's colour with an action", async () => {
    const undo = vi.fn();
    render(
      <Toast seatIndex={0} action={{ label: "Undo", onClick: undo }}>
        Ana's buddy made jumps higher
      </Toast>,
    );
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Ana's buddy made jumps higher");
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalled();
  });
});

describe("BottomTabs", () => {
  const tabs = [
    { key: "buddy", label: "Buddy" },
    { key: "stage", label: "Stage" },
    { key: "party", label: "Party" },
  ] as const;

  it("tabs with test ids; arrows move between them", async () => {
    const onChange = vi.fn();
    render(<BottomTabs label="Party views" tabs={[...tabs]} value="stage" onChange={onChange} panelId="p" />);
    expect(screen.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("tab-buddy")).toHaveAttribute("tabindex", "-1");
    screen.getByTestId("tab-stage").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith("party");
    await userEvent.keyboard("{ArrowLeft}");
    expect(onChange).toHaveBeenLastCalledWith("buddy");
    await userEvent.click(screen.getByRole("tab", { name: "Buddy" }));
    expect(onChange).toHaveBeenLastCalledWith("buddy");
  });
});

describe("Sheet", () => {
  it("a labelled dialog that closes on Escape and on its button", async () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="Your buddy" onClose={onClose}>
        <p>hello</p>
      </Sheet>,
    );
    const dialog = screen.getByRole("dialog", { name: "Your buddy" });
    expect(dialog).toHaveTextContent("hello");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders nothing when closed", () => {
    render(
      <Sheet open={false} title="Your buddy" onClose={() => {}}>
        <p>hello</p>
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("visual shells for UI-3 to UI-5", () => {
  it("SavePointTimeline: save points in game words, newest first, current marked", async () => {
    const onRewind = vi.fn();
    render(
      <SavePointTimeline
        current={3}
        onRewind={onRewind}
        points={[
          { version: 2, label: "Robots patrol", by: "Raj", seatIndex: 2, ago: "20 min ago" },
          { version: 3, label: "Jumps higher", by: "Ana", seatIndex: 0, ago: "8 min ago" },
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("v3 · Jumps higher · Ana · 8 min ago");
    expect(items[0]).toHaveAttribute("aria-current", "true");
    await userEvent.click(within(items[1]!).getByRole("button", { name: "Rewind here" }));
    expect(onRewind).toHaveBeenCalledWith(2);
  });

  it("ReadyCheck: who is in, and how many", () => {
    render(
      <ReadyCheck
        people={[
          { name: "Ana", seatIndex: 0, ready: true },
          { name: "Ben", seatIndex: 1, ready: false },
        ]}
      />,
    );
    expect(screen.getByRole("group", { name: "Ready check" })).toHaveTextContent("1 of 2 ready");
    expect(screen.getByLabelText("Ana is in")).toBeInTheDocument();
    expect(screen.getByLabelText("Ben is not in yet")).toBeInTheDocument();
  });

  it("VoteSession: picks, timer, who is done and I'm done", async () => {
    const onDone = vi.fn();
    render(<VoteSession pick={3} secondsLeft={90} done={3} total={4} onDone={onDone} />);
    const bar = screen.getByRole("group", { name: "Vote" });
    expect(bar).toHaveTextContent("Pick your 3");
    expect(bar).toHaveTextContent("01:30");
    expect(bar).toHaveTextContent("3 of 4 done");
    await userEvent.click(within(bar).getByRole("button", { name: "I'm done" }));
    expect(onDone).toHaveBeenCalled();
  });
});
