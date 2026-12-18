import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { hostStarts, noHorizontalScroll } from "./helpers";

// UI-2: invite, lobby and buddy chat (hybrid UI spec 4.2 and 4.3).
// A friend joins by room code on a phone (no link), picks a quick-reply chip
// that posts a card, and sees "Posted to Board". Axe, 48 px taps and 360 px on
// every screen touched. BP_SCREENSHOT_DIR=<dir> writes the PR screenshots.
const OUT = process.env.BP_SCREENSHOT_DIR;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), "axe violations").toEqual([]);
}

async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(sel)))
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("button, input"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 47.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
      }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

async function shot(page: Page, name: string, fullPage = false) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
}

async function phone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  return ctx.newPage();
}

test("a friend joins by room code on a phone and a quick-reply chip posts a card", async ({ browser }) => {
  const host = await hostStarts(browser);
  await host.page.setViewportSize(DESKTOP);
  // The host's invite card: the room code at display size, the QR and Copy link.
  const code = (await host.page.getByTestId("room-code").textContent())!.trim();
  expect(code).toMatch(/^[A-Z]{4}$/);
  await expect(host.page.getByRole("img", { name: "QR code to join this party" })).toBeVisible();
  await expect(host.page.getByTestId("copy-link")).toBeVisible();
  await expect(host.page.getByTestId("seat-open")).toHaveCount(5);
  await expect(host.page.getByTestId("start-phase")).toHaveText("Play solo?");
  await axeClean(host.page);
  await tapsAtLeast48(host.page, "[data-testid=share-sheet], [data-testid=seat-circles]");
  await shot(host.page, "lobby-alone-desktop");

  // Ana's phone: the landing page's code field, then the usual join page (name, dice).
  const ana = await phone(browser);
  await ana.goto("/");
  await expect(ana.getByTestId("join-by-code")).toBeVisible();
  await shot(ana, "landing-code-phone");
  await ana.getByTestId("code-input").fill(code.toLowerCase());
  await ana.getByTestId("code-join").tap();
  await expect(ana).toHaveURL(/\/join\/[\w-]+$/);
  await expect(ana.getByRole("heading", { name: /Join Mike's party/ })).toBeVisible();
  await ana.getByTestId("name-dice").tap();
  await expect(ana.getByLabel("Your name")).not.toHaveValue("");
  await axeClean(ana);
  await noHorizontalScroll(ana);
  await shot(ana, "join-phone");
  await ana.getByLabel("Your name").fill("Ana");
  await ana.getByRole("button", { name: "Join" }).tap();
  await expect(ana.getByRole("tablist")).toBeVisible();

  // The host sees Ana's seat fill in her colour; the button now reads "Everyone's in, start".
  await expect(host.page.getByTestId("seat-filled")).toHaveCount(2);
  await expect(host.page.getByTestId("start-phase")).toHaveText("Everyone's in, start");
  await shot(host.page, "lobby-desktop");

  // Ana tells her buddy an idea; the buddy asks with chips; one tap posts the card.
  await ana.getByTestId("tab-buddy").tap();
  await ana.getByLabel("Message your buddy").fill("a cozy game where we grow glowing mushrooms");
  await ana.getByRole("button", { name: "Send" }).tap();
  const chips = ana.getByTestId("quick-reply");
  await expect(chips.first()).toBeVisible();
  await expect(ana.getByTestId("say-my-way")).toBeVisible();
  await expect(ana.getByTestId("buddy-mood")).toHaveText("Needs you");
  // The question is on screen, so it is not pinned twice; scrolled away, it pins under the buddy's name.
  await expect(ana.getByTestId("pinned-question")).toHaveCount(0);
  await axeClean(ana);
  await noHorizontalScroll(ana);
  await tapsAtLeast48(ana, "[data-testid=buddy-chat]");
  await shot(ana, "chat-chips-phone");
  // Scrolled away from the question (a short screen, back at the top), it pins under the buddy's name.
  await ana.setViewportSize({ width: 390, height: 480 });
  await ana.evaluate(() => window.scrollTo(0, 0));
  await expect(ana.getByTestId("pinned-question")).toBeVisible();
  await expect(ana.getByTestId("pinned-question")).toContainText("Needs you");
  await ana.setViewportSize(PHONE);
  await ana.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await chips.first().tap();
  await expect(ana.getByTestId("posted-card")).toContainText("Cozy game where");
  await expect(ana.getByTestId("quick-reply")).toHaveCount(0);
  await shot(ana, "chat-posted-phone");
  await expect(host.page.getByRole("article", { name: /^Cozy game where/ })).toBeVisible();

  // "Posted to Board" opens the Stage with the card.
  await ana.getByTestId("posted-to-board").last().tap();
  await expect(ana.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
  await expect(ana.getByRole("article", { name: /^Cozy game where/ })).toBeVisible();

  // The Party tab: room code, QR, seats (2 filled, 4 open).
  await ana.getByTestId("tab-party").tap();
  await expect(ana.getByTestId("room-code")).toHaveText(code);
  await expect(ana.getByTestId("seat-open")).toHaveCount(4);
  await axeClean(ana);
  await noHorizontalScroll(ana);
  await shot(ana, "lobby-phone", true);

  // The host's desktop chat: same chips and preview in the dock.
  await host.page.getByLabel("Message your buddy").fill("a racing game on a kitchen table");
  await host.page.getByRole("button", { name: "Send" }).click();
  await expect(host.page.getByTestId("quick-reply").first()).toBeVisible();
  await shot(host.page, "chat-chips-desktop");
  await axeClean(host.page);
});

test("join by code at 360 px: a wrong code says so, nothing scrolls sideways", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto("/join");
  await page.getByTestId("code-input").fill("zzzz");
  await page.getByTestId("code-join").tap();
  await expect(page.getByRole("alert")).toContainText("No party is using ZZZZ");
  await noHorizontalScroll(page);
  await axeClean(page);
  await shot(page, "join-code-wrong-phone");
  await ctx.close();

  // Desktop: the landing page's code field and the /join page.
  const desk = await (await browser.newContext({ viewport: DESKTOP })).newPage();
  await desk.goto("/");
  await expect(desk.getByTestId("join-by-code")).toBeVisible();
  await axeClean(desk);
  await shot(desk, "landing-code-desktop");
  await desk.goto("/join");
  await expect(desk.getByTestId("code-input")).toBeVisible();
  await shot(desk, "join-code-desktop");
});

test("the host turns the room code off, it stays off after a reload, and turning it on gives a fresh code", async ({ browser }) => {
  const host = await hostStarts(browser);
  await host.page.setViewportSize(DESKTOP);
  const code = (await host.page.getByTestId("room-code").textContent())!.trim();
  await host.page.getByRole("button", { name: "Turn room code off" }).click();
  await expect(host.page.getByTestId("room-code-off")).toBeVisible();
  await expect(host.page.getByTestId("room-code")).toHaveCount(0);
  await expect(host.page.getByRole("img", { name: "QR code to join this party" })).toBeVisible();
  // A reload refreshes the code: it must not come back by itself.
  await host.page.reload();
  await expect(host.page.getByTestId("room-code-off")).toBeVisible();
  await expect(host.page.getByTestId("room-code")).toHaveCount(0);
  await axeClean(host.page);

  const friend = await (await browser.newContext({ viewport: DESKTOP })).newPage();
  await friend.goto("/join");
  await friend.getByTestId("code-input").fill(code);
  await friend.getByTestId("code-join").click();
  await expect(friend.getByRole("alert")).toContainText(`No party is using ${code}`);

  await host.page.getByRole("button", { name: "Turn room code on" }).click();
  await expect(host.page.getByTestId("room-code")).toHaveText(/^[A-Z]{4}$/);
  await expect(host.page.getByRole("button", { name: "Turn room code off" })).toBeVisible();
});
