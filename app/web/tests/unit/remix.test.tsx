import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { RemixPage } from "../../party/src/components/RemixPage";
import { PartyScreen } from "../../party/src/components/PartyScreen";
import type { RemixApi, RemixInfo } from "../../party/src/net/remix";
import { demoBoard, viewFor } from "./fixtures";

const info: RemixInfo = {
  gameId: "lava-crates",
  version: "bp-v1",
  title: "Lava Crates",
  pitch: "Push crates over lava before they melt",
  authors: ["Eve"],
  chain: [
    { gameId: "crate-ice", version: "bp-v1", title: "Crate Quest on Ice", authors: ["Cy", "Dee"], status: "ok" },
    { authors: ["Ana", "Ben"], status: "removed" },
  ],
  remixCount: 3,
  remixes: [{ gameId: "lava-2", title: "Lava Party", authors: ["Fay"], version: "bp-v2" }],
  blockers: [],
  hasWorld: true,
};

function fakeApi(over: Partial<RemixApi> = {}, i: RemixInfo = info): RemixApi {
  return {
    info: vi.fn(async () => i),
    remix: vi.fn(async () => ({ partyId: "p_new", hostToken: "h", inviteToken: "inv", gameId: "lava-crates-remix" })),
    forParty: vi.fn(async () => undefined),
    ...over,
  };
}

function show(api: RemixApi, path = "/remix/lava-crates") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/remix/:gameId" element={<RemixPage api={api} />} />
        <Route path="/party/:id" element={<p>Lobby of party</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Remix page", () => {
  it("shows the game, its makers and the credit chain; a removed original has no title or link", async () => {
    show(fakeApi());
    expect(await screen.findByRole("heading", { name: "Lava Crates" })).toBeInTheDocument();
    expect(screen.getByText("Made by Eve")).toBeInTheDocument();
    const chain = within(screen.getByRole("list", { name: "Credit chain" })).getAllByRole("listitem");
    expect(chain[0]).toHaveTextContent("Remix of Crate Quest on Ice by Cy, Dee");
    expect(within(chain[0]!).getByRole("link", { name: "Crate Quest on Ice" })).toHaveAttribute("href", "/remix/crate-ice");
    expect(chain[1]).toHaveTextContent("which remixed a game by Ana, Ben (original removed)");
    expect(within(chain[1]!).queryByRole("link")).toBeNull();
  });

  it("the Remixes tab lists public remixes with the total count", async () => {
    show(fakeApi());
    await userEvent.click(await screen.findByRole("tab", { name: "Remixes (3)" }));
    const list = screen.getByRole("tabpanel", { name: "Remixes" });
    expect(within(list).getByRole("link", { name: "Lava Party" })).toHaveAttribute("href", "/remix/lava-2");
  });

  it("Remix from their world starts a party and opens its lobby with the host's seat", async () => {
    const api = fakeApi();
    show(api, "/remix/lava-crates?version=bp-v1");
    await userEvent.type(await screen.findByLabelText("Your name"), "Gus");
    await userEvent.click(screen.getByRole("radio", { name: /Start from their world/ }));
    await userEvent.click(screen.getByRole("radio", { name: /One leader/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remix" }));
    expect(await screen.findByText("Lobby of party")).toBeInTheDocument();
    expect(api.remix).toHaveBeenCalledWith("lava-crates", { hostName: "Gus", mode: "leader", start: "world", version: "bp-v1" });
    expect(JSON.parse(localStorage.getItem("buildparty.seat.p_new")!)).toMatchObject({ name: "Gus", hostToken: "h" });
  });

  it("no saved world: only start fresh", async () => {
    show(fakeApi({}, { ...info, hasWorld: false }));
    expect(await screen.findByRole("radio", { name: /Start from their world/ })).toBeDisabled();
    expect(screen.getByText(/start fresh only/)).toBeInTheDocument();
  });

  it("a license block explains why and offers no Remix button", async () => {
    const blocked = "This game can't be remixed: assets/statue.png uses a Creative Commons NoDerivatives (ND) license, which doesn't allow changed copies.";
    show(fakeApi({}, { ...info, blockers: [{ file: "assets/statue.png", license: "CC BY-ND", reason: "x" }], blocked }));
    expect(await screen.findByRole("alert")).toHaveTextContent(blocked);
    expect(screen.queryByRole("button", { name: "Remix" })).toBeNull();
  });

  it("an unpublished game says so", async () => {
    show(fakeApi({ info: vi.fn(async () => Promise.reject(new Error("this game isn't published"))) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("this game isn't published");
  });
});

function lobby() {
  const b = demoBoard();
  return { ...b, party: { ...b.party, phase: "lobby" as const } };
}

describe("Lobby banner", () => {
  it("a remix party shows the original's pitch in the lobby", async () => {
    const api = fakeApi({
      forParty: vi.fn(async () => ({
        gameId: "crate-quest-remix",
        original: { gameId: "crate-quest", version: "bp-v1", title: "Crate Quest", authors: ["Ana", "Ben"], status: "ok" as const, pitch: "Push crates onto plates" },
        chain: [],
      })),
    });
    render(<PartyScreen view={viewFor(lobby(), "m1")} send={vi.fn()} layout="desktop" remix={api} />);
    const banner = await screen.findByRole("region", { name: "Remixing" });
    expect(banner).toHaveTextContent("Remixing Crate Quest by Ana, Ben");
    expect(banner).toHaveTextContent("Push crates onto plates");
  });

  it("no banner for a party that isn't remixing", async () => {
    const api = fakeApi();
    render(<PartyScreen view={viewFor(lobby(), "m1")} send={vi.fn()} layout="phone" remix={api} />);
    await vi.waitFor(() => expect(api.forParty).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Remixing" })).toBeNull();
  });

  it("gone once the party is past ideate", () => {
    const api = fakeApi();
    render(<PartyScreen view={viewFor(demoBoard(), "m1")} send={vi.fn()} layout="desktop" remix={api} />);
    expect(api.forParty).not.toHaveBeenCalled();
  });
});
