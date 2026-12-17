import { expect, type Browser, type Page } from "@playwright/test";

export const MOCK = `http://localhost:${process.env.BP_MOCK_PORT ?? 2567}`;
export const PHONE = { width: 360, height: 740 };
export const DESKTOP = { width: 1280, height: 800 };

/** The host starts a party from the home page; returns the page and the invite link. */
export async function hostStarts(browser: Browser, name = "Mike") {
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await ctx.newPage();
  await page.goto("/");
  // T-43: "Start a party" opens the start sheet (name prefilled), "Open my lobby" opens the lobby.
  await page.getByRole("button", { name: "Start a party" }).click();
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Open my lobby" }).click();
  await expect(page).toHaveURL(/\/party\/p[0-9a-f]+$/);
  const invite = await page.getByLabel("Invite link").inputValue();
  expect(invite).toMatch(/\/join\/[\w-]+$/);
  const partyId = new URL(page.url()).pathname.split("/").at(-1)!;
  return { page, invite, partyId };
}

/** A friend opens the invite on a phone and picks a name. */
export async function friendJoins(browser: Browser, invite: string, name: string, viewport = PHONE): Promise<Page> {
  const ctx = await browser.newContext({ viewport, hasTouch: viewport === PHONE, isMobile: viewport === PHONE });
  const page = await ctx.newPage();
  await page.goto(invite);
  await expect(page.getByRole("heading", { name: /Join Mike's party/ })).toBeVisible();
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("tablist")).toBeVisible();
  return page;
}

export async function noHorizontalScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, "page scrolls sideways").toBeLessThanOrEqual(client);
}
