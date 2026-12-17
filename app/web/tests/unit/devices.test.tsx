import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DevicesPage } from "../../party/src/components/DevicesPage";
import { adoptClaimTokens, type Device, type DevicesApi } from "../../party/src/net/account";
import { loadSeat, saveSeat } from "../../party/src/lib/seat";

const now = Date.now();
const devices: Device[] = [
  { id: "d_laptop", label: "Firefox on Linux", current: true, active: true, lastUsedAt: now, createdAt: now - 1000, games: [{ partyId: "p1", title: "Glow garden" }] },
  { id: "d_phone", label: "Safari on iPhone or iPad", current: false, active: false, lastUsedAt: now - 3 * 3600_000, createdAt: now - 5000, games: [{ partyId: "p1", title: "Glow garden" }] },
];

function at(api: DevicesApi) {
  return render(
    <MemoryRouter initialEntries={["/account/devices"]}>
      <Routes>
        <Route path="/account/devices" element={<DevicesPage api={api} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("T-32a My devices", () => {
  it("lists devices with this one marked and signs another out", async () => {
    let list = devices;
    const api: DevicesApi = {
      list: vi.fn(async () => list),
      revoke: vi.fn(async (id: string) => {
        list = list.filter((d) => d.id !== id);
      }),
    };
    at(api);
    expect(await screen.findByText("Firefox on Linux")).toBeTruthy();
    expect(screen.getByText(/this device/)).toBeTruthy();
    expect(screen.getByText(/online now/)).toBeTruthy();
    const phone = screen.getByRole("listitem", { name: "Safari on iPhone or iPad" });
    await userEvent.click(phone.querySelector("button")!);
    expect(api.revoke).toHaveBeenCalledWith("d_phone");
    await waitFor(() => expect(screen.queryByText("Safari on iPhone or iPad")).toBeNull());
  });

  it("asks to sign in when there is no session", async () => {
    at({ list: vi.fn(async () => Promise.reject(new Error("sign in first"))), revoke: vi.fn() });
    expect(await screen.findByText(/Sign in to see the devices/)).toBeTruthy();
  });
});

describe("T-32a claim tokens", () => {
  beforeEach(() => localStorage.clear());
  it("replace the revoked guest token in this browser's seat", () => {
    saveSeat("p1", { name: "Gil", memberToken: "old-guest", memberId: "m_1", inviteToken: "inv" });
    adoptClaimTokens({ linked: [], already: [], refused: [], tokens: [{ partyId: "p1", memberId: "m_1", memberToken: "device-token" }, { partyId: "p_gone", memberId: "m_2", memberToken: "x" }] });
    expect(loadSeat("p1")).toEqual({ name: "Gil", memberToken: "device-token", memberId: "m_1", inviteToken: "inv" });
    expect(loadSeat("p_gone")).toBeUndefined();
  });
});
