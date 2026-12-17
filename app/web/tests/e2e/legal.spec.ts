import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DESKTOP, MOCK, PHONE, noHorizontalScroll } from "./helpers";

// T-42: the legal pages, the licence page, the footer, the sign-up consent line,
// the cookie notice and a game page's asset licences, on phone and desktop.
// Screenshots for the PR go to screenshots/T-42/ (git-ignored).
const OUT = `${process.env.BP_SCREENSHOT_DIR ?? "screenshots"}/T-42`;
const PAGES = [
  ["terms", "Terms of Service"],
  ["privacy", "Privacy Policy"],
  ["content", "Content Policy"],
  ["ai", "AI-generated content notice"],
  ["acceptable-use", "Acceptable Use"],
  ["cookies", "Cookies"],
] as const;

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

for (const [label, viewport] of [
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const) {
  test(`legal pages render with the draft banner (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const [slug, title] of PAGES) {
      await page.goto(`/legal/${slug}`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole("note", { name: "Draft" })).toContainText("DRAFT, needs lawyer review");
      await noHorizontalScroll(page);
      await page.screenshot({ path: `${OUT}/${slug}-${label}.png`, fullPage: slug === "privacy" });
    }
  });

  test(`licence page lists vendored code, tools and packages (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/legal/licenses");
    await expect(page.getByRole("heading", { level: 2, name: "Borrowed code and art" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Godot Engine" })).toBeVisible();
    await page.getByLabel("Find a package").fill("react-dom");
    await expect(page.getByRole("table", { name: "Software packages" }).getByRole("cell", { name: "react-dom", exact: true }).first()).toBeVisible();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `${OUT}/licenses-${label}.png` });
  });

  test(`footer on every page, cookie notice once (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const path of ["/", "/account", "/gallery", "/legal"]) {
      await page.goto(path);
      const footer = page.getByRole("contentinfo");
      for (const name of ["Terms", "Privacy", "Content Policy", "AI content", "Acceptable Use", "Cookies", "Licences"])
        await expect(footer.getByRole("link", { name, exact: true })).toBeAttached();
    }
    await page.goto("/");
    const notice = page.getByRole("region", { name: "Cookies" });
    await expect(notice).toContainText("only essential cookies");
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/home-footer-${label}.png`, fullPage: true });
    await notice.getByRole("button", { name: "OK" }).click();
    await page.reload();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.getByRole("region", { name: "Cookies" })).toHaveCount(0);
    expect(await page.context().cookies()).toEqual([]);
    await page.getByRole("contentinfo").getByRole("link", { name: "Privacy", exact: true }).click();
    await expect(page).toHaveURL(/\/legal\/privacy$/);
  });

  test(`passkey sign-up shows the consent line (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route(`${MOCK}/auth/me`, (r) => r.fulfill({ json: { account: null, csrfToken: null, providers: [{ id: "passkey", label: "Passkey" }] } }));
    await page.goto("/account");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Save my stuff" }) });
    await expect(form).toContainText("By saving your stuff you agree to the Terms and the Privacy Policy");
    await expect(form.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/legal/terms");
    await expect(form.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/legal/privacy");
    await page.screenshot({ path: `${OUT}/signup-consent-${label}.png` });
  });

  test(`a game page lists its asset licences (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockGame(page);
    await page.goto("/gallery/glow-garden");
    await expect(page.getByRole("heading", { level: 1, name: "Glow garden" })).toBeVisible();
    await page.locator("summary", { hasText: "Licences" }).click();
    const list = page.getByRole("list", { name: "Asset licences" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText("BuildParty placeholder");
    await list.scrollIntoViewIfNeeded();
    await noHorizontalScroll(page);
    await page.screenshot({ path: `${OUT}/game-licences-${label}.png` });
  });
}

async function mockGame(page: Page) {
  const game = {
    slug: "glow-garden",
    title: "Glow garden",
    pitch: "Grow glowing mushrooms with friends at night.",
    tags: ["cozy"],
    contentLevel: "everyone",
    plays: 12,
    remixes: 1,
    makers: ["Ana", "Ben"],
    publishedAt: Date.UTC(2026, 11, 17),
    version: "v3",
    versions: [{ version: "v3", at: Date.UTC(2026, 11, 17), playUrl: "/play/glow-garden--v3/", current: true }],
    playUrl: "/play/glow-garden--v3/",
    credits: [],
    canReport: false,
    canEdit: false,
  };
  const recipe = {
    version: "v3",
    lanes: [],
    planHistory: [],
    versions: [],
    playtests: [],
    styleFrames: [],
    prompts: [],
    assets: [
      { file: "assets/mushroom.png", license: "BuildParty placeholder: drawn locally from the style bible, no third-party rights, free for any use" },
      { file: "assets/lamp.png", license: "BuildParty placeholder: drawn locally from the style bible, no third-party rights, free for any use" },
      { file: "assets/sky.png", license: "FLUX.1 [schnell] (Apache-2.0) on fal.ai: commercial use allowed" },
    ],
  };
  await page.route(/\/api\/gallery\/glow-garden\/recipe/, (r) => r.fulfill({ json: { recipe } }));
  await page.route(/\/api\/gallery\/glow-garden(\?|$)/, (r) => r.fulfill({ json: { game } }));
}
