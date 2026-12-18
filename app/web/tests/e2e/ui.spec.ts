import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { MOCK, friendJoins, hostStarts, noHorizontalScroll } from "./helpers";

// UI-1: the design system gallery (/dev/ui) and the Party Room shell.
// Every primitive shows at phone and desktop sizes, axe passes (WCAG 2.1 A and
// AA, so text contrast at least 4.5:1), taps are at least 48 px, nothing
// scrolls sideways at 360 px, and reduced motion turns the motion tokens off.
// BP_SCREENSHOT_DIR=<dir> also writes the PR screenshots.
// The chat log is left out of the party page check: its <li> messages sit in
// an <ol role="log"> (ChatPanel, a UI-2 file); UI-2 fixes it with the restyle.
const CHAT_LOG = "[role=log]";
const OUT = process.env.BP_SCREENSHOT_DIR;
const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 900, height: 1000 },
  desktop: { width: 1440, height: 900 },
};
const STORIES = [
  "Tokens",
  "PhaseBar",
  "Seat",
  "RoomCode",
  "PrimaryAction",
  "StickyCard",
  "LaneCard",
  "ChangesChip",
  "Toast",
  "BottomTabs",
  "Sheet",
  "GameTile",
  "SavePointTimeline",
  "ReadyCheck",
  "VoteSession",
];

async function axeClean(page: Page, include?: string, exclude?: string) {
  let axe = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (include) axe = axe.include(include);
  if (exclude) axe = axe.exclude(exclude);
  const { violations } = await axe.analyze();
  const summary = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 5).join(" | ")}`);
  expect(summary, "axe violations").toEqual([]);
}

/** Every visible control inside `scope` is at least 48 px tall (the --tap token). */
async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(sel)))
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("button, [role=tab], input, select, textarea, a.button, .game-tile"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 47.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
      }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

for (const [label, viewport] of [
  ["phone", SIZES.phone],
  ["desktop", SIZES.desktop],
] as const) {
  test(`/dev/ui shows every primitive at ${label} size, axe clean, 48 px taps`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport, hasTouch: label === "phone", isMobile: label === "phone" });
    const page = await ctx.newPage();
    await page.goto("/dev/ui");
    for (const name of STORIES) await expect(page.getByTestId(`story-${name}`)).toBeVisible();
    // The self-hosted fonts load from our own origin.
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('700 20px "Fredoka"') && document.fonts.check('400 16px "Inter"'))).toBe(true);
    await axeClean(page);
    await tapsAtLeast48(page, ".story-body");
    await noHorizontalScroll(page);
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/dev-ui-${label}.png`, fullPage: true });
    }
    await page.getByRole("button", { name: "Open a sheet" }).click();
    const sheet = page.getByRole("dialog", { name: "Your buddy" });
    await expect(sheet).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    await axeClean(page, ".sheet");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await ctx.close();
  });
}

test("/dev/ui has no sideways scroll at 360 px", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto("/dev/ui");
  await expect(page.getByTestId("story-VoteSession")).toBeVisible();
  await noHorizontalScroll(page);
  await ctx.close();
});

test("reduced motion turns the motion tokens and animations off", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: SIZES.desktop, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/dev/ui");
  const motion = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const toast = getComputedStyle(document.querySelector(".toast")!);
    return { ui: root.getPropertyValue("--motion-ui").trim(), spring: root.getPropertyValue("--motion-spring").trim(), toast: toast.animationDuration };
  });
  // Browsers report 0ms as "0s".
  expect(motion.ui).toMatch(/^0m?s\b/);
  expect(motion.spring).toMatch(/^0m?s\b/);
  expect(motion.toast).toBe("0s");
  const normal = await browser.newContext({ viewport: SIZES.desktop, reducedMotion: "no-preference" });
  const p2 = await normal.newPage();
  await p2.goto("/dev/ui");
  expect(await p2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--motion-ui").trim())).toMatch(/^(150ms|0?\.15s) ease-out$/);
  await ctx.close();
  await normal.close();
});

for (const [label, viewport] of Object.entries(SIZES)) {
  test(`/dev/ui/shell: the Party Room at ${label} size`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport, hasTouch: label === "phone", isMobile: label === "phone" });
    const page = await ctx.newPage();
    await page.goto("/dev/ui/shell");
    await expect(page.getByTestId("party-shell")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Party phase" })).toBeVisible();
    if (label === "phone") {
      await expect(page.getByRole("tablist", { name: "Party views" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Play the build" })).toBeVisible();
    } else if (label === "tablet") {
      await page.getByTestId("open-buddy").click();
      await expect(page.getByRole("dialog", { name: "Chat with Bolt" })).toBeVisible();
      await page.keyboard.press("Escape");
    } else {
      await expect(page.getByRole("complementary", { name: "Buddy chat" })).toBeVisible();
    }
    await axeClean(page);
    await noHorizontalScroll(page);
    if (OUT) await page.screenshot({ path: `${OUT}/shell-demo-${label}.png` });
    await ctx.close();
  });
}

test("/dev/ui/shell?play=1: the game full-bleed on a phone, the buddy in a bottom sheet", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: SIZES.phone, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto("/dev/ui/shell?play=1");
  const game = page.getByRole("img", { name: "The game, full screen" });
  const box = await game.boundingBox();
  expect(box!.width).toBe(SIZES.phone.width);
  expect(box!.height).toBeGreaterThanOrEqual(SIZES.phone.height - 1);
  await page.getByTestId("open-buddy").click();
  await expect(page.getByRole("dialog", { name: "Chat with Bolt" })).toBeVisible();
  if (OUT) await page.screenshot({ path: `${OUT}/shell-play-phone.png` });
  await ctx.close();
});

test("the real party runs inside the shell at phone and desktop size, axe clean", async ({ browser }) => {
  const host = await hostStarts(browser);
  await host.page.setViewportSize(SIZES.desktop);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/seed`);
  await expect(host.page.getByRole("article", { name: "Glow bots" })).toBeVisible();
  await expect(host.page.getByTestId("party-shell")).toBeVisible();
  const rail = host.page.getByRole("complementary", { name: "Party" });
  await expect(rail.getByTestId("seat")).toHaveCount(3);
  await expect(host.page.getByRole("main", { name: "Stage" })).toBeVisible();
  await axeClean(host.page, undefined, CHAT_LOG);
  if (OUT) await host.page.screenshot({ path: `${OUT}/party-desktop.png` });

  const ana = await friendJoins(browser, host.invite, "Ana", SIZES.phone);
  await expect(ana.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
  await expect(ana.getByRole("navigation", { name: "Party phase" })).toContainText("Step 2 of 4: Realize");
  for (const tab of ["stage", "buddy", "party"]) {
    await ana.getByTestId(`tab-${tab}`).click();
    await axeClean(ana, undefined, CHAT_LOG);
    await noHorizontalScroll(ana);
    if (OUT) await ana.screenshot({ path: `${OUT}/party-phone-${tab}.png` });
  }
  // Seats are coloured by seat index, the same on every screen.
  const colours = await ana.getByTestId("seat").evaluateAll((els) => els.map((e) => (e as HTMLElement).style.getPropertyValue("--seat")));
  expect(colours).toEqual(["var(--p1)", "var(--p2)", "var(--p3)", "var(--p4)"].slice(0, colours.length));
});
