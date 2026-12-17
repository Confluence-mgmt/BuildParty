// T-30 acceptance: a published game's remix page (where the gallery's Remix
// button leads), Remix, then the new party's lobby with the original's pitch
// loaded; starting ideate puts the original on the Board as the base pitch.
// Real party server, real agents, fake models ($0). The published game is
// seeded into the server's games folder (T-29's publish flow replaces that).
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const SHOTS = "test-results/party-e2e/screens";
mkdirSync(SHOTS, { recursive: true });
const PITCH = "A puzzle game where you push crates onto plates to open the doors before the timer runs out";

test("remix a published game: remix page, Remix, lobby with the original's pitch, then the Director's base card", async ({ browser }) => {
  test.setTimeout(180_000);
  const data = process.env.BP_PARTY_E2E_DATA;
  expect(data, "playwright.party.config.ts sets the shared data folder").toBeTruthy();
  const seeded = spawnSync("node", ["--import", "tsx", "bin/seed-demo.ts", join(data!, "games")], { cwd: resolve("../../server/remix"), encoding: "utf8" });
  expect(seeded.status, seeded.stderr).toBe(0);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto("/remix/crate-quest?version=bp-v1");
  await expect(page.getByRole("heading", { name: "Crate Quest" })).toBeVisible();
  await expect(page.getByText(PITCH)).toBeVisible();
  await expect(page.getByText("Made by Ana, Ben")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Remixes (0)" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/30-remix-page-gus-phone.png`, fullPage: true });

  await page.getByLabel("Your name").fill("Gus");
  await page.getByRole("button", { name: "Remix" }).click();
  await expect(page).toHaveURL(/\/party\/[^/]+$/);
  const banner = page.getByRole("region", { name: "Remixing" });
  await expect(banner).toContainText("Remixing Crate Quest by Ana, Ben");
  await expect(banner).toContainText(PITCH);
  await page.screenshot({ path: `${SHOTS}/31-remix-lobby-gus-phone.png`, fullPage: true });

  // Ideate: the Director opens with the original as the base pitch and asks what to change.
  await page.getByRole("tab", { name: "Party" }).click();
  await page.getByRole("button", { name: "Start ideate" }).click();
  await page.getByRole("tab", { name: "Board" }).click();
  await expect(page.getByRole("article", { name: "Remix: Crate Quest" })).toContainText(PITCH, { timeout: 30_000 });
  await expect(page.getByRole("banner", { name: "Phase" })).toContainText("Remix: tell your buddy what to change");
  await page.screenshot({ path: `${SHOTS}/32-remix-ideate-gus-phone.png`, fullPage: true });
  // The Director's own line, in the Party tab's status list.
  await page.getByRole("tab", { name: "Party" }).click();
  await expect(page.getByText(/Here's what this game is: "Crate Quest".*What do you want to change\?/)).toBeVisible();

  // The original now counts one remix.
  const info = await page.request.get("/games/crate-quest/remix-info");
  expect((await info.json()).remixCount).toBe(1);
  await ctx.close();
});
