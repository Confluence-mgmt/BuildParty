import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GalleryPage, GamePage, PublishPage } from "../../party/src/components/GalleryPages";
import { PublishBlocked, type GalleryApi, type GameCard, type GamePage as Page, type Recipe } from "../../party/src/net/gallery";
import { Markdown } from "../../party/src/lib/markdown";
import { saveSeat } from "../../party/src/lib/seat";

const card = (slug: string, over: Partial<GameCard> = {}): GameCard => ({
  slug,
  title: slug === "glow-caves" ? "Glow Caves" : slug,
  pitch: "Light the caves together.",
  genre: "Platformer",
  tags: ["co-op"],
  contentLevel: "everyone",
  coverUrl: `/gallery-covers/${slug}/c1.png`,
  plays: 3,
  remixes: 1,
  fun: 4.5,
  makers: ["Ana", "Ben"],
  publishedAt: 1,
  ...over,
});

const page: Page = {
  ...card("glow-caves"),
  version: "bp-v2",
  versions: [
    { version: "bp-v2", at: 2, playUrl: "/gallery-files/glow-caves/k/bp-v2/index.html", current: true },
    { version: "bp-v1", at: 1, playUrl: "/gallery-files/glow-caves/k/bp-v1/index.html", current: false },
  ],
  playUrl: "/gallery-files/glow-caves/k/bp-v2/index.html",
  credits: [
    { gameId: "dark-caves", version: "bp-v4", title: "Dark Caves", authors: ["Cy"], status: "ok", url: "/gallery/dark-caves" },
    { gameId: "caves-zero", version: "v1", title: "Caves Zero", authors: ["Dee"], status: "removed" },
  ],
  downloadUrl: "/games/glow-caves/export?version=bp-v2",
  remixUrl: "/remix/glow-caves?version=bp-v2",
  canReport: true,
  canEdit: false,
};

const recipe: Recipe = {
  version: "bp-v2",
  gameSoul: "# Glow Caves\n\n**Pitch:** Light the caves.\n\n## Build\n\n- **Genre:** Platformer\n- <script>alert(1)</script>",
  styleBible: "# Style\n\n- #112233 night",
  lanes: [{ name: "Caves", focus: "levels", owner: "Ana", tasks: [{ title: "Torches light the cave", acceptance: ["glows"] }] }],
  planRevision: 2,
  planHistory: [],
  versions: [{ version: "bp-v1", date: "2026-12-17T10:00:00Z", message: "Build the caves" }],
  playtests: [{ version: 1, fun: 4.5, answers: 2 }],
  styleFrames: [{ name: "frame-1.png", url: "/gallery-files/glow-caves/k/style-frames/frame-1.png" }],
  assets: [{ file: "assets/generated/torch.png", kind: "sprite", provider: "placeholder", model: "shapes", license: "CC0" }],
  prompts: [{ name: "director.md", text: "Make the caves glow." }],
};

function api(over: Partial<GalleryApi> = {}): GalleryApi {
  return {
    list: vi.fn(async () => ({
      games: [
        card("glow-caves", { loved: 92, ratings: 12, friendsPlayed: 2, multiplayer: true, kit: "platformer" }),
        card("rocket-rally", { genre: "Racing", remixes: 0, fun: undefined, ratings: 3, kit: "racing", publishedAt: 2 }),
      ],
      total: 2,
      genres: ["Platformer", "Racing"],
    })),
    game: vi.fn(async () => page),
    recipe: vi.fn(async () => recipe),
    play: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
    mine: vi.fn(async () => ({
      checks: "stub",
      games: [
        {
          gameId: "glow-caves",
          suggested: { title: "Glow Caves", pitch: "Light the caves.", genre: "Platformer" },
          versions: [
            { version: "bp-v3", date: "2026-12-17T12:00:00Z", message: "Next", hasBuild: false },
            { version: "bp-v2", date: "2026-12-17T11:00:00Z", message: "Faster", hasBuild: true },
          ],
        },
      ],
    })),
    publish: vi.fn(async () => ({ url: "/gallery/glow-caves", game: page })),
    unpublish: vi.fn(async () => {}),
    setVisibility: vi.fn(async () => {}),
    ...over,
  };
}

function at(path: string, a: GalleryApi) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/gallery" element={<GalleryPage api={a} />} />
        <Route path="/gallery/:slug" element={<GamePage api={a} />} />
        <Route path="/me/publish" element={<PublishPage api={a} />} />
        <Route path="/account" element={<p>account page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("gallery", () => {
  beforeEach(() => localStorage.clear());

  it("UI-6: shelves of GameTiles over an All games grid; kit chips, sort and search go to the server", async () => {
    const a = api();
    at("/gallery", a);
    const grid = await screen.findByRole("list", { name: "Games" });
    const caves = within(grid).getByRole("link", { name: /^Glow Caves/ });
    expect(caves).toHaveAttribute("href", "/gallery/glow-caves");
    expect(caves).toHaveTextContent("by Ana, Ben");
    expect(caves).toHaveTextContent("92% loved");
    expect(caves).toHaveTextContent("2 friends played");
    expect(within(grid).getByRole("link", { name: /^rocket-rally/ })).not.toHaveTextContent("loved");
    // Shelves: friends first; New lists everything; Multiplayer and Remix-friendly only what fits.
    expect(within(screen.getByTestId("shelf-friends")).getAllByRole("listitem")).toHaveLength(1);
    expect(within(screen.getByTestId("shelf-new")).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByTestId("shelf-multiplayer")).getAllByRole("link")).toHaveLength(1);
    expect(within(screen.getByTestId("shelf-remix")).getByRole("link", { name: /^Glow Caves/ })).toBeInTheDocument();
    expect(a.list).toHaveBeenLastCalledWith({ sort: "new", genre: undefined, level: "everyone", q: undefined });

    await userEvent.click(within(screen.getByTestId("kit-filter")).getByRole("button", { name: "Racing" }));
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ kit: "racing" })));
    // A filter shows one grid, no shelves.
    expect(screen.queryByTestId("shelves")).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText(/Sort/), "remixes");
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "remixes" })));
    await userEvent.type(screen.getByLabelText("Search games"), "glow");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: "glow" })));
  });

  it("UI-6: a genre from an old link still filters and can be cleared", async () => {
    const a = api();
    at("/gallery?genre=Racing", a);
    await screen.findByRole("list", { name: "Games" });
    expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ genre: "Racing" }));
    await userEvent.click(screen.getByRole("button", { name: /Racing ✕/ }));
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ genre: undefined })));
  });

  it("the content level defaults to everyone and is remembered", async () => {
    const a = api();
    at("/gallery", a);
    await screen.findByRole("list", { name: "Games" });
    await userEvent.selectOptions(screen.getByLabelText(/Content/), "teen");
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith(expect.objectContaining({ level: "teen" })));
    expect(localStorage.getItem("buildparty.contentLevel")).toBe("teen");
  });
});

describe("game page", () => {
  beforeEach(() => localStorage.clear());

  it("Play runs the build in a sandboxed frame in place and counts a play", async () => {
    const a = api();
    at("/gallery/glow-caves?k=key1", a);
    await screen.findByRole("heading", { name: "Glow Caves" });
    expect(a.game).toHaveBeenCalledWith("glow-caves", { k: "key1", seat: undefined });
    await userEvent.click(screen.getByRole("button", { name: "▶ Play" }));
    const frame = screen.getByTitle("Glow Caves (playing)");
    expect(frame).toHaveAttribute("src", page.playUrl);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock allow-popups");
    expect(a.play).toHaveBeenCalledWith("glow-caves", { k: "key1", seat: undefined });
  });

  it("shows makers, the remix chain as chips (removed originals too), versions, Remix with friends, Download and Report", async () => {
    const a = api();
    at("/gallery/glow-caves", a);
    await screen.findByRole("heading", { name: "Glow Caves" });
    expect(screen.getByTestId("hero-makers")).toHaveTextContent("Ana, Ben");
    expect(screen.getByRole("tablist").querySelectorAll('[role="tab"]')).toHaveLength(3);
    await userEvent.click(screen.getByRole("tab", { name: "Credits" }));
    const credits = screen.getByRole("region", { name: "Credits" });
    expect(credits).toHaveTextContent("Ana, Ben");
    const chain = within(credits).getByRole("list", { name: "Remix chain" });
    const links = within(chain).getAllByRole("listitem");
    expect(within(chain).getByRole("link", { name: "Dark Caves" })).toHaveAttribute("href", "/gallery/dark-caves");
    expect(links[0]).toHaveTextContent("Remix of Dark Caves by Cy");
    expect(links[1]).toHaveTextContent("Remix of original removed");
    expect(within(links[1]!).queryByRole("link")).toBeNull();
    expect(screen.getByRole("link", { name: "Remix with friends" })).toHaveAttribute("href", "/remix/glow-caves?version=bp-v2");
    expect(screen.getByRole("link", { name: "Download project" })).toHaveAttribute("href", "/games/glow-caves/export?version=bp-v2");
    await userEvent.click(screen.getByRole("tab", { name: "About" }));
    await userEvent.click(screen.getAllByRole("button", { name: "Play this version" })[1]!);
    expect(screen.getByTitle("Glow Caves (playing)")).toHaveAttribute("src", page.versions[1]!.playUrl);
    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.type(screen.getByLabelText(/Anything to add/), "copies a brand");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(a.report).toHaveBeenCalledWith("glow-caves", "copyright", "copies a brand");
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks");
  });

  it("T-52b: the credits show the required CC-BY asset lines in full, CC0 thanks folded, and source rules", async () => {
    const assetCredits = {
      required: [{ id: "community/rocks/rock", line: '"rock" by Sam Painter, https://example.org/rock, CC-BY-4.0' }],
      thanks: [{ id: "kenney/tiny/barrel", line: '"barrel" by Kenney, https://kenney.nl/assets/tiny, CC0-1.0' }],
      sources: ["Assets from Poly Haven (polyhaven.com), CC0"],
    };
    at("/gallery/glow-caves", api({ game: vi.fn(async () => ({ ...page, assetCredits })) }));
    await screen.findByRole("heading", { name: "Glow Caves" });
    await userEvent.click(screen.getByRole("tab", { name: "Credits" }));
    const credits = screen.getByRole("region", { name: "Credits" });
    expect(within(credits).getByRole("list", { name: "Asset credits" })).toHaveTextContent('"rock" by Sam Painter, https://example.org/rock, CC-BY-4.0');
    expect(within(credits).getByText(/Thanks to the free assets in this game \(1\)/)).toBeInTheDocument();
    expect(within(credits).getByRole("list", { name: "Asset thanks", hidden: true })).toHaveTextContent("barrel");
    expect(credits).toHaveTextContent("Assets from Poly Haven");
  });

  it("no asset credits section when the game has no library assets", async () => {
    at("/gallery/glow-caves", api({ game: vi.fn(async () => ({ ...page, assetCredits: { required: [], thanks: [], sources: [] } })) }));
    await screen.findByRole("heading", { name: "Glow Caves" });
    expect(screen.queryByRole("list", { name: "Asset credits" })).toBeNull();
    expect(screen.queryByText("Assets")).toBeNull();
  });

  it("no Remix or Report buttons when the server has none", async () => {
    at("/gallery/glow-caves", api({ game: vi.fn(async () => ({ ...page, remixUrl: undefined, canReport: false })) }));
    await screen.findByRole("heading", { name: "Glow Caves" });
    expect(screen.queryByRole("link", { name: "Remix with friends" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
  });

  it("the Recipe tab renders the GameSoul as text (no markup), lanes with owners, frames, assets and prompts", async () => {
    at("/gallery/glow-caves", api());
    await screen.findByRole("heading", { name: "Glow Caves" });
    await userEvent.click(screen.getByRole("tab", { name: "Recipe" }));
    const soul = await screen.findByRole("region", { name: "GameSoul" });
    expect(soul).toHaveTextContent("Pitch: Light the caves.");
    expect(soul).toHaveTextContent("<script>alert(1)</script>");
    expect(soul.querySelector("script")).toBeNull();
    expect(screen.getByRole("region", { name: "Plan" })).toHaveTextContent("Ana directed this: levels");
    expect(screen.getByAltText("Style frame frame-1.png")).toHaveAttribute("src", recipe.styleFrames[0]!.url);
    expect(screen.getByRole("region", { name: "Assets" })).toHaveTextContent("placeholder (shapes) · CC0");
    expect(screen.getByRole("region", { name: "History" })).toHaveTextContent("Playtest of version 1: 2 answers, fun 4.5/5");
    expect(screen.getByRole("region", { name: "Key prompts" })).toHaveTextContent("director.md");
  });

  it("a guest of the making party sends their seat when the link names the party", async () => {
    saveSeat("p_1", { name: "Ben", memberToken: "mt" });
    const a = api();
    at("/gallery/glow-caves?party=p_1", a);
    await screen.findByRole("heading", { name: "Glow Caves" });
    expect(a.game).toHaveBeenCalledWith("glow-caves", { k: undefined, seat: { partyId: "p_1", token: "mt" } });
  });

  it("a missing or private game says so", async () => {
    const e = Object.assign(new Error("no such game"), { status: 404 });
    at("/gallery/nope", api({ game: vi.fn(async () => Promise.reject(e)) }));
    // T-43: the friendly "game hidden" page with one next step.
    expect(await screen.findByRole("heading", { name: "This game is hidden" })).toBeInTheDocument();
    expect(screen.getByText(/may be private/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse games" })).toHaveAttribute("href", "/gallery");
  });
});

describe("publish page", () => {
  beforeEach(() => localStorage.clear());

  it("asks to sign in when signed out", async () => {
    const e = Object.assign(new Error("sign in first"), { status: 401 });
    at("/me/publish", api({ mine: vi.fn(async () => Promise.reject(e)) }));
    expect(await screen.findByRole("link", { name: "Save my stuff or sign in" })).toHaveAttribute("href", "/account");
  });

  it("publishes a built version with title, pitch, tags, visibility, level and cover", async () => {
    const a = api();
    at("/me/publish", a);
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    const version = screen.getByLabelText("Version");
    expect(version).toHaveValue("bp-v2");
    expect(within(version).getByRole("option", { name: /bp-v3.*no build yet/ })).toBeDisabled();
    expect(screen.getByLabelText("Title")).toHaveValue("Glow Caves");
    await userEvent.clear(screen.getByLabelText("One-line pitch"));
    await userEvent.type(screen.getByLabelText("One-line pitch"), "Light it up.");
    await userEvent.type(screen.getByLabelText(/Tags/), "co-op, cozy");
    await userEvent.click(screen.getByLabelText(/Friends with the link/));
    await userEvent.click(screen.getByLabelText(/Make a new cover picture/));
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(a.publish).toHaveBeenCalledWith("glow-caves", {
      version: "bp-v2",
      title: "Glow Caves",
      pitch: "Light it up.",
      tags: ["co-op", "cozy"],
      visibility: "link",
      contentLevel: "everyone",
      cover: "generate",
    });
    expect(await screen.findByRole("link", { name: "Open the game page" })).toHaveAttribute("href", "/gallery/glow-caves");
  });

  it("shows what the publish checks want changed", async () => {
    const a = api({ publish: vi.fn(async () => Promise.reject(new PublishBlocked([{ field: "title", message: "Names a real game.", fix: "Pick your own name." }]))) });
    at("/me/publish?game=glow-caves", a);
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("title: Names a real game. Pick your own name.");
  });
});

describe("markdown", () => {
  it("renders headings, lists, bold and code as elements, never HTML", () => {
    const { container } = render(<Markdown text={"# T\n\nA **b** `c` <img src=x onerror=alert(1)>\n\n- one\n- two"} />);
    expect(container.querySelector("h2")).toHaveTextContent("T");
    expect(container.querySelector("strong")).toHaveTextContent("b");
    expect(container.querySelector("code")).toHaveTextContent("c");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelector("img")).toBeNull();
  });
});
