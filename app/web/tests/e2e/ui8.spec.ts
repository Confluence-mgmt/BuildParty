import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MOCK, PHONE, friendJoins, hostStarts, noHorizontalScroll } from "./helpers";

// UI-8: "pick a character, then change it". Three friends (the host on a
// desktop, two on phones) browse the free library with filters and search,
// pin assets to the Board ("Start from this"), vote on them with UI-3's
// hidden vote, and ask the Asset Scout for changes ("Change these things"):
// before a game it is an idea card on the asset, with a game it goes the
// call-out way and the buddy asks to confirm. The reference edit stays off
// without an image key. axe (WCAG 2.1 AA), 48 px taps and 360 px are checked.
// BP_SCREENSHOT_DIR=<dir> also writes the PR screenshots (390 x 844, 1440 x 900).
const OUT = process.env.BP_SCREENSHOT_DIR;
const SHOT_PHONE = { width: 390, height: 844 };
const SHOT_DESKTOP = { width: 1440, height: 900 };

async function party(browser: Browser) {
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana", PHONE);
  const raj = await friendJoins(browser, host.invite, "Raj", PHONE);
  await expect(host.page.getByRole("region", { name: "Members" }).getByRole("listitem")).toHaveCount(3);
  for (const p of [ana, raj]) await p.getByTestId("tab-stage").click();
  return { host, ana, raj };
}

const browserOf = (p: Page) => p.getByTestId("asset-browser");
const tile = (p: Page, name: string) => browserOf(p).getByTestId("asset-tile").filter({ hasText: name });
const card = (p: Page, title: string) => p.locator('[data-testid="card"]').filter({ has: p.getByRole("article", { name: title }) });

async function axeClean(page: Page, include: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).include(include).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 4).join(" | ")}`), "axe violations").toEqual([]);
}

async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`${sel} button, ${sel} input:not([type=radio])`))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 47.5) out.push(`${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)} ${Math.round(r.height)} px`);
    }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

async function shots(name: string, desktop: Page, phone: Page, scroll = '[data-testid="asset-browser"]') {
  mkdirSync(OUT!, { recursive: true });
  const d = desktop.viewportSize();
  const p = phone.viewportSize();
  await desktop.setViewportSize(SHOT_DESKTOP);
  await phone.setViewportSize(SHOT_PHONE);
  for (const page of [desktop, phone]) {
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), scroll);
  }
  await desktop.waitForTimeout(500);
  await desktop.screenshot({ path: `${OUT}/${name}-desktop.png` });
  await phone.screenshot({ path: `${OUT}/${name}-phone.png` });
  if (d) await desktop.setViewportSize(d);
  if (p) await phone.setViewportSize(p);
}

test("browse the free library: filters for kind, style and licence, search, previews, a detail sheet", async ({ browser }) => {
  const { host, ana } = await party(browser);
  const b = browserOf(ana);
  await b.scrollIntoViewIfNeeded();
  await expect(b.getByRole("heading", { name: "Asset library" })).toBeVisible();
  await expect(b.getByTestId("asset-tile")).toHaveCount(10);
  await expect(tile(ana, "Knight").locator("img")).toHaveJSProperty("complete", true);
  if (OUT) await shots("library", host.page, ana);

  await b.getByTestId("asset-kind-3d").click();
  await expect(b.getByTestId("asset-kind-3d")).toHaveAttribute("aria-pressed", "true");
  await expect(b.getByTestId("asset-tile")).toHaveCount(4);
  await b.getByTestId("asset-kind-3d").click();
  await b.getByTestId("asset-style-pixel-art").click();
  await expect(b.getByTestId("asset-tile")).toHaveCount(3);
  await b.getByTestId("asset-style-pixel-art").click();
  await b.getByTestId("asset-licence-cc0").click();
  await expect(tile(ana, "Lantern")).toHaveCount(0);
  await b.getByTestId("asset-licence-cc0").click();
  await expect(tile(ana, "Lantern")).toHaveCount(1);
  await b.getByTestId("asset-search").fill("enemy");
  await expect(b.getByTestId("asset-tile")).toHaveCount(1);
  await expect(tile(ana, "Slime")).toBeVisible();
  await b.getByTestId("asset-search").fill("");
  await expect(b.getByTestId("asset-tile")).toHaveCount(10);

  await tile(ana, "Lantern").click();
  const sheet = ana.getByTestId("asset-sheet");
  await expect(sheet.getByRole("heading", { name: "Lantern" })).toBeVisible();
  await expect(sheet).toContainText("Free to use with this credit");
  await expect(sheet).toContainText("Sam Painter");
  await noHorizontalScroll(ana);
  await tapsAtLeast48(ana, '[data-testid="asset-sheet"]');
  await axeClean(ana, '[data-testid="asset-sheet"]');
  await ana.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await noHorizontalScroll(ana);
  await tapsAtLeast48(ana, '[data-testid="asset-browser"]');
  await axeClean(ana, '[data-testid="asset-browser"]');
  await axeClean(host.page, '[data-testid="asset-browser"]');
});

test("Start from this: friends pin assets to the Board, vote on them with the hidden vote, the winner gets a crown", async ({ browser }) => {
  const { host, ana, raj } = await party(browser);
  await tile(ana, "Knight").click();
  await ana.getByTestId("asset-pin").click();
  await expect(ana.getByTestId("asset-done")).toContainText("Pinned to the Board");
  if (OUT) await shots("pinned", host.page, ana, '[data-testid="asset-sheet"]');
  await ana.getByRole("button", { name: "See it on the Board" }).click();
  await expect(card(ana, "Knight")).toBeInViewport();
  await tile(raj, "Slime").click();
  await raj.getByTestId("asset-pin").click();
  await expect(raj.getByTestId("asset-done")).toContainText("Pinned to the Board");
  await raj.keyboard.press("Escape");
  // Pinning again reuses the card.
  await tile(host.page, "Knight").click();
  await host.page.getByTestId("asset-pin").click();
  await expect(host.page.getByTestId("asset-done")).toContainText("already on the Board");
  await host.page.keyboard.press("Escape");

  for (const p of [host.page, ana, raj]) {
    await expect(card(p, "Knight")).toHaveAttribute("data-kind", "asset");
    await expect(card(p, "Knight").locator("img")).toHaveJSProperty("complete", true);
    await expect(p.getByTestId("frame-world").locator('[data-testid="card"]')).toHaveCount(2);
  }
  const ids = await host.page.locator('[data-testid="card"][data-kind="asset"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")!));
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/vote`, { data: { seconds: 300, cardIds: ids } });
  await card(ana, "Knight").getByTestId("vote-up").click();
  await card(raj, "Knight").getByTestId("vote-up").click();
  await expect(host.page.getByTestId("vote-bar")).toContainText("2 of 3 done");
  if (OUT) await shots("asset-vote", host.page, ana, '[data-testid="frame-world"]');
  await host.page.getByTestId("vote-reveal").click();
  for (const p of [host.page, ana, raj]) {
    await expect(p.getByTestId("vote-result")).toContainText("Knight wins!");
    await expect(card(p, "Knight").getByRole("img", { name: "Winner" })).toBeVisible();
  }
  await axeClean(ana, '[data-testid="frame-world"]');
});

test("Change these things: a recolour before the game is an idea card; a swap after it goes to the Asset Scout; edits need an image key", async ({ browser }) => {
  const { host, ana, raj } = await party(browser);
  await tile(ana, "Knight").click();
  await ana.getByTestId("asset-change-open").click();
  const form = ana.getByTestId("asset-change");
  await expect(form.getByTestId("mode-recolour")).toBeChecked();
  await expect(form.getByTestId("mode-edit")).toBeDisabled();
  await expect(form).toContainText("needs an image key, off for now");
  await expect(form.getByTestId("asset-colour-to")).toHaveCount(3);
  await expect(form.getByTestId("asset-change-send")).toBeDisabled();
  await form.getByLabel("New colour for cape").fill("#ff8800");
  await form.getByTestId("asset-note").fill("fiery cape");
  await tapsAtLeast48(ana, '[data-testid="asset-change"]');
  await axeClean(ana, '[data-testid="asset-sheet"]');
  if (OUT) await shots("change-recolour", host.page, ana, '[data-testid="asset-sheet"]');
  await form.getByTestId("asset-change-send").click();
  await expect(ana.getByTestId("asset-done")).toContainText("Added to the Board as an idea");
  await ana.keyboard.press("Escape");
  for (const p of [host.page, raj]) {
    await expect(card(p, "Recolour Knight")).toContainText("#c0392b to #ff8800");
    await expect(card(p, "Recolour Knight")).toContainText("fiery cape");
  }

  // The game is built: now a change is a task for the Asset Scout, and the buddy asks first.
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/play`);
  await raj.getByTestId("tab-stage").click();
  await tile(raj, "Crate").click();
  await raj.getByTestId("asset-change-open").click();
  const swap = raj.getByTestId("asset-change");
  await swap.getByTestId("mode-swap").check();
  await expect(swap.getByTestId("asset-swap-option")).toHaveCount(3);
  await swap.getByTestId("asset-swap-option").nth(0).check();
  if (OUT) await shots("change-swap", host.page, raj, '[data-testid="asset-sheet"]');
  await swap.getByTestId("asset-change-send").click();
  await expect(raj.getByTestId("asset-done")).toContainText("Your buddy asks you to confirm");
  await raj.keyboard.press("Escape");
  await raj.getByTestId("tab-buddy").click();
  // The mock's buddy asks the call-out confirm (the real one names the change).
  await expect(raj.getByRole("log")).toContainText("Change the");
});
