import { StrictMode } from "react";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@buildparty/protocol";
import { PartyPage } from "../../party/src/components/PartyPage";
import type { Connect, Handlers } from "../../party/src/net/connection";
import { loadSeat, saveSeat } from "../../party/src/lib/seat";
import { hostOnly } from "../../mock/demo";

describe("PartyPage connection", () => {
  beforeEach(() => localStorage.clear());

  it("joins once under StrictMode and keeps the member token from the welcome", async () => {
    saveSeat("p1", { name: "Ana", inviteToken: "tok1" });
    let handlers: Handlers | undefined;
    const connect = vi.fn<Connect>(async (_req, h) => {
      handlers = h;
      return { reconnectionToken: "rt1", send: vi.fn(), leave: vi.fn() };
    });
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/party/p1"]}>
          <Routes>
            <Route path="/party/:id" element={<PartyPage connect={connect} />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]![0]).toMatchObject({ partyId: "p1", inviteToken: "tok1" });
    act(() => {
      handlers!.onWelcome({ memberId: "m2", memberToken: "mt" });
      const board = hostOnly();
      board.members.push({ id: "m2", name: "Ana", role: "friend", buddy: { name: "Moss" }, lanes: [], connected: true });
      handlers!.onMessage({ v: PROTOCOL_VERSION, type: "state", seq: 1, full: board });
    });
    expect(loadSeat("p1")).toMatchObject({ memberToken: "mt", memberId: "m2", reconnectionToken: "rt1", inviteToken: "tok1" });
    expect(await screen.findByLabelText("Message your buddy")).toBeInTheDocument();
  });

  it("UI-6: the landing pitch is sent once as the host's first buddy message, then dropped from the seat", async () => {
    saveSeat("p2", { name: "Mike", hostToken: "h2", pitch: "Snail racing with jetpacks" });
    const send = vi.fn();
    const connect = vi.fn<Connect>(async () => ({ reconnectionToken: "rt2", send, leave: vi.fn() }));
    render(
      <StrictMode>
        <MemoryRouter initialEntries={["/party/p2"]}>
          <Routes>
            <Route path="/party/:id" element={<PartyPage connect={connect} />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ v: PROTOCOL_VERSION, type: "chat-to-buddy", text: "Snail racing with jetpacks" });
    expect(loadSeat("p2")?.pitch).toBeUndefined();
    expect(loadSeat("p2")).toMatchObject({ hostToken: "h2", reconnectionToken: "rt2" });
  });
});
