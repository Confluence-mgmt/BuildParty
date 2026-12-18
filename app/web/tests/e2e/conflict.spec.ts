import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { friendJoins, hostStarts, MOCK, noHorizontalScroll } from "./helpers";

// T-51b: the Board's conflict card at phone size (360 px). The mock party
// server posts a lane disagreement like the real one (server/app/src/conflicts.ts):
// Sam's "Slower hero" against the host's "Faster hero". Sam's buddy asks, the
// card shows both sides' lines, Sam taps his pick, the host taps hers, and the
// card shows what was kept. The real flow (leader, vote, timeout, undo) is
// covered by server/app/tests/conflicts.test.ts.
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";

test("phone: the conflict card fits, says who wants what, and an owner picks with one tap", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostStarts(browser);
  const sam = await friendJoins(browser, host.invite, "Sam");
  const r = await sam.request.post(`${MOCK}/mock/parties/${host.partyId}/conflict`);
  expect(r.ok()).toBe(true);
  // The buddy asks in chat (the default tab on a phone).
  await expect(sam.getByText(/Which version should the game keep/)).toBeVisible();
  await sam.getByRole("tab", { name: /^(Board|Stage)$/ }).click();
  const card = sam.locator(".conflict-card");
  await expect(card.getByRole("heading", { name: "Two lanes changed the same thing" })).toBeVisible();
  await expect(card.getByText(/Sam wants "Slower hero", Mike wants "Faster hero"/)).toBeVisible();
  await expect(card.getByLabel("Sam's version")).toHaveText("const SPEED := 120.0");
  await expect(card.getByLabel("Mike's version")).toHaveText("const SPEED := 300.0");
  await expect(card.getByText("const SPEED := 200.0")).toBeVisible();
  await expect(card.locator(".conflict-countdown")).toHaveText(/^[23]:\d\d$/);
  await noHorizontalScroll(sam);
  for (const name of ["Keep mine", "Keep theirs", "Either is fine"]) {
    const b = await card.getByRole("button", { name }).boundingBox();
    expect(b!.height, `${name} is a 48 px tap target`).toBeGreaterThanOrEqual(47.5);
    expect(b!.x + b!.width).toBeLessThanOrEqual(360);
  }
  await card.scrollIntoViewIfNeeded();
  await sam.screenshot({ path: `${OUT}/T-51b-conflict-card-phone.png`, fullPage: true });
  await card.getByRole("button", { name: "Keep mine" }).click();
  await expect(card.getByText("1 answered.")).toBeVisible();
  // The host answers from the desktop; the card closes for both.
  await host.page.locator(".conflict-card").getByRole("button", { name: "Keep theirs" }).click();
  await expect(card.getByRole("status")).toContainText('Kept "Slower hero" (Sam), decided by the two owners');
  await noHorizontalScroll(sam);
  await sam.screenshot({ path: `${OUT}/T-51b-conflict-decided-phone.png`, fullPage: true });
});
