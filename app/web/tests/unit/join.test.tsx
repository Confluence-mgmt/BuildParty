import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JoinPage } from "../../party/src/components/JoinPage";
import type { PartyApi } from "../../party/src/net/api";
import { loadSeat, saveSeat } from "../../party/src/lib/seat";

function api(over: Partial<PartyApi> = {}): PartyApi {
  return {
    createParty: vi.fn(),
    resolveInvite: vi.fn(async () => ({ partyId: "p1", hostName: "Mike", members: 2 })),
    ...over,
  };
}

function renderJoin(a: PartyApi) {
  return render(
    <MemoryRouter initialEntries={["/join/tok1"]}>
      <Routes>
        <Route path="/join/:token" element={<JoinPage api={a} />} />
        <Route path="/party/:id" element={<p>in the party</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Join page", () => {
  beforeEach(() => localStorage.clear());

  it("names whose party it is and asks for a name", async () => {
    renderJoin(api());
    expect(await screen.findByRole("heading", { name: "Join Mike's party" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toHaveFocus();
    expect(screen.getByRole("button", { name: "Join" })).toBeDisabled();
  });

  it("joins with the name and lands in the party", async () => {
    const a = api();
    renderJoin(a);
    await userEvent.type(await screen.findByLabelText("Your name"), "Ana{Enter}");
    expect(await screen.findByText("in the party")).toBeInTheDocument();
    expect(a.resolveInvite).toHaveBeenCalledWith("tok1");
    expect(loadSeat("p1")).toMatchObject({ name: "Ana", inviteToken: "tok1" });
  });

  it("an existing seat is kept: tapping the invite again goes straight back in", async () => {
    saveSeat("p1", { name: "Mike", hostToken: "h1", memberToken: "mt" });
    renderJoin(api());
    expect(await screen.findByText("in the party")).toBeInTheDocument();
    expect(loadSeat("p1")).toEqual({ name: "Mike", hostToken: "h1", memberToken: "mt" });
  });

  it("says so when the invite is not valid", async () => {
    renderJoin(api({ resolveInvite: vi.fn(async () => { throw new Error("invite expired"); }) }));
    // T-43: the friendly "invite expired" page, with the server's reason and one next step.
    expect(await screen.findByRole("heading", { name: "This invite has expired" })).toBeInTheDocument();
    expect(screen.getByText(/invite expired/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start your own party" })).toHaveAttribute("href", "/");
  });
});
