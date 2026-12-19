// T-38: a Roblox game in the party page: the target badge, the download card
// with the 3-step guide, publish only with the key, no live-world controls.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { GamePage } from "../../party/src/components/GalleryPages";
import type { GalleryApi, GamePage as Page } from "../../party/src/net/gallery";
import type { Session } from "@buildparty/protocol";
import { demoBoard, renderParty } from "./fixtures";

function playBoard() {
  const b = demoBoard();
  b.party.phase = "play";
  b.party.gameSlug = "sky-hop";
  return b;
}

const built: Session = {
  stage: "built",
  engine: "roblox",
  build: {
    status: "done",
    playUrl: "/play/sky-hop/",
    engine: "roblox",
    download: { url: "/play/sky-hop/sky-hop.rbxl", file: "sky-hop.rbxl" },
    publish: { on: false, reason: "Publishing to Roblox turns on once the host's Roblox key is added (missing ROBLOX_API_KEY)." },
  },
};

describe("T-38 Roblox game", () => {
  it("shows the Roblox badge, the .rbxl download, the 3-step guide and publish off", () => {
    renderParty({ board: playBoard(), view: { session: built } });
    const banner = screen.getByRole("banner", { name: "Phase" });
    expect(within(banner).getByTestId("target-badge")).toHaveTextContent("Roblox");
    expect(within(banner).getByRole("link", { name: "Get the Roblox game" })).toBeInTheDocument();
    const card = screen.getByTestId("roblox-build");
    const dl = within(card).getByTestId("roblox-download");
    expect(dl).toHaveTextContent("Download sky-hop.rbxl");
    expect(dl.getAttribute("href")).toMatch(/\/play\/sky-hop\/sky-hop\.rbxl$/);
    expect(within(card).getAllByRole("listitem")).toHaveLength(3);
    expect(within(card).getByText(/Roblox Studio/, { selector: "li" })).toBeInTheDocument();
    expect(within(card).getByTestId("roblox-publish")).toHaveTextContent(/turns on once the host's Roblox key/);
  });

  it("with the key, the host gets Publish to Roblox and it sends publish-roblox", () => {
    const board = playBoard();
    const on = { ...built, build: { ...built.build!, publish: { on: true, reason: "Publishing to Roblox is on." } } };
    const { send } = renderParty({ board, me: board.party.hostId, view: { session: on } });
    expect(screen.getByTestId("roblox-publish")).toHaveTextContent("Publishing to Roblox is on");
    fireEvent.click(screen.getByRole("button", { name: "Publish to Roblox" }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "publish-roblox", confirm: true }));
  });

  it("only the host sees the button; it is off without the key, busy while publishing, and links the place after", () => {
    const board = playBoard();
    const guest = board.members.find((m) => m.id !== board.party.hostId)!.id;
    const on = { ...built, build: { ...built.build!, publish: { on: true, reason: "on" } } };
    const a = renderParty({ board, me: guest, view: { session: on } });
    expect(screen.queryByTestId("roblox-publish-button")).toBeNull();
    a.unmount();
    const b = renderParty({ board, me: board.party.hostId, view: { session: built } });
    expect(screen.queryByTestId("roblox-publish-button")).toBeNull();
    b.update({ view: { session: { ...built, build: { ...built.build!, publish: { on: true, reason: "on", busy: true } } } } });
    expect(screen.getByTestId("roblox-publish-button")).toBeDisabled();
    expect(screen.getByTestId("roblox-publish-button")).toHaveTextContent("Publishing");
    const done = { on: true, reason: "Published version 3 to Roblox.", url: "https://www.roblox.com/games/123", version: 3 };
    b.update({ view: { session: { ...built, build: { ...built.build!, publish: done } } } });
    expect(screen.getByTestId("roblox-publish")).toHaveTextContent("Published version 3");
    expect(screen.getByTestId("roblox-place-link").getAttribute("href")).toBe("https://www.roblox.com/games/123");
  });

  it("hides the live-world controls for a Roblox game", () => {
    renderParty({ board: playBoard(), view: { session: built } });
    expect(screen.queryByRole("region", { name: "Game world" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Join world" })).toBeNull();
  });

  it("a Godot game is unchanged: no badge, no Roblox card, Join world stays", () => {
    renderParty({ board: playBoard(), view: { session: { stage: "built", build: { status: "done", playUrl: "/play/sky-hop/" } } } });
    expect(screen.queryByTestId("target-badge")).toBeNull();
    expect(screen.queryByTestId("roblox-build")).toBeNull();
    expect(screen.getByRole("region", { name: "Game world" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Play the game" })).toBeInTheDocument();
  });
});

describe("T-38 gallery engine", () => {
  const page = (engine?: "roblox" | "godot"): Page => ({
    slug: "sky-hop", title: "Sky Hop", pitch: "Hop up the islands", tags: [], contentLevel: "everyone", plays: 1, remixes: 0, makers: ["Ana"], publishedAt: 1,
    version: "bp-v1", versions: [], playUrl: "/gallery-files/sky-hop/k/bp-v1/index.html", credits: [], downloadUrl: "/games/sky-hop/export?version=bp-v1",
    canReport: false, canEdit: false, ...(engine ? { engine } : {}),
  });
  const show = (p: Page) =>
    render(
      <MemoryRouter initialEntries={["/gallery/sky-hop"]}>
        <Routes>
          <Route path="/gallery/:slug" element={<GamePage api={{ game: vi.fn(async () => p) } as unknown as GalleryApi} />} />
        </Routes>
      </MemoryRouter>,
    );

  it("a Roblox game's page names the engine and the .rbxl in the download", async () => {
    show(page("roblox"));
    expect(await screen.findByTestId("engine-tag")).toHaveTextContent("Roblox");
    expect(screen.getByRole("link", { name: "Download project and .rbxl" })).toHaveAttribute("href", "/games/sky-hop/export?version=bp-v1");
  });

  it("an older page with no engine is a Godot game", async () => {
    show(page());
    expect(await screen.findByTestId("engine-tag")).toHaveTextContent("Godot");
    expect(screen.getByRole("link", { name: "Download project" })).toBeInTheDocument();
  });
});
