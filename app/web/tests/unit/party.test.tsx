import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { hostOnly } from "../../mock/demo";
import { join, must } from "./util";
import { demoBoard, renderParty } from "./fixtures";

describe("Party panel and host controls", () => {
  it("lists members with host badge and buddy names", () => {
    renderParty();
    const members = screen.getByRole("region", { name: "Members" });
    const mike = within(members).getByRole("listitem", { name: /Mike/ });
    expect(within(mike).getByText("host")).toBeInTheDocument();
    expect(within(mike).getByText(/Pip/)).toBeInTheDocument();
    expect(within(members).getByRole("listitem", { name: /Ana/ })).toBeInTheDocument();
  });

  it("shows the invite link", () => {
    renderParty();
    expect(screen.getByLabelText("Invite link")).toHaveValue("http://localhost/join/tok1");
  });

  it("friends do not see host controls", () => {
    renderParty({ me: "ana" });
    expect(screen.queryByRole("group", { name: "Host controls" })).toBeNull();
  });

  it("host picks a mode; leader mode asks who leads", async () => {
    const board = must(join(hostOnly(), { id: "ana", name: "Ana" }));
    const { send } = renderParty({ board, me: "m1" });
    const controls = screen.getByRole("group", { name: "Host controls" });
    expect(within(controls).getByRole("radio", { name: /Everyone pitches/ })).toBeChecked();
    await userEvent.click(within(controls).getByRole("radio", { name: /Inspire us/ }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "set-mode", mode: "inspire" });
    await userEvent.click(within(controls).getByRole("radio", { name: /One leader/ }));
    const pick = within(controls).getByLabelText("Leader");
    await userEvent.selectOptions(pick, "ana");
    await userEvent.click(within(controls).getByRole("button", { name: "Set leader" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "set-mode", mode: "leader", leaderId: "ana" });
  });

  it("host starts the next phase", async () => {
    const { send } = renderParty({ board: hostOnly() });
    // UI-2: alone in the lobby the host's start button is "Play solo?" (test id start-phase).
    await userEvent.click(screen.getByTestId("start-phase"));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "start-phase", phase: "ideate" });
  });

  it("host approves the plan once there is one", async () => {
    const board = demoBoard();
    board.party.planApproved = false;
    const { send } = renderParty({ board });
    await userEvent.click(screen.getByRole("button", { name: "Approve plan" }));
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "approve-plan" });
  });

  it("approve is off when already approved or there are no tasks", () => {
    renderParty();
    expect(screen.getByRole("button", { name: "Plan approved" })).toBeDisabled();
  });

  it("the leader may approve and move phases in leader mode", () => {
    const board = demoBoard();
    board.party.mode = "leader";
    board.party.leaderId = "ana";
    board.party.planApproved = false;
    renderParty({ board, me: "ana" });
    expect(screen.getByRole("button", { name: "Approve plan" })).toBeEnabled();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("Buddy chat", () => {
  it("sends text to my buddy and clears the box", async () => {
    const { send } = renderParty();
    const box = screen.getByLabelText("Message your buddy");
    await userEvent.type(box, "a cozy mushroom game{Enter}");
    expect(send).toHaveBeenLastCalledWith({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: "a cozy mushroom game" });
    expect(box).toHaveValue("");
  });

  it("does not send empty messages", async () => {
    const { send } = renderParty();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("shows my buddy's replies and a typing indicator", () => {
    renderParty({
      view: {
        chat: [
          { id: 1, from: "me", text: "hi" },
          { id: 2, from: "buddy", buddyName: "Pip", text: "Hey Mike! What should we make?" },
        ],
        buddyTyping: true,
      },
    });
    const log = screen.getByRole("log", { name: "Chat with Pip" });
    expect(within(log).getByText("Hey Mike! What should we make?")).toBeInTheDocument();
    expect(screen.getByText("Pip is typing…")).toBeInTheDocument();
  });

  it("T-50: has a mic in the composer; with no speech support it says to type instead", () => {
    renderParty();
    const mic = screen.getByRole("button", { name: /talk to your buddy \(not available/i });
    expect(mic).toBeEnabled();
    fireEvent.pointerDown(mic, { button: 0 });
    expect(screen.getByRole("note")).toHaveTextContent(/type instead/i);
  });
});

describe("Layout", () => {
  it("phone: three tabs, one panel at a time, chat first while ideating", async () => {
    // UI-1: the buddy tab is first while the group ideates; past that the Stage is (tests/unit/shell.test.tsx).
    const board = demoBoard();
    board.party.phase = "ideate";
    renderParty({ layout: "phone", board });
    const tabs = screen.getByRole("tablist");
    const names = within(tabs).getAllByRole("tab").map((t) => t.textContent);
    expect(names).toEqual(["Buddy", "Stage", "Party"]);
    expect(screen.getByLabelText("Message your buddy")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Lanes" })).toBeNull();
    await userEvent.click(screen.getByTestId("tab-stage"));
    expect(screen.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Lanes" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Message your buddy")).toBeNull();
  });

  it("desktop: three columns, all visible", () => {
    renderParty({ layout: "desktop" });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Party" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Stage" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Buddy chat" })).toBeInTheDocument();
  });

  it("shows only the newest two notices, so the sticky bar never covers a phone screen", () => {
    const notices = [1, 2, 3, 4].map((id) => ({ id, level: "info" as const, text: `Live update ${id}` }));
    renderParty({ view: { notices } });
    const bar = screen.getByRole("status");
    expect(bar).not.toHaveTextContent("Live update 2");
    expect(bar).toHaveTextContent("Live update 3");
    expect(bar).toHaveTextContent("Live update 4");
  });

  it("shows notices", () => {
    renderParty({ view: { notices: [{ id: 1, level: "warn", text: "That lane is taken" }] } });
    expect(screen.getByRole("status")).toHaveTextContent("That lane is taken");
  });
});
