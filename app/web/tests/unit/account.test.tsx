import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountPage, MyGamesPage } from "../../party/src/components/AccountPage";
import type { Account, AccountApi, MyGame } from "../../party/src/net/account";
import { loadSeat, saveSeat } from "../../party/src/lib/seat";
import { localSeats } from "../../party/src/lib/seats";

const gil: Account = { id: "a_1", displayName: "Gil", avatarUrl: "/auth/avatar/a_1.svg", isAdmin: false, passkeys: 1, linked: [] };

function api(over: Partial<AccountApi> = {}, signedIn = false): AccountApi {
  return {
    me: vi.fn(async () => ({ account: signedIn ? gil : null, providers: [{ id: "passkey", label: "Passkey" }] })),
    createAccount: vi.fn(async () => ({ account: gil })),
    signIn: vi.fn(async () => gil),
    addDevice: vi.fn(async () => ({ ...gil, passkeys: 2 })),
    signOut: vi.fn(async () => {}),
    claim: vi.fn(async () => ({ linked: [], already: [], refused: [] })),
    games: vi.fn(async () => []),
    continueGame: vi.fn(async (partyId: string) => ({ partyId, memberId: "m_9", memberToken: "fresh-token" })),
    providerUrl: (id: string) => `/auth/oauth/${id}/start`,
    ...over,
  };
}

function at(path: string, a: AccountApi) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/account" element={<AccountPage api={a} />} />
        <Route path="/me/games" element={<MyGamesPage api={a} />} />
        <Route path="/party/:id" element={<p>in the party</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("local seats", () => {
  beforeEach(() => localStorage.clear());
  it("lists every party seat in this browser, member token first", () => {
    saveSeat("p1", { name: "Gil", hostToken: "h1", memberToken: "m1" });
    saveSeat("p2", { name: "Gil", hostToken: "h2" });
    saveSeat("p3", { name: "Gil", inviteToken: "i3" });
    localStorage.setItem("other", "x");
    const { seats } = localSeats();
    expect(seats).toEqual(expect.arrayContaining([{ partyId: "p1", memberToken: "m1" }, { partyId: "p2", hostToken: "h2" }]));
    expect(seats).toHaveLength(2);
  });
});

describe("Save my stuff", () => {
  beforeEach(() => localStorage.clear());

  it("makes a passkey account with the seat's name and brings this browser's parties", async () => {
    saveSeat("p1", { name: "Gil", memberToken: "m1" });
    const a = api();
    at("/account", a);
    expect(await screen.findByRole("heading", { name: "Save my stuff" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toHaveValue("Gil");
    expect(screen.getByText(/Brings along 1 party/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save my stuff" }));
    await waitFor(() => expect(a.createAccount).toHaveBeenCalledWith("Gil", [{ partyId: "p1", memberToken: "m1" }]));
  });

  it("offers a passkey sign-in, and Discord only when the server lists it", async () => {
    at("/account", api());
    expect(await screen.findByRole("button", { name: /sign in with a passkey/ })).toBeInTheDocument();
    expect(screen.queryByText(/Continue with Discord/)).toBeNull();
    const withDiscord = api({ me: vi.fn(async () => ({ account: null, providers: [{ id: "passkey", label: "Passkey" }, { id: "discord", label: "Discord" }] })) });
    at("/account", withDiscord);
    expect(await screen.findByRole("link", { name: "Continue with Discord" })).toHaveAttribute("href", "/auth/oauth/discord/start");
  });

  it("a cancelled passkey sheet says so in plain words", async () => {
    at("/account", api({ signIn: vi.fn(async () => Promise.reject(new Error("NotAllowedError: The operation either timed out or was not allowed."))) }));
    await userEvent.click(await screen.findByRole("button", { name: /sign in with a passkey/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The passkey step was cancelled.");
  });

  it("signed in: add a device and sign out", async () => {
    const a = api({}, true);
    at("/account", a);
    expect(await screen.findByRole("heading", { name: "Your account" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add a device" }));
    expect(await screen.findByText("2 passkeys")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Save my stuff" })).toBeInTheDocument();
  });
});

describe("My games: continue here", () => {
  beforeEach(() => localStorage.clear());
  it("a browser already seated in the party goes straight in without a new token", async () => {
    saveSeat("p1", { name: "Gil", memberToken: "mine", memberId: "m_1" });
    const a = api({ games: vi.fn(async () => [{ partyId: "p1", title: "Hana's party", phase: "ideate", role: "member" as const, memberId: "m_1", memberName: "Gil", members: 2, lastPlayedAt: Date.now() }]) }, true);
    at("/me/games", a);
    await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("in the party")).toBeInTheDocument();
    expect(a.continueGame).not.toHaveBeenCalled();
    expect(loadSeat("p1")?.memberToken).toBe("mine");
  });
});

describe("My games: stale seat", () => {
  beforeEach(() => localStorage.clear());
  it("a seat for another member gets a fresh token instead of going in as the wrong person", async () => {
    saveSeat("p1", { name: "Old", memberToken: "someone-else", memberId: "m_other" });
    const a = api({ games: vi.fn(async () => [{ partyId: "p1", title: "T", phase: "ideate", role: "member" as const, memberId: "m_9", memberName: "Gil", members: 2, lastPlayedAt: Date.now() }]) }, true);
    at("/me/games", a);
    await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("in the party")).toBeInTheDocument();
    expect(a.continueGame).toHaveBeenCalledWith("p1");
    expect(loadSeat("p1")?.memberToken).toBe("fresh-token");
  });
});

describe("My games", () => {
  beforeEach(() => localStorage.clear());
  const games: MyGame[] = [
    { partyId: "p2", title: "Glow garden", phase: "implement", role: "host", memberId: "m_1", memberName: "Gil", members: 3, lastPlayedAt: Date.now() - 3 * 3600_000, gameSlug: "glow-garden", playUrl: "/play/glow-garden/" },
    { partyId: "p1", title: "Hana's party", phase: "ideate", role: "member", memberId: "m_9", memberName: "Gil", members: 2, lastPlayedAt: Date.now() - 2 * 86400_000 },
  ];

  it("asks a signed-out person to save their stuff", async () => {
    at("/me/games", api());
    expect(await screen.findByRole("link", { name: "Save my stuff or sign in" })).toBeInTheDocument();
  });

  it("lists hosted and joined games with last played, and never claims local seats by itself", async () => {
    saveSeat("p9", { name: "Gil", memberToken: "m9" });
    const a = api({ games: vi.fn(async () => games) }, true);
    at("/me/games", a);
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["Glow garden", "Hana's party"]);
    expect(rows[0]).toHaveTextContent("You host");
    expect(rows[0]).toHaveTextContent("3 h ago");
    expect(rows[1]).toHaveTextContent("Joined as Gil");
    expect(rows[1]).toHaveTextContent("2 days ago");
    expect(screen.getByRole("link", { name: "Play" })).toHaveAttribute("href", "/play/glow-garden/");
    expect(a.claim).not.toHaveBeenCalled();
  });

  it("Continue saves a fresh seat and opens the party", async () => {
    saveSeat("p1", { name: "Gil", inviteUrl: "http://x/join/i", reconnectionToken: "stale" });
    const a = api({ games: vi.fn(async () => games) }, true);
    at("/me/games", a);
    const buttons = await screen.findAllByRole("button", { name: "Continue" });
    await userEvent.click(buttons[1]!);
    expect(await screen.findByText("in the party")).toBeInTheDocument();
    expect(a.continueGame).toHaveBeenCalledWith("p1");
    expect(loadSeat("p1")).toEqual({ name: "Gil", inviteUrl: "http://x/join/i", memberToken: "fresh-token", memberId: "m_9" });
  });
});
