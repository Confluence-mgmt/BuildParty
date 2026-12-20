// T-43: landing page, first run in the lobby, share sheet, empty states, error pages.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostOnly } from "../../mock/demo";
import { HomePage, PROMPT, STARTER_EXAMPLES, TAGLINE } from "../../party/src/components/Landing";
import { KIT_CHIPS } from "../../party/src/components/home/kits";
import { ErrorPage, ErrorRoute } from "../../party/src/components/ErrorPage";
import { JoinPage } from "../../party/src/components/JoinPage";
import { ShareSheet } from "../../party/src/components/ShareSheet";
import { TOUR } from "../../party/src/components/Tour";
import { buddyGreeting } from "../../party/src/components/ChatPanel";
import { GalleryPage, GamePage } from "../../party/src/components/GalleryPages";
import { MyGamesPage } from "../../party/src/components/AccountPage";
import { ERROR_KINDS, HttpError, inviteErrorKind, isPartyFull } from "../../party/src/lib/errors";
import { qrPath } from "../../party/src/lib/qr";
import { inviteText } from "../../party/src/lib/share";
import { lastName, suggestName } from "../../party/src/lib/firstRun";
import { loadSeat } from "../../party/src/lib/seat";
import type { PartyApi } from "../../party/src/net/api";
import type { GalleryApi, GameCard } from "../../party/src/net/gallery";
import type { AccountApi } from "../../party/src/net/account";
import { renderParty } from "./fixtures";

const game = (slug: string, title: string): GameCard => ({
  slug,
  title,
  pitch: `${title} pitch.`,
  genre: "Arena",
  tags: [],
  contentLevel: "everyone",
  plays: 9,
  remixes: 0,
  makers: ["Ana"],
  publishedAt: 1,
});

function partyApi(over: Partial<PartyApi> = {}): PartyApi {
  return {
    createParty: vi.fn(async () => ({ partyId: "p7", hostToken: "h7", inviteToken: "inv7" })),
    resolveInvite: vi.fn(async () => ({ partyId: "p1", hostName: "Mike", members: 2 })),
    ...over,
  };
}

function home(api: PartyApi, gallery?: Pick<GalleryApi, "list">) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<HomePage api={api} gallery={gallery} />} />
        <Route path="/party/:id" element={<p>in the lobby</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("landing page", () => {
  beforeEach(() => localStorage.clear());

  it("says what it is in one line, with Start a party and Browse games", () => {
    home(partyApi());
    expect(screen.getByRole("heading", { level: 1, name: TAGLINE })).toBeInTheDocument();
    expect(TAGLINE).toBe("Make games with your friends and your AI buddies");
    expect(screen.getByRole("button", { name: "Start a party" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Browse games" })[0]).toHaveAttribute("href", "/gallery");
  });

  it("reaches a lobby in 2 taps with no typing", async () => {
    const api = partyApi();
    home(api);
    await userEvent.click(screen.getByRole("button", { name: "Start a party" })); // tap 1
    expect(screen.getByLabelText("Your name")).not.toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Open my lobby" })); // tap 2
    expect(await screen.findByText("in the lobby")).toBeInTheDocument();
    expect(api.createParty).toHaveBeenCalledWith(expect.stringMatching(/\S/), "everyone");
    expect(loadSeat("p7")).toMatchObject({ hostToken: "h7", inviteUrl: expect.stringMatching(/\/join\/inv7$/) });
    // The name is remembered for next time.
    expect(lastName()).toBe((api.createParty as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
  });

  it("UI-6: a 'Played by friends' strip of GameTiles, friends first, topped up with starter pitches on a new server", async () => {
    const list = vi.fn(async () => ({ games: [game("glow", "Glow Caves Live"), { ...game("met", "Met Friends"), plays: 1, friendsPlayed: 2 }], total: 2, genres: [] }));
    home(partyApi(), { list });
    const strip = within(screen.getByTestId("played-strip"));
    expect(await strip.findByRole("link", { name: /^Glow Caves Live/ })).toHaveAttribute("href", "/gallery/glow");
    const items = strip.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Met Friends");
    expect(items[0]).toHaveTextContent("2 friends played");
    expect(list).toHaveBeenCalledWith({ sort: "plays", level: "everyone" });
    const starter = strip.getByRole("link", { name: STARTER_EXAMPLES[0]!.title });
    expect(starter).toHaveAttribute("href", `/?pitch=${encodeURIComponent(STARTER_EXAMPLES[0]!.pitch)}`);
  });

  it("UI-10: a tile with no cover shows its kit's thumbnail; starter tiles too; the letter only with neither", async () => {
    const list = vi.fn(async () => ({ games: [{ ...game("cav", "Cave Run"), kit: "platformer" }, { ...game("cov", "Has Cover"), kit: "arena", coverUrl: "/covers/cov.jpg" }, game("odd", "No Kit")], total: 3, genres: [] }));
    home(partyApi(), { list });
    const strip = within(screen.getByTestId("played-strip"));
    const img = (name: RegExp) => strip.getByRole("link", { name }).querySelector("img")?.getAttribute("src");
    expect(await strip.findByRole("link", { name: /^Cave Run/ })).toBeInTheDocument();
    expect(img(/^Cave Run/)).toBe("/landing/kit-platformer.jpg");
    expect(img(/^Has Cover/)).toBe("/covers/cov.jpg");
    expect(img(/^No Kit/)).toBeUndefined();
    expect(strip.getByRole("link", { name: /^No Kit/ }).querySelector(".game-tile-letter")).not.toBeNull();
  });

  it("UI-10: on a new server the starter tiles show kit thumbnails, not big letters", async () => {
    home(partyApi(), { list: vi.fn(async () => ({ games: [], total: 0, genres: [] })) });
    const strip = within(screen.getByTestId("played-strip"));
    const starters = await strip.findAllByTestId("starter-tile");
    expect(starters).toHaveLength(3);
    for (const s of starters) {
      expect(s.querySelector("img")?.getAttribute("src")).toMatch(/^\/landing\/kit-/);
      expect(s.querySelector(".game-tile-letter")).toBeNull();
    }
  });

  it("UI-6: the prompt's pitch goes into the start sheet and the new seat (the lobby sends it to the buddy)", async () => {
    const api = partyApi();
    home(api);
    expect(screen.getByLabelText(PROMPT)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(PROMPT), "  Snail racing with jetpacks ");
    await userEvent.click(screen.getByRole("button", { name: "Start a party" }));
    expect(screen.getByTestId("start-pitch")).toHaveTextContent("Snail racing with jetpacks");
    await userEvent.click(screen.getByRole("button", { name: "Open my lobby" }));
    expect(await screen.findByText("in the lobby")).toBeInTheDocument();
    expect(loadSeat("p7")).toMatchObject({ hostToken: "h7", pitch: "Snail racing with jetpacks" });
  });

  it("UI-6: 6 kit chips with thumbnails fill the prompt; no pitch means no pitch in the seat", async () => {
    const api = partyApi();
    home(api);
    const chips = within(screen.getByRole("group", { name: "Start from a kit" })).getAllByRole("button");
    expect(chips).toHaveLength(6);
    for (const c of chips) expect(c.querySelector("img")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Puzzle" }));
    expect(screen.getByRole("button", { name: "Puzzle" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText(PROMPT)).toHaveValue(KIT_CHIPS.find((k) => k.id === "puzzle")!.pitch);
    await userEvent.clear(screen.getByLabelText(PROMPT));
    await userEvent.click(screen.getByRole("button", { name: "Start a party" }));
    expect(screen.queryByTestId("start-pitch")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open my lobby" }));
    await screen.findByText("in the lobby");
    expect(loadSeat("p7")?.pitch).toBeUndefined();
  });

  it("UI-6: the picture strip replaces the text steps, and the join-by-code slot is there for UI-2", () => {
    home(partyApi());
    const steps = within(screen.getByTestId("steps")).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([expect.stringMatching(/Ideate/), expect.stringMatching(/Realize/), expect.stringMatching(/Implement/)]);
    for (const s of steps) expect(s.querySelector("img")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "How it works" })).toBeNull();
    expect(screen.getByTestId("join-slot")).toBeInTheDocument();
  });

  it("a busy server gets the friendly page with Try again", async () => {
    home(partyApi({ createParty: vi.fn(async () => Promise.reject(new HttpError("too many parties", 429))) }));
    await userEvent.click(screen.getByRole("button", { name: "Start a party" }));
    await userEvent.click(screen.getByRole("button", { name: "Open my lobby" }));
    expect(await screen.findByRole("heading", { name: "We're a bit busy" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("heading", { level: 1, name: TAGLINE })).toBeInTheDocument();
  });

  it("suggests a friendly name", () => {
    expect(suggestName(() => 0)).toBe("Pixel Fox");
  });
});

describe("error pages", () => {
  it.each(ERROR_KINDS)("%s is friendly and has exactly one next step", (kind) => {
    render(
      <MemoryRouter initialEntries={[`/oops/${kind}`]}>
        <Routes>
          <Route path="/oops/:kind" element={<ErrorRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    const page = document.querySelector(`[data-error="${kind}"]`)!;
    expect(page).toBeTruthy();
    expect(within(page as HTMLElement).getByRole("heading", { level: 1 })).toBeInTheDocument();
    const actions = [...page.querySelectorAll("a, button")];
    expect(actions).toHaveLength(1);
  });

  it("an unknown kind falls back to not found", () => {
    render(
      <MemoryRouter initialEntries={["/oops/whatever"]}>
        <Routes>
          <Route path="/oops/:kind" element={<ErrorRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "This page wandered off" })).toBeInTheDocument();
  });

  it("server busy retries in place", async () => {
    const onRetry = vi.fn();
    render(
      <MemoryRouter>
        <ErrorPage kind="server-busy" onRetry={onRetry} />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("picks the page for each failure", () => {
    expect(inviteErrorKind(new HttpError("invite expired", 410))).toBe("invite-expired");
    expect(inviteErrorKind(new HttpError("unknown invite", 404))).toBe("invite-expired");
    expect(inviteErrorKind(new HttpError("slow down", 429))).toBe("server-busy");
    expect(inviteErrorKind(new TypeError("Failed to fetch"))).toBe("server-busy");
    expect(isPartyFull("party is full (6 people)")).toBe(true);
    expect(isPartyFull("bad token")).toBe(false);
  });
});

describe("join errors", () => {
  beforeEach(() => localStorage.clear());
  const join = (api: PartyApi) =>
    render(
      <MemoryRouter initialEntries={["/join/tok"]}>
        <Routes>
          <Route path="/join/:token" element={<JoinPage api={api} />} />
        </Routes>
      </MemoryRouter>,
    );

  it("a full party says so before asking for a name", async () => {
    join(partyApi({ resolveInvite: vi.fn(async () => ({ partyId: "p1", hostName: "Mike", members: 6, full: true })) }));
    expect(await screen.findByRole("heading", { name: "This party is full" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Your name")).toBeNull();
  });

  it("an unreachable server is 'busy', not 'expired'", async () => {
    join(partyApi({ resolveInvite: vi.fn(async () => Promise.reject(new HttpError("unavailable", 503))) }));
    expect(await screen.findByRole("heading", { name: "We're a bit busy" })).toBeInTheDocument();
  });
});

describe("lobby first run", () => {
  beforeEach(() => localStorage.clear());

  it("the buddy greets and explains the three steps in two sentences", () => {
    renderParty({ board: hostOnly(), layout: "desktop" });
    const greeting = screen.getByText(/your AI buddy for this party/);
    const text = greeting.textContent!;
    expect(text.split(/(?<=[.!?])\s+/).filter(Boolean)).toHaveLength(2);
    for (const step of ["ideate", "realize", "implement"]) expect(text).toContain(step);
    expect(buddyGreeting("Pip")).toContain("I'm Pip");
  });

  it("a 3-card tour can be stepped through, or skipped, and stays gone", async () => {
    const first = renderParty({ board: hostOnly(), layout: "phone" });
    const tour = () => screen.queryByRole("region", { name: TOUR[0].title }) ?? screen.queryByText(/Quick tour/)?.closest("section");
    expect(screen.getByRole("heading", { name: TOUR[0].title })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: TOUR[1].title })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    expect(tour()).toBeFalsy();
    first.unmount();
    renderParty({ board: hostOnly(), layout: "phone" });
    expect(screen.queryByText(/Quick tour/)).toBeNull();
  });

  it("the tour ends on its third card", async () => {
    renderParty({ board: hostOnly(), layout: "desktop" });
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: TOUR[2].title })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Skip tour" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Let's go" }));
    expect(screen.queryByText(/Quick tour/)).toBeNull();
  });

  it("a lone host is told to invite friends or go solo", async () => {
    const { send } = renderParty({ board: hostOnly(), layout: "desktop" });
    expect(screen.getByRole("heading", { name: "Just you so far" })).toBeInTheDocument();
    // UI-2: the solo button reads "Play solo?" (spec 4.2), found by its test id.
    expect(screen.getByTestId("start-phase")).toHaveTextContent("Play solo?");
    await userEvent.click(screen.getByTestId("start-phase"));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "start-phase", phase: "ideate" }));
  });

  it("no lone-host card once building has started", () => {
    const board = hostOnly();
    board.party.phase = "implement";
    renderParty({ board, layout: "desktop" });
    expect(screen.queryByRole("heading", { name: "Just you so far" })).toBeNull();
  });

  it("no lone-host card once a friend is in", () => {
    renderParty({ layout: "desktop" });
    expect(screen.queryByRole("heading", { name: "Just you so far" })).toBeNull();
  });

  it("an empty Board points at the buddy", async () => {
    renderParty({ board: hostOnly(), layout: "phone" });
    await userEvent.click(screen.getByTestId("tab-stage"));
    expect(screen.getByText(/No pitches yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tell my buddy an idea" }));
    expect(screen.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
  });
});

describe("share sheet", () => {
  beforeEach(() => localStorage.clear());

  it("copies the link and Discord-ready text with the pitch", async () => {
    const user = userEvent.setup();
    const board = hostOnly();
    board.cards.push({ id: "c1", kind: "pitch", authorId: board.party.hostId, title: "Glow Caves", oneLine: "Light the caves together.", votes: {}, createdAt: 1 } as never);
    render(<ShareSheet url="http://localhost/join/tok1" board={board} />);
    expect(screen.getByLabelText("Invite link")).toHaveValue("http://localhost/join/tok1");
    await user.click(screen.getByTestId("copy-link"));
    expect(await navigator.clipboard.readText()).toBe("http://localhost/join/tok1");
    await user.click(screen.getByRole("button", { name: "Copy for Discord" }));
    const text = await navigator.clipboard.readText();
    expect(text).toContain("**Glow Caves**: Light the caves together.");
    expect(text.split("\n").at(-1)).toBe("http://localhost/join/tok1");
    expect(screen.getByRole("button", { name: "Copied for Discord" })).toBeInTheDocument();
  });

  it("shows a QR code of the invite link", async () => {
    render(<ShareSheet url="http://localhost/join/tok1" />);
    // UI-2: the QR code shows beside the room code without a tap.
    const svg = screen.getByRole("img", { name: "QR code to join this party" });
    expect(svg.querySelector("path")!.getAttribute("d")).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
  });

  it("QR: a real code with a quiet zone (version from the length)", () => {
    const short = qrPath("http://localhost/join/tok1");
    expect(short.size).toBe(25 + 8); // version 2 at level M, plus 4 modules each side
    const long = qrPath(`https://buildparty.example/join/${"x".repeat(43)}`);
    expect(long.size).toBeGreaterThan(short.size);
  });

  it("pitch text cannot ping the server or break Discord formatting", () => {
    const t = inviteText({ url: "u", pitch: { title: "@everyone **win**", oneLine: "ping @here and <@123>" } });
    expect(t).not.toMatch(/@everyone|@here|<@123>/);
    expect(t).toContain("\\*\\*win\\*\\*");
  });

  it("T-26b: a host named @everyone and a masked-link pitch title render inert", () => {
    const t = inviteText({
      url: "https://buildparty.example/join/tok1",
      hostName: "@everyone <@&42>",
      pitch: { title: "[click](https://evil.example)", oneLine: "[Free Nitro](https://evil.example/nitro)\nhttps://evil.example" },
    });
    const [first, second, last] = t.split("\n");
    expect(t).not.toMatch(/@everyone|<@&42>/);
    expect(first).toContain("@\u200beveryone");
    expect(first).toContain("<@\u200b&42\\>");
    // No [text](url) left anywhere: brackets and parentheses are escaped.
    expect(t).not.toMatch(/(^|[^\\])\[[^\]]*(^|[^\\])\]\(/);
    expect(second).toContain("\\[click\\]\\(https://evil.example\\)");
    // A member's newline cannot add a line (a fake link line before the real invite).
    expect(t.split("\n")).toHaveLength(3);
    expect(last).toBe("https://buildparty.example/join/tok1");
  });

  it("invite text without a pitch asks for an idea", () => {
    const t = inviteText({ url: "u", hostName: "Mike" });
    expect(t).toContain("Mike is making a game");
    expect(t).toContain("Bring one idea");
  });
});

describe("empty states", () => {
  beforeEach(() => localStorage.clear());

  function galleryApi(over: Partial<GalleryApi> = {}): GalleryApi {
    return {
      list: vi.fn(async () => ({ games: [], total: 0, genres: ["Arena"], viewerLevel: "everyone" as const })),
      game: vi.fn(),
      recipe: vi.fn(),
      play: vi.fn(),
      report: vi.fn(),
      mine: vi.fn(),
      publish: vi.fn(),
      unpublish: vi.fn(),
      setVisibility: vi.fn(),
      ...over,
    } as GalleryApi;
  }
  const at = (url: string, el: React.ReactNode, path = "/gallery") =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={el} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it("an empty gallery filter offers to clear it", async () => {
    const api = galleryApi();
    at("/gallery?genre=Arena&q=zzz", <GalleryPage api={api} />);
    expect(await screen.findByText(/No games match "zzz"/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ genre: undefined, q: undefined })));
  });

  it("an empty gallery invites you to make the first game", async () => {
    at("/gallery", <GalleryPage api={galleryApi()} />);
    expect(await screen.findByText(/No public games yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Start a party" })[0]).toHaveAttribute("href", "/");
  });

  it("teen games ask first, then the server keeps the choice (guest confirm)", async () => {
    let level: "everyone" | "teen" = "everyone";
    const api = galleryApi({ list: vi.fn(async () => ({ games: [], total: 0, genres: [], viewerLevel: level })) });
    const setViewerLevel = vi.fn(async (l: "teen") => (level = l));
    at("/gallery", <GalleryPage api={api} levels={{ setViewerLevel } as never} />);
    await screen.findByText(/No public games yet/);
    await userEvent.selectOptions(screen.getByLabelText(/Content/), "teen");
    const gate = await screen.findByRole("region", { name: "Show teen games?" });
    await userEvent.click(within(gate).getByRole("button", { name: "Yes, show teen games" }));
    expect(setViewerLevel).toHaveBeenCalledWith("teen", true);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Show teen games?" })).toBeNull());
  });

  it("a game above your level asks before showing it", async () => {
    const e = Object.assign(new Error("rated mature"), { status: 403, gate: "level", contentLevel: "mature" });
    const game = vi.fn().mockRejectedValueOnce(e).mockResolvedValue({ ...galleryPage(), title: "Night Shift" });
    const setViewerLevel = vi.fn(async () => "mature" as const);
    at("/gallery/night", <GamePage api={galleryApi({ game })} levels={{ setViewerLevel } as never} />, "/gallery/:slug");
    await userEvent.click(await screen.findByRole("button", { name: "Yes, show mature games" }));
    expect(setViewerLevel).toHaveBeenCalledWith("mature", true);
    expect(await screen.findByRole("heading", { name: "Night Shift" })).toBeInTheDocument();
  });

  it("My games with none yet has one clear next step", async () => {
    const api = { me: vi.fn(async () => ({ account: { id: "a1" } })), games: vi.fn(async () => []) } as unknown as AccountApi;
    at("/me/games", <MyGamesPage api={api} />, "/me/games");
    expect(await screen.findByText(/No games yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Start a party" })[0]).toHaveAttribute("href", "/");
  });
});

function galleryPage(): Record<string, unknown> {
  return {
    ...game("night", "Night"),
    version: "bp-v1",
    versions: [],
    playUrl: "/x",
    credits: [],
    canReport: false,
    canEdit: false,
    visibility: "public",
  };
}

describe("level API body (T-31b guest confirm)", () => {
  it("sends confirm only when the viewer said yes to a higher level", async () => {
    const { httpSafetyApi } = await import("../../party/src/net/safety");
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/auth/me")) return new Response(JSON.stringify({ csrfToken: "c" }));
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ level: "teen" }));
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const api = httpSafetyApi("http://x");
      await api.setViewerLevel("teen", true);
      await api.setViewerLevel("everyone", true);
      await api.setViewerLevel("mature");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(bodies).toEqual([{ level: "teen", confirm: true }, { level: "everyone" }, { level: "mature" }]);
  });
});
