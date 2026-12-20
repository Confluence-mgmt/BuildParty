import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { MOCK, PHONE, friendJoins, hostStarts, noHorizontalScroll } from "./helpers";

// UI-3: the Board's hidden, timed vote and the style vote, with three people
// (the host on a desktop, two friends on phones), through the 2-tap start.
// Votes stay hidden until the reveal, then dots land on the cards and the
// winner gets a crown. axe (WCAG 2.1 AA), 48 px taps, 360 px and reduced
// motion are checked on both screens. BP_SCREENSHOT_DIR=<dir> also writes
// the PR screenshots (390 x 844 phone, 1440 x 900 desktop).
const OUT = process.env.BP_SCREENSHOT_DIR;
const SHOT_PHONE = { width: 390, height: 844 };
const SHOT_DESKTOP = { width: 1440, height: 900 };

async function party(browser: Browser, friendViewport = PHONE) {
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana", friendViewport);
  const raj = await friendJoins(browser, host.invite, "Raj", friendViewport);
  const members = host.page.getByRole("region", { name: "Members" });
  await expect(members.getByRole("listitem")).toHaveCount(3);
  // The vote counts connected members only ("0 of 3 done"): a member shown as
  // offline here fails now, with their name in the error, not later as "0 of 2 done".
  await expect(members.locator('[data-testid="seat-filled"].away'), "members offline on the host's screen").toHaveText([]);
  return { host, ana, raj };
}

async function cards(host: { page: Page; partyId: string }) {
  for (const [authorId, title, oneLine] of [
    ["m2", "Glow garden", "Grow glowing mushrooms at night"],
    ["m3", "Robot swarm", "Hold off waves of tiny robots"],
    [undefined, "Moss maze", "Find the way out of a mossy maze before dawn"],
  ] as const) {
    await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/cards`, { data: { authorId, title, oneLine } });
  }
  await expect(host.page.getByRole("article", { name: "Moss maze" })).toBeVisible();
}

const card = (p: Page, title: string) => p.locator('[data-testid="card"]').filter({ has: p.getByRole("article", { name: title }) });

async function axeClean(page: Page, include: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).include(include).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 4).join(" | ")}`), "axe violations").toEqual([]);
}

async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`${sel} button, ${sel} input`))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 47.5) out.push(`${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)} ${Math.round(r.height)} px`);
    }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

test("three friends vote on the Board: picks stay hidden, the host reveals, the winner gets a crown", async ({ browser }) => {
  const { host, ana, raj } = await party(browser);
  await cards(host);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/vote`, { data: { seconds: 300, perPerson: 2 } });
  const bar = host.page.getByTestId("vote-bar");
  await expect(bar).toContainText("Pick your 2");
  await expect(bar).toContainText("0 of 3 done");

  for (const p of [ana, raj]) await p.getByTestId("tab-stage").click();
  await card(ana, "Robot swarm").getByTestId("vote-up").click();
  await expect(card(ana, "Robot swarm").getByTestId("vote-up")).toHaveAttribute("aria-pressed", "true");
  await card(raj, "Robot swarm").getByTestId("vote-up").click();
  await card(raj, "Glow garden").getByTestId("vote-up").click();
  // Raj used both picks: done. Nobody else can see what anyone picked.
  await expect(bar).toContainText("1 of 3 done");
  for (const p of [host.page, ana]) {
    await expect(card(p, "Robot swarm").locator(".vote-dot")).toHaveCount(0);
    await expect(card(p, "Robot swarm").getByRole("img", { name: /^Score/ })).toHaveCount(0);
  }
  await expect(card(host.page, "Robot swarm").getByTestId("vote-up")).toHaveAttribute("aria-pressed", "false");
  await expect(card(ana, "Glow garden").getByTestId("vote-up")).toHaveAttribute("aria-pressed", "false");
  if (OUT) await shots("board-voting", host.page, ana);

  // Only the host can reveal; then everyone sees the dots, the scores and the crown.
  await expect(ana.getByTestId("vote-reveal")).toHaveCount(0);
  await host.page.getByTestId("vote-reveal").click();
  for (const p of [host.page, ana, raj]) {
    await expect(p.getByTestId("vote-result")).toContainText("Revealed by the host. Robot swarm wins!");
    await expect(card(p, "Robot swarm").locator(".vote-dot")).toHaveCount(2);
    await expect(card(p, "Robot swarm").getByRole("img", { name: "Winner" })).toBeVisible();
    await expect(card(p, "Glow garden").getByRole("img", { name: "Winner" })).toHaveCount(0);
    await expect(card(p, "Glow garden").getByRole("img", { name: "Score 1" })).toBeVisible();
  }
  if (OUT) await shots("board-revealed", host.page, ana);
});

test("everyone done reveals at once; the timer ends a vote nobody finished", async ({ browser }) => {
  const { host, ana, raj } = await party(browser);
  await cards(host);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/vote`, { data: { seconds: 300 } });
  for (const p of [ana, raj]) await p.getByTestId("tab-stage").click();
  await card(ana, "Moss maze").getByTestId("vote-up").click();
  await card(raj, "Moss maze").getByTestId("vote-up").click();
  await host.page.getByTestId("vote-bar").getByRole("button", { name: "I'm done" }).click();
  for (const p of [host.page, ana, raj]) await expect(p.getByTestId("vote-result")).toContainText("Everyone's done. Moss maze wins!");

  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/vote`, { data: { seconds: 5, cardIds: ["c1", "c2"] } });
  await expect(ana.getByTestId("vote-bar")).toBeVisible();
  await card(ana, "Glow garden").getByTestId("vote-up").click();
  for (const p of [host.page, ana, raj]) await expect(p.getByTestId("vote-result")).toContainText("Time's up. Glow garden wins!", { timeout: 10_000 });
});

test("style vote: three friends pick a look, the host reveals, the winning look is crowned", async ({ browser }) => {
  const { host, ana, raj } = await party(browser);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/style`, { data: { seconds: 300 } });
  for (const p of [ana, raj]) await p.getByTestId("tab-stage").click();
  const vote = (p: Page) => p.getByTestId("style-vote");
  for (const p of [host.page, ana, raj]) {
    await expect(vote(p).getByTestId("style-card")).toHaveCount(3);
    await expect(vote(p).getByTestId("style-card").first().locator("img")).toHaveJSProperty("complete", true);
  }
  await vote(ana).getByTestId("style-card").nth(1).click();
  await vote(raj).getByTestId("style-card").nth(1).click();
  await expect(vote(host.page)).toContainText("2 of 3 done");
  await expect(vote(ana).getByTestId("style-card").nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(vote(host.page).getByTestId("style-card").nth(1)).toHaveAttribute("aria-pressed", "false");
  await expect(vote(ana).getByRole("button", { name: "Describe your own" })).toBeVisible();
  if (OUT) await shots("style-vote", host.page, ana);
  await vote(host.page).getByTestId("vote-reveal").click();
  for (const p of [host.page, ana, raj]) {
    const reveal = p.getByTestId("style-reveal");
    await expect(reveal).toContainText("Soft ink sketches on cave paper, one green accent wins!");
    await expect(reveal.getByRole("img", { name: "Winner" })).toHaveCount(1);
    await expect(reveal.getByRole("list", { name: "2 votes" })).toBeVisible();
  }
  if (OUT) await shots("style-revealed", host.page, ana);
});

test("vote screens: axe clean, 48 px taps, no sideways scroll at 360 px, reduced motion stops the reveal animation", async ({ browser }) => {
  const { host, ana } = await party(browser);
  await cards(host);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/vote`, { data: { seconds: 300 } });
  await ana.getByTestId("tab-stage").click();
  for (const p of [host.page, ana]) {
    await expect(p.getByTestId("vote-bar")).toBeVisible();
    await axeClean(p, '[data-testid="board-canvas"]');
    await tapsAtLeast48(p, '[data-testid="board-canvas"]');
  }
  await noHorizontalScroll(ana);
  await host.page.getByTestId("vote-reveal").click();
  await expect(ana.getByTestId("vote-result")).toBeVisible();
  await axeClean(ana, '[data-testid="board-canvas"]');

  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/style`, { data: { seconds: 300 } });
  for (const p of [host.page, ana]) {
    await expect(p.getByTestId("style-vote")).toBeVisible();
    await axeClean(p, '[data-testid="style-vote"]');
    await tapsAtLeast48(p, '[data-testid="style-vote"]');
  }
  await noHorizontalScroll(ana);

  // Reduced motion: the reveal's dots and crown do not animate.
  await host.page.getByTestId("vote-reveal").click();
  await expect(ana.getByTestId("style-reveal")).toBeVisible();
  await expect(host.page.getByTestId("style-reveal").getByRole("img", { name: "Winner" })).toBeVisible();
  const moving = await host.page.evaluate(() => getComputedStyle(document.querySelector(".board-crown")!).animationName);
  expect(moving).not.toBe("none");
  await ana.emulateMedia({ reducedMotion: "reduce" });
  const calm = await ana.evaluate(() => [...document.querySelectorAll(".vote-dot, .board-crown")].map((el) => getComputedStyle(el).animationName));
  expect(calm.length).toBeGreaterThan(0);
  expect(new Set(calm)).toEqual(new Set(["none"]));
});

/** The same moment on the host's desktop (1440 x 900) and a friend's phone (390 x 844). */
async function shots(name: string, desktop: Page, phone: Page) {
  mkdirSync(OUT!, { recursive: true });
  const d = desktop.viewportSize();
  const p = phone.viewportSize();
  await desktop.setViewportSize(SHOT_DESKTOP);
  await phone.setViewportSize(SHOT_PHONE);
  // Show the screen this shot is about (the Board, or the style vote) at the top of the stage.
  for (const page of [desktop, phone]) {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="style-vote"], [data-testid="style-reveal"], [data-testid="board-canvas"]');
      el?.scrollIntoView({ block: "start" });
    });
  }
  await desktop.waitForTimeout(600);
  await desktop.screenshot({ path: `${OUT}/${name}-desktop.png` });
  await phone.screenshot({ path: `${OUT}/${name}-phone.png` });
  if (d) await desktop.setViewportSize(d);
  if (p) await phone.setViewportSize(p);
}
