import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MOCK, noHorizontalScroll } from "./helpers";

// UI-4: plan approval + build lanes (hybrid UI spec 4.6 and 4.7) on the mock
// server. Three people (host on desktop, two friends on phones) tap "I'm in",
// the host locks it in, and the lanes move Queued, Building, Testing, Ready.
// Axe, 48 px taps, 360 px with no sideways scroll, no money. The real-server
// version (dry workers) is tests/party-e2e/party.e2e.spec.ts.
// BP_SCREENSHOT_DIR=<dir> writes the PR screenshots at 390x844 and 1440x900.
const OUT = process.env.BP_SCREENSHOT_DIR;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const MONEY = /\$|budget|\bcost|spend/i;

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), "axe violations").toEqual([]);
}

async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(sel)))
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("button, input, [role=tab]"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 47.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
      }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

async function shot(page: Page, name: string, fullPage = true) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
}

async function host(browser: Browser) {
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Start a party" }).click();
  await page.getByLabel("Your name").fill("Mike");
  await page.getByRole("button", { name: "Open my lobby" }).click();
  await expect(page).toHaveURL(/\/party\/p[0-9a-f]+$/);
  const invite = await page.getByLabel("Invite link").inputValue();
  const partyId = new URL(page.url()).pathname.split("/").at(-1)!;
  return { page, invite, partyId };
}

async function friend(browser: Browser, invite: string, name: string) {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(invite);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("tablist", { name: "Party views" })).toBeVisible();
  await page.getByTestId("tab-stage").click();
  return page;
}

test("three people tap I'm in, the host locks it in, and the lanes move through the columns", async ({ browser }) => {
  test.setTimeout(120_000);
  const h = await host(browser);
  // The friends join as the demo seed's Ana and Raj, so the seed adds nobody else (Ana claims the World lane).
  const sam = await friend(browser, h.invite, "Ana");
  const tia = await friend(browser, h.invite, "Raj");
  await h.page.request.post(`${MOCK}/mock/parties/${h.partyId}/seed`);
  await h.page.request.post(`${MOCK}/mock/parties/${h.partyId}/approval`);

  // --- the plan: lane cards in owner colours, an ETA, the ready-check row
  const plan = h.page.getByTestId("plan-view");
  await expect(plan).toBeVisible();
  await expect(plan.getByTestId("plan-lane")).toHaveCount(3);
  await expect(plan.locator("[data-lane-id=world]")).toContainText("Ana");
  await expect(plan.getByTestId("plan-eta")).toHaveText(/^Should take about \d+ minutes\.$/);
  await expect(plan.getByRole("group", { name: "Ready check" })).toBeVisible();
  const lock = plan.getByTestId("lock-in");
  await expect(lock).toBeDisabled();
  await expect(plan.getByTestId("lock-waiting")).toHaveText("Waiting for Ana, Raj");
  expect(await plan.textContent()).not.toMatch(MONEY);
  await shot(h.page, "plan-host-desktop-1440");
  await shot(sam, "plan-friend-phone-390");

  // --- each friend taps I'm in; everyone sees the ticks
  for (const p of [sam, tia]) {
    await p.getByTestId("plan-view").scrollIntoViewIfNeeded();
    await p.getByTestId("im-in").click();
    await expect(p.getByTestId("im-in")).toHaveAttribute("aria-pressed", "true");
  }
  await expect(h.page.getByRole("listitem", { name: "Ana is in" })).toBeVisible();
  await expect(h.page.getByRole("listitem", { name: "Raj is in" })).toBeVisible();
  await expect(sam.getByRole("listitem", { name: "Raj is in" })).toBeVisible();
  await shot(sam, "plan-friend-in-phone-390");
  await expect(lock).toBeEnabled();
  await shot(h.page, "plan-host-ready-desktop-1440");
  await tapsAtLeast48(sam, "[data-testid=plan-view]");
  await axeClean(h.page);
  await axeClean(sam);

  // --- Lock it in: the build view replaces the plan, lanes start in Queued
  await lock.click();
  const lanes = h.page.getByTestId("build-lanes");
  await expect(lanes).toBeVisible();
  await expect(h.page.getByTestId("plan-view")).toHaveCount(0);
  const card = (p: Page, lane: string) => p.locator(`[data-testid=lane-card][data-lane-id="${lane}"]`);
  const lanesOnBoard = await lanes.getByTestId("lane-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-lane-id")!));
  expect(lanesOnBoard.length).toBeGreaterThanOrEqual(2);
  const seen = new Map<string, Set<string>>(lanesOnBoard.map((l) => [l, new Set<string>()]));
  const record = async () => {
    for (const l of lanesOnBoard) seen.get(l)!.add((await card(h.page, l).getAttribute("data-column"))!);
  };
  await record();
  let step = 0;
  while ((await lanes.getByTestId("col-ready").getByTestId("lane-card").count()) < lanesOnBoard.length && step < 12) {
    await h.page.request.post(`${MOCK}/mock/parties/${h.partyId}/build-step`);
    step += 1;
    await expect(h.page.getByTestId("build-lanes")).toBeVisible();
    await h.page.waitForTimeout(150);
    // UI-10: once the game is built with every lane Ready the lanes fold to one line; open them to read the last column.
    if ((await lanes.locator('[data-testid="build-lanes-toggle"][aria-expanded="false"]').count()) > 0) {
      await expect(lanes).toContainText(`${lanesOnBoard.length} of ${lanesOnBoard.length} lanes ready`);
      await lanes.getByTestId("build-lanes-toggle").click();
    }
    await record();
    if (step === 2) {
      // A mixed board: one lane testing, one building (desktop: lanes left, preview right at 40%).
      await expect(lanes.getByTestId("col-testing")).toContainText("Playtest bot passed ✓");
      const [board, preview] = await Promise.all([h.page.getByTestId("build-board").boundingBox(), h.page.getByTestId("build-preview").boundingBox()]);
      expect(preview!.x).toBeGreaterThan(board!.x + board!.width - 1);
      expect(preview!.width / (board!.width + preview!.width)).toBeGreaterThan(0.35);
      await shot(h.page, "build-host-desktop-1440");
      await sam.getByTestId("build-lanes").scrollIntoViewIfNeeded();
      await shot(sam, "build-friend-phone-390");
      await tapsAtLeast48(sam, "[data-testid=build-lanes]");
      await axeClean(h.page);
      await axeClean(sam);
    }
  }
  for (const [lane, cols] of seen) expect([...cols], `${lane} went through every column`).toEqual(["queued", "building", "testing", "ready"]);

  // --- the ChangesChip opens a plain-language list
  await lanes.getByRole("button", { name: /things? changed/ }).first().click();
  const sheet = h.page.getByTestId("changes-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("listitem").first()).toHaveText(/is in the game$/);
  await shot(h.page, "changes-host-desktop-1440", false);
  await sheet.getByRole("button", { name: "Close" }).click();

  // --- phones: the preview is a tab (UI-10: the built lanes are folded on the phone too; open them first)
  await expect(tia.getByTestId("build-lanes")).toHaveClass(/is-folded/);
  await tia.getByTestId("build-lanes-toggle").click();
  await tia.getByTestId("build-tab-preview").click();
  await expect(tia.getByTestId("build-preview")).toBeVisible();
  await expect(tia.getByTestId("build-board")).toBeHidden();
  await shot(tia, "build-preview-tab-phone-390");
  await tia.getByTestId("build-tab-lanes").click();

  // --- 360 px: no sideways scroll on the build view or the plan
  await tia.setViewportSize({ width: 360, height: 740 });
  await noHorizontalScroll(tia);
});
