import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { MOCK, PHONE, friendJoins, hostStarts } from "./helpers";

// Phone and desktop screenshots of a seeded party for the PR (T-11 acceptance).
// Written to app/web/screenshots/ (git-ignored); copy the ones for the PR.
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";

test("phone and desktop screenshots", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana");
  await ana.getByLabel("Message your buddy").fill("a cozy game where we grow glowing mushrooms");
  await ana.getByRole("button", { name: "Send" }).click();
  await expect(ana.getByRole("log").getByText(/mock buddy/)).toBeVisible();
  await ana.getByLabel("Message your buddy").fill("pitch: Spore market - trade glowing spores with friends at night");
  await ana.getByRole("button", { name: "Send" }).click();
  await expect(ana.getByRole("log").getByText(/Posted/)).toBeVisible();
  await host.page.request.post(`${MOCK}/mock/parties/${host.partyId}/seed`);
  await expect(host.page.getByRole("article", { name: "Glow bots" })).toBeVisible();

  await host.page.screenshot({ path: `${OUT}/desktop.png` });
  await ana.screenshot({ path: `${OUT}/phone-chat.png` });
  await ana.getByRole("tab", { name: "Board" }).click();
  await expect(ana.getByRole("article", { name: "Glow bots" })).toBeVisible();
  await ana.screenshot({ path: `${OUT}/phone-board.png` });
  await ana.screenshot({ path: `${OUT}/phone-board-full.png`, fullPage: true });
  await ana.getByRole("tab", { name: "Party" }).click();
  await ana.screenshot({ path: `${OUT}/phone-party.png`, fullPage: true });
  expect(ana.viewportSize()).toEqual(PHONE);
});
