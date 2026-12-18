import { mkdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { noHorizontalScroll } from "./helpers";

// UI-6: the landing page, the gallery, a game page, the remix page, moderation
// and server health at phone (390x844) and desktop (1440x900): axe (WCAG 2.1
// AA, so 4.5:1 contrast), 48 px taps, nothing scrolls sideways at 360 px, and
// reduced motion stops the hero clip. BP_SCREENSHOTS=1 also writes the PR's
// screenshots to BP_SCREENSHOT_DIR (default screenshots/ui6). The mock party
// server has no gallery, safety or health routes, so the browser answers them
// with the servers' shapes.

const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } } as const;
const thumb = readFileSync(new URL("./fixtures/world-thumb.png", import.meta.url));
const coin = readFileSync(new URL("./fixtures/callout-coin.jpg", import.meta.url));

const now = Date.UTC(2026, 11, 18, 2, 0);
const card = (slug: string, title: string, pitch: string, genre: string, over: Record<string, unknown> = {}) => ({
  slug,
  title,
  pitch,
  genre,
  tags: [],
  contentLevel: "everyone",
  coverUrl: `/gallery-covers/${slug}/c.png`,
  plays: 40,
  remixes: 2,
  makers: ["Ana", "Ben"],
  publishedAt: now,
  ...over,
});
const GAMES = [
  card("crate-doors", "Crate Doors", "Push crates onto plates to open doors, but only together.", "Puzzle", { fun: 4.6, loved: 92, ratings: 12, friendsPlayed: 2, remixes: 5, multiplayer: true }),
  card("glow-caves", "Glow Caves", "Light up a cave together; the dark creeps back if you split up.", "Platformer", { fun: 4.1, loved: 81, ratings: 9, friendsPlayed: 1, multiplayer: true, makers: ["Cy"] }),
  card("robot-swarm", "Robot Swarm", "Hold off waves of robots, one upgrade each per round.", "Arena", { loved: 74, ratings: 6, multiplayer: true, makers: ["Dee", "Eve", "Fay"] }),
  card("moss-market", "Moss Market", "Trade glowing spores with friends at night.", "Open world", { plays: 3, remixes: 0, coverUrl: undefined, makers: ["Gus"] }),
  card("lava-run", "Lava Run", "Race your friends across sinking stones.", "Platformer", { plays: 12, remixes: 1, multiplayer: true, makers: ["Hal", "Ana"] }),
];

const page1 = {
  ...GAMES[0],
  version: "bp-v3",
  versions: [
    { version: "bp-v3", at: now, playUrl: "/gallery-files/crate-doors/k/bp-v3/index.html", current: true },
    { version: "bp-v2", at: now - 86400e3, playUrl: "/gallery-files/crate-doors/k/bp-v2/index.html", current: false },
  ],
  playUrl: "/gallery-files/crate-doors/k/bp-v3/index.html",
  credits: [
    { gameId: "crate-ice", version: "bp-v1", title: "Crate Quest on Ice", authors: ["Cy", "Dee"], status: "ok", url: "/gallery/crate-ice" },
    { gameId: "old", version: "bp-v1", title: "", authors: [], status: "removed" },
  ],
  remixUrl: "/remix/crate-doors?version=bp-v3",
  downloadUrl: "/api/gallery/crate-doors/download",
  canReport: true,
  canEdit: false,
  visibility: "public",
};

const recipe = {
  version: "bp-v3",
  gameSoul: "# Crate Doors\n\n**Genre:** Puzzle\n\n**Pitch:** Push crates onto plates to open doors, but only together.",
  styleBible: "Warm clay colours, chunky shapes, soft shadows.",
  lanes: [
    { name: "Crates", owner: "Ana", focus: "pushing feels heavy", tasks: [{ title: "Crates slide one tile", acceptance: [] }] },
    { name: "Doors", owner: "Ben", tasks: [{ title: "Plates open doors", acceptance: [] }] },
  ],
  planHistory: [],
  versions: [{ version: "bp-v3", date: "2026-12-18", message: "Doors stay open longer" }],
  playtests: [{ version: 3, fun: 4.6, answers: 12 }],
  styleFrames: [],
  assets: [],
  prompts: [],
};

const remixInfo = {
  gameId: "crate-doors",
  version: "bp-v3",
  title: "Crate Doors",
  pitch: "Push crates onto plates to open doors, but only together.",
  authors: ["Ana", "Ben"],
  chain: [
    { gameId: "crate-ice", version: "bp-v1", title: "Crate Quest on Ice", authors: ["Cy", "Dee"], status: "ok" },
    { authors: ["Eve"], status: "removed" },
  ],
  remixCount: 5,
  remixes: [{ gameId: "lava-crates", title: "Lava Crates", authors: ["Fay"], version: "bp-v1" }],
  blockers: [],
  hasWorld: true,
};

const queue = {
  threshold: 3,
  games: [
    {
      gameId: "spooky-bus",
      title: "Spooky Bus",
      ownerAccountIds: ["acc_7"],
      ownersBanned: [],
      state: "hidden",
      autoHidden: true,
      reporters: 3,
      reasons: { wrong_level: 2, other: 1 },
      reports: [
        { reason: "wrong_level", text: "Too scary for my little brother", at: now },
        { reason: "other", text: "", at: now },
      ],
    },
    { gameId: "copy-kart", title: "Copy Kart", ownerAccountIds: ["acc_9"], ownersBanned: [], state: "visible", autoHidden: false, reporters: 1, reasons: { copyright: 1 }, reports: [{ reason: "copyright", text: "Looks like a famous racing game", at: now }] },
  ],
};
const audit = {
  intact: true,
  entries: [
    { seq: 2, at: now, actor: "admin", action: "hide", targetKind: "game", targetId: "spooky-bus", note: "auto: 3 reporters" },
    { seq: 1, at: now - 3600e3, actor: "admin", action: "restore", targetKind: "game", targetId: "moss-market", note: "" },
  ],
};

const health = {
  ok: true,
  startedAt: 0,
  uptimeSeconds: 3 * 3600 + 25 * 60,
  node: "v22.23.5",
  version: "1.4.0",
  errorsTo: "logs",
  metrics: {
    parties: { stored: 12, loaded: 5, active: 3 },
    players: 9,
    members: 14,
    gameServers: { running: 2, byStatus: { running: 2, crashed: 1 } },
    tasks: { todo: 4, doing: 2, review: 1, done: 17, failed: 3 },
    gateFailures: { build: 2, playtest: 3, reviewer: 1 },
    spend: { lastHourUsd: 1.37, totalUsd: 24.5, lastHourByAgent: {} },
    reloads: { ok: 11, failed: 1, p50Seconds: 2, p95Seconds: 20 },
    http: { requests: 5230, errors: 2, p95Seconds: 0.05 },
    process: { rssBytes: 310 * 1024 * 1024, heapUsedBytes: 0, eventLoopP99Ms: 12.4 },
  },
  recentErrors: [{ at: now, source: "http", name: "Error", message: "kaput", reqId: "r_abc", partyId: null, route: "/parties/:id" }],
  disk: {
    at: 0,
    volume: { path: "/data", totalBytes: 10 * 1024 ** 3, freeBytes: 6 * 1024 ** 3, usedBytes: 4 * 1024 ** 3, usedRatio: 0.4 },
    folders: [{ name: "database", path: "/data/party.sqlite", bytes: 42 * 1024 * 1024, files: 3, partial: false, missing: false }],
  },
};

async function fixtures(page: Page) {
  await page.route(/\/api\/gallery(\?|$)/, (r) => r.fulfill({ json: { games: GAMES, total: GAMES.length, genres: ["Arena", "Open world", "Platformer", "Puzzle"], viewerLevel: "everyone" } }));
  await page.route(/\/api\/gallery\/crate-doors(\?|$)/, (r) => r.fulfill({ json: { game: page1 } }));
  await page.route(/\/api\/gallery\/crate-doors\/recipe/, (r) => r.fulfill({ json: { recipe } }));
  await page.route(/\/gallery-covers\//, (r) => r.fulfill({ body: r.request().url().includes("glow") ? coin : thumb, contentType: r.request().url().includes("glow") ? "image/jpeg" : "image/png" }));
  await page.route(/\/games\/crate-doors\/remix-info/, (r) => r.fulfill({ json: remixInfo }));
  await page.route(/\/auth\/me$/, (r) => r.fulfill({ json: { account: { id: "a1", displayName: "Mike" }, csrfToken: "c", providers: [] } }));
  await page.route(/\/safety\/admin\/queue/, (r) => r.fulfill({ json: queue }));
  await page.route(/\/safety\/admin\/audit/, (r) => r.fulfill({ json: audit }));
  await page.route(/\/api\/admin\/health/, (r) => r.fulfill({ json: health }));
}

const SCREENS: [string, string][] = [
  ["landing", "/"],
  ["gallery", "/gallery"],
  ["game", "/gallery/crate-doors"],
  ["remix", "/remix/crate-doors"],
  ["admin", "/admin"],
  ["health", "/admin/health"],
];

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const summary = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 5).join(" | ")}`);
  expect(summary, "axe violations").toEqual([]);
}

/** Every visible control on the page (bar the legal footer's text links) is at least 48 px tall; a radio counts by its label. */
async function tapsAtLeast48(page: Page) {
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("#root > :not(footer) :is(button, [role=tab], input:not([type=radio]):not([type=checkbox]), label.mode, select, textarea, a.button, .game-tile, .kit-chip)"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 47.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
    }
    return out;
  });
  expect(small, "taps under 48 px").toEqual([]);
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`UI-6 screens on ${size}: axe clean, 48 px taps, no sideways scroll`, async ({ browser }) => {
    const phone = size === "phone";
    const ctx = await browser.newContext({ viewport, reducedMotion: "reduce", ...(phone ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage();
    await fixtures(page);
    for (const [name, path] of SCREENS) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await axeClean(page);
      await tapsAtLeast48(page);
      if (phone) {
        await page.setViewportSize({ width: 360, height: 800 });
        await noHorizontalScroll(page);
        await page.setViewportSize(viewport);
      }
      if (process.env.BP_SCREENSHOTS) {
        const out = process.env.BP_SCREENSHOT_DIR ?? "screenshots/ui6";
        mkdirSync(out, { recursive: true });
        await page.screenshot({ path: `${out}/${size}-${name}.png`, fullPage: true });
      }
    }
    await ctx.close();
  });
}

test("UI-6: the hero clip loops muted with a poster, and reduced motion shows the still only", async ({ browser }) => {
  const moving = await (await browser.newContext()).newPage();
  await fixtures(moving);
  await moving.goto("/");
  const clip = moving.getByTestId("hero-clip");
  await expect(clip).toHaveAttribute("poster", "/landing/hero-world-poster.jpg");
  expect(await clip.evaluate((v: HTMLVideoElement) => ({ muted: v.muted, loop: v.loop, inline: v.playsInline }))).toEqual({ muted: true, loop: true, inline: true });
  const still = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
  await fixtures(still);
  await still.goto("/");
  await expect(still.getByTestId("hero-poster")).toBeVisible();
  await expect(still.locator("video")).toHaveCount(0);
});

test("UI-6: gallery shelves and a game page's Credits tab on a phone", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: SIZES.phone, hasTouch: true, isMobile: true })).newPage();
  await fixtures(page);
  await page.goto("/gallery");
  for (const s of ["friends", "new", "multiplayer", "remix"]) await expect(page.getByTestId(`shelf-${s}`)).toBeVisible();
  await expect(page.getByTestId("shelf-friends").getByRole("link")).toHaveCount(2);
  await page.getByTestId("game-grid").getByRole("link", { name: /Crate Doors/ }).click();
  await expect(page.getByRole("heading", { name: "Crate Doors", level: 1 })).toBeVisible();
  await expect(page.getByTestId("remix-with-friends")).toHaveAttribute("href", "/remix/crate-doors?version=bp-v3");
  await page.getByTestId("tab-credits").click();
  await expect(page.getByTestId("credits").getByRole("listitem").first()).toContainText("Remix of Crate Quest on Ice by Cy, Dee");
});
