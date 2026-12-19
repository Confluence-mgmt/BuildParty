import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { friendJoins, MOCK, noHorizontalScroll, PHONE } from "./helpers";

// T-32b, spec "Edge cases": Mobile only (call-out, chat and the Board usable
// one-handed at 360 px), Friend joins mid-session (the catch-up card) and
// Cost runaway (the host's usage meter on a phone, T-48). The built client runs
// against the mock party server; the meter routes are answered in the
// browser with the shapes server/budget returns (its own tests cover the
// server side).
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";
const SHOT = `data:image/jpeg;base64,${readFileSync(new URL("./fixtures/callout-coin.jpg", import.meta.url)).toString("base64")}`;

/** The host starts a party on a phone. */
async function hostOnPhone(browser: Browser) {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByRole("button", { name: "Start a party" }).click();
  await page.getByLabel("Your name").fill("Mike");
  await page.getByRole("button", { name: "Open my lobby" }).click();
  await expect(page).toHaveURL(/\/party\/p[0-9a-f]+$/);
  const partyId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByTestId("tab-party").click();
  const invite = await page.getByLabel("Invite link").inputValue();
  return { page, partyId, invite };
}

/** Every visible button, tab, link-button and text box is a 44 px tap target, and nothing scrolls sideways. */
async function oneHanded(page: Page, where: string) {
  await noHorizontalScroll(page);
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("button, [role=tab], input:not([type=radio]):not([type=checkbox]), select, textarea, a.button, summary"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden") continue;
      if (r.height < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
    }
    return out;
  });
  expect(small, `tap targets under 44 px on ${where}`).toEqual([]);
}

/** The tab bar sits at the bottom of the screen, under the thumb. */
async function tabsAtBottom(page: Page) {
  const bar = await page.getByRole("tablist", { name: "Party views" }).boundingBox();
  expect(bar!.y + bar!.height).toBeGreaterThan(PHONE.height - 4);
  expect(bar!.y).toBeGreaterThan(PHONE.height / 2);
}

test("Mobile only: chat, the Board and the party are usable one-handed at 360 px", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostOnPhone(browser);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/seed`);
  const sam = await friendJoins(browser, host.invite, "Sam");

  await tabsAtBottom(sam);
  // Chat: the message box is in the thumb's half of the screen, just above the tabs.
  // UI-1: a friend who joins after ideating opens on the Stage; the buddy is one tap away.
  await expect(sam.getByTestId("tab-stage")).toHaveAttribute("aria-selected", "true");
  await sam.getByTestId("tab-buddy").click();
  await expect(sam.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
  const box = await sam.getByLabel("Message your buddy").boundingBox();
  const bar = await sam.getByRole("tablist", { name: "Party views" }).boundingBox();
  expect(box!.y).toBeGreaterThan(PHONE.height / 2);
  expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y + 1);
  await sam.getByLabel("Message your buddy").fill("hi there");
  await sam.getByRole("button", { name: "Send" }).click();
  await expect(sam.getByRole("log").getByText("hi there")).toBeVisible();
  await oneHanded(sam, "the chat");
  await sam.screenshot({ path: `${OUT}/phone-chat-360.png` });

  for (const [tab, id] of [["Stage", "tab-stage"], ["Party", "tab-party"]]) {
    await sam.getByTestId(id!).click();
    await tabsAtBottom(sam);
    await oneHanded(sam, `the ${tab} tab`);
  }
  await sam.getByTestId("tab-stage").click();
  await sam.screenshot({ path: `${OUT}/phone-board-360.png` });
  // The host's party tab too (usage meter, host controls).
  await host.page.route(/\/parties\/[^/]+\/budget$/, (route) => route.fulfill({ json: meterJson({}) }));
  await host.page.reload();
  await host.page.getByTestId("tab-party").click();
  await expect(host.page.getByRole("region", { name: "Building this month" })).toBeVisible();
  await oneHanded(host.page, "the host's party tab");
});

test("Friend joins mid-session: the catch-up card offers open lanes and the playtester role on a phone", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostOnPhone(browser);
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/seed`);
  const sam = await friendJoins(browser, host.invite, "Sam");
  await sam.getByTestId("tab-stage").click();
  const card = sam.getByRole("region", { name: "Jump in" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Ana has World");
  await expect(card.getByRole("button", { name: "Be the playtester" })).toBeVisible();
  await sam.screenshot({ path: `${OUT}/phone-catch-up-360.png` });
  await card.getByRole("button", { name: "Take Robots" }).click();
  // Sam owns a lane now: the card goes away and the lane shows Sam.
  await expect(card).toHaveCount(0);
  await expect(sam.getByRole("region", { name: "Lanes" })).toContainText("Sam");
});

// T-48: hosts and players never see money words on these screens.
const MONEY = /\bbudget|\bcosts?\b|\bspen[dt]|\bdollar|\$\s?\d/i;

test("Cost runaway: the host's Building this month meter on a phone: soft note, pause at the allowance, a big job asks in plain words, no money", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostOnPhone(browser);
  const page = host.page;
  let state = meterJson({ spentUsd: 17, remainingUsd: 3, used: 0.85, level: "warn" });
  const answers: unknown[] = [];
  await page.route(/\/parties\/[^/]+\/budget(\/asks\/[^/]+)?$/, async (route) => {
    const req = route.request();
    if (!(req.headers()["authorization"] ?? "").startsWith("Bearer ")) return route.fulfill({ status: 403, json: { error: "host token required" } });
    if (req.method() === "POST" && /\/asks\//.test(req.url())) {
      answers.push(req.postDataJSON());
      state = { ...state, asks: [] };
    }
    return route.fulfill({ json: state });
  });
  await page.reload();
  await page.getByTestId("tab-party").click();
  const meter = page.getByRole("region", { name: "Building this month" });
  await expect(meter.getByRole("meter", { name: "Building this month" })).toHaveAttribute("aria-valuenow", "85");
  await expect(meter.getByRole("status")).toContainText("You're close to this month's building allowance; your plan resets on");
  await meter.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/phone-usage-warn-360.png` });

  // At the allowance: building pauses until the reset date, or upgrade (a placeholder); the host has nothing to raise.
  state = meterJson({ spentUsd: 20, remainingUsd: 0, used: 1, level: "full", waiting: [{ what: "Robot wander AI", since: Date.now() }] });
  await expect(meter.getByRole("status")).toContainText("Building pauses until", { timeout: 10_000 });
  await expect(meter.getByRole("status")).toContainText("or upgrade your plan.");
  await expect(meter.getByRole("link", { name: "Upgrade your plan" })).toBeVisible();
  await expect(meter).toContainText("1 job paused until building resumes:");
  await expect(meter.getByRole("button", { name: /Raise/ })).toHaveCount(0);
  expect(await meter.textContent()).not.toMatch(MONEY);
  await noHorizontalScroll(page);
  await oneHanded(page, "the usage meter");
  await meter.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/phone-usage-full-360.png` });

  // The next big job asks first, in plain words, and waits for a yes.
  state = meterJson({ asks: [{ id: "a1", memberId: "m1", what: "Build the plan (6 tasks)", usd: 6, jobs: 6, at: Date.now(), held: false }] });
  const ask = meter.getByRole("listitem", { name: "Build the plan (6 tasks)" });
  await expect(ask).toContainText("this is a big one, it'll take a while. Go ahead?", { timeout: 10_000 });
  expect(await meter.textContent()).not.toMatch(MONEY);
  await ask.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/phone-usage-ask-360.png` });
  await ask.getByRole("button", { name: "Yes, go ahead" }).click();
  expect(answers).toEqual([{ yes: true }]);
  await expect(ask).toHaveCount(0);
});

test("Plan approval on a phone: what gets built, how long, a light usage note for the host, no money", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostOnPhone(browser);
  const page = host.page;
  await page.route(/\/parties\/[^/]+\/budget$/, (route) => route.fulfill({ json: meterJson({ taskUsd: 1, budgetUsd: 100 }) }));
  await page.request.post(`${MOCK}/mock/parties/${host.partyId}/seed`);
  const sam = await friendJoins(browser, host.invite, "Sam");
  await page.request.post(`${MOCK}/mock/parties/${host.partyId}/approval`);
  await page.getByTestId("tab-stage").click();
  const panel = page.getByRole("region", { name: /Lock in the plan/ });
  await expect(panel.getByRole("list", { name: "What gets built" })).toBeVisible();
  await expect(panel).toContainText(/Should take about \d+ minutes\. Uses about \d+% of this month's building\./);
  expect(await panel.textContent()).not.toMatch(MONEY);
  await oneHanded(page, "the plan approval");
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/phone-plan-approval-host-360.png` });
  // A friend sees what and how long, without the usage note.
  await sam.getByTestId("tab-stage").click();
  const theirs = sam.getByRole("region", { name: /Lock in the plan/ });
  await expect(theirs).toContainText(/Should take about \d+ minutes\./);
  await expect(theirs).not.toContainText("this month's building");
  await theirs.scrollIntoViewIfNeeded();
  await sam.screenshot({ path: `${OUT}/phone-plan-approval-friend-360.png` });
});

test("Mobile only: the call-out sheet keeps Send within thumb reach at 360 px", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostOnPhone(browser);
  const ana = await friendJoins(browser, host.invite, "Ana");
  await ana.evaluate(
    (shot) =>
      window.postMessage(
        { type: "bp-callout", v: 1, game: "BuildParty kit: platformer", objectId: "coin_5_7", label: "coin_5_7", scene: "res://kit/scenes/Coin.tscn", pos: { x: 1, y: 2, z: 0 }, marker: { x: 0.2, y: 0.7 }, screenshot: shot },
        window.location.origin,
      ),
    SHOT,
  );
  const sheet = ana.getByRole("dialog", { name: "What's wrong with the coin?" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Too big" }).click();
  await sheet.getByLabel("Say it your way").fill("it hides the ledge");
  const send = await sheet.getByRole("button", { name: "Send call-out" }).boundingBox();
  expect(send!.y + send!.height).toBeLessThanOrEqual(PHONE.height);
  expect(send!.y).toBeGreaterThan(PHONE.height / 2);
  await oneHanded(ana, "the call-out sheet");
  await ana.screenshot({ path: `${OUT}/phone-callout-360.png` });
  await sheet.getByRole("button", { name: "Send call-out" }).click();
  await expect(sheet).toHaveCount(0);
});

function meterJson(over: Record<string, unknown>) {
  return {
    partyId: "p",
    budgetUsd: 20,
    spentUsd: 6.5,
    remainingUsd: 13.5,
    used: 0.325,
    level: "ok",
    warnAt: 0.8,
    perLane: [{ laneId: "world", name: "World", usd: 4, tasks: 3 }],
    perAgent: [
      { agent: "studio", usd: 4, label: "Studio (builds)" },
      { agent: "buddy", usd: 2.5, label: "Buddies" },
    ],
    recent: [],
    waiting: [],
    asks: [],
    taskUsd: 1,
    ...over,
  };
}
