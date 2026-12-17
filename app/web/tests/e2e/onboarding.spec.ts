import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DESKTOP, noHorizontalScroll, PHONE } from "./helpers";

// T-43: a new visitor goes from the landing page to a lobby with an invite
// link in 2 taps, on a phone and on a desktop; the first-run screens and the
// error pages render. Screenshots for the PR land in $BP_SCREENSHOT_DIR/T-43.
const OUT = `${process.env.BP_SCREENSHOT_DIR ?? "screenshots"}/T-43`;
const ERRORS = ["not-found", "invite-expired", "party-full", "game-hidden", "server-busy"] as const;

for (const [label, viewport] of [
  ["phone", PHONE],
  ["desktop", DESKTOP],
] as const) {
  test(`${label}: landing to a lobby with an invite link in 2 taps`, async ({ browser }) => {
    mkdirSync(OUT, { recursive: true });
    const phone = label === "phone";
    const ctx = await browser.newContext({ viewport, hasTouch: phone, isMobile: phone });
    const page = await ctx.newPage();
    // Count every tap or click the visitor makes.
    await page.addInitScript(() => {
      (window as unknown as { taps: number }).taps = 0;
      window.addEventListener("click", () => ((window as unknown as { taps: number }).taps += 1), true);
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Make games with your friends and your AI buddies" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse games" }).first()).toHaveAttribute("href", "/gallery");
    await expect(page.getByRole("region", { name: "Made with BuildParty" }).getByRole("listitem")).toHaveCount(3);
    await noHorizontalScroll(page);
    await page.screenshot({ path: `${OUT}/${label}-01-landing.png`, fullPage: true });

    const tap = (name: string) => (phone ? page.getByRole("button", { name }).tap() : page.getByRole("button", { name }).click());
    await tap("Start a party");
    await expect(page.getByLabel("Your name")).not.toHaveValue("");
    await page.screenshot({ path: `${OUT}/${label}-02-start-sheet.png` });
    await tap("Open my lobby");
    await expect(page).toHaveURL(/\/party\/p[0-9a-f]+$/);
    expect(await page.evaluate(() => (window as unknown as { taps: number }).taps)).toBe(2);

    // First run: the buddy greets, the tour shows, and the invite is there.
    await expect(page.getByText(/your AI buddy for this party/)).toBeVisible();
    await expect(page.getByText(/Quick tour · 1 of 3/)).toBeVisible();
    await page.screenshot({ path: `${OUT}/${label}-03-lobby-first-run.png` });
    if (phone) await page.getByRole("tab", { name: "Party" }).click();
    await expect(page.getByLabel("Invite link")).toHaveValue(/\/join\/[\w-]+$/);
    await expect(page.getByRole("heading", { name: "Just you so far" })).toBeVisible();
    await page.getByRole("button", { name: "QR code" }).click();
    await expect(page.getByRole("img", { name: "QR code for the invite link" })).toBeVisible();
    await page.getByText("Message preview").click();
    await expect(page.getByLabel("Invite message")).toContainText("/join/");
    await noHorizontalScroll(page);
    await page.screenshot({ path: `${OUT}/${label}-04-share-sheet.png`, fullPage: true });

    // The tour can be skipped and stays gone after a reload.
    if (phone) await page.getByRole("tab", { name: "Buddy chat" }).click();
    await page.getByRole("button", { name: "Skip tour" }).click();
    await expect(page.getByText(/Quick tour/)).toHaveCount(0);
    if (phone) {
      await page.getByRole("tab", { name: "Board" }).click();
      await expect(page.getByRole("button", { name: "Tell my buddy an idea" })).toBeVisible();
      await page.screenshot({ path: `${OUT}/${label}-05-empty-board.png` });
    }
    await page.reload();
    await expect(page.getByText(/Quick tour/)).toHaveCount(0);
    await ctx.close();
  });
}

test("the error pages render on a phone, each with one next step", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const check = async (url: string, kind: string, shot: string) => {
    await page.goto(url);
    const box = page.locator(`[data-error="${kind}"]`);
    await expect(box.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(box.locator("a, button")).toHaveCount(1);
    await noHorizontalScroll(page);
    await page.screenshot({ path: `${OUT}/phone-error-${shot}.png` });
  };
  for (const kind of ERRORS) await check(`/oops/${kind}`, kind, kind);
  // Real paths reach them too: an unknown page and an invite nobody made.
  await check("/no/such/page", "not-found", "404-path");
  await check("/join/not-a-real-invite", "invite-expired", "bad-invite");
  await ctx.close();
});

test("the app can be added to a phone's home screen (manifest and icons)", async ({ page }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/manifest.webmanifest");
  const res = await page.request.get(href!);
  expect(res.ok()).toBe(true);
  const m = (await res.json()) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose?: string }[] };
  expect(m.name).toBe("BuildParty");
  expect(m.display).toBe("standalone");
  expect(m.start_url.startsWith("/")).toBe(true);
  for (const size of ["192x192", "512x512"]) expect(m.icons.some((i) => i.sizes === size && (i.purpose ?? "any").includes("any"))).toBe(true);
  expect(m.icons.some((i) => i.purpose === "maskable")).toBe(true);
  for (const i of m.icons) {
    const r = await page.request.get(i.src);
    expect(r.ok(), i.src).toBe(true);
  }
  const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await page.request.get(apple!)).ok()).toBe(true);
  // No offline mode: no service worker is registered.
  expect(await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations())?.length ?? 0)).toBe(0);
});

test("empty states and the content-level gate on a phone", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  // The mock party server has no gallery or accounts: answer those in the browser, with the server's shapes.
  let level: "everyone" | "teen" = "everyone";
  await page.route(/\/api\/gallery(\?|$)/, (r) => r.fulfill({ json: { games: [], total: 0, genres: ["Arena"], viewerLevel: level } }));
  await page.route(/\/safety\/me\/level$/, async (r) => {
    const body = r.request().postDataJSON() as { level: "teen"; confirm?: boolean };
    expect(body).toEqual({ level: "teen", confirm: true });
    level = body.level;
    await r.fulfill({ json: { level } });
  });
  await page.route(/\/auth\/me$/, (r) => r.fulfill({ json: { account: { id: "a1", displayName: "Mike" }, csrfToken: "c", providers: [] } }));
  await page.route(/\/auth\/me\/games$/, (r) => r.fulfill({ json: { games: [] } }));

  await page.goto("/gallery");
  await expect(page.getByText(/No public games yet/)).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `${OUT}/phone-06-empty-gallery.png` });

  await page.goto("/gallery?genre=Arena&q=zombies");
  await expect(page.getByText(/No games match "zombies"/)).toBeVisible();
  await page.screenshot({ path: `${OUT}/phone-07-empty-filter.png` });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText(/No public games yet/)).toBeVisible();

  await page.getByLabel(/Content/).selectOption("teen");
  const gate = page.getByRole("region", { name: "Show teen games?" });
  await expect(gate).toBeVisible();
  await page.screenshot({ path: `${OUT}/phone-08-level-gate.png` });
  await gate.getByRole("button", { name: "Yes, show teen games" }).click();
  await expect(gate).toHaveCount(0);
  expect(level).toBe("teen");

  await page.goto("/me/games");
  await expect(page.getByText(/No games yet/)).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `${OUT}/phone-09-my-games-empty.png` });
  await ctx.close();
});
