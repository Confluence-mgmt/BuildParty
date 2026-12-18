// T-29 acceptance: publish a game, then find it logged out, play it and view
// its recipe, in real Chrome against the real party server. The host signs up
// with a passkey (DevTools virtual authenticator) that claims their party
// seat, publishes the seeded game's playtest version from /me/publish; a
// logged-out phone finds it in the gallery, presses Play (the build runs in a
// sandboxed frame in place) and opens the Recipe tab. Screenshots in
// test-results/party-e2e/screens/gallery-*.png.
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const SHOTS = "test-results/party-e2e/screens";
mkdirSync(SHOTS, { recursive: true });

test("a host publishes; a logged-out friend finds it, plays it and reads its recipe", async ({ browser }) => {
  const seed = JSON.parse(readFileSync(resolve("test-results/party-e2e/gallery-seed.json"), "utf8")) as { partyId: string; hostToken: string; slug: string };

  // --- Ana (the host) on desktop: her browser holds the party's host seat.
  const anaCtx = await browser.newContext({ viewport: DESKTOP });
  await anaCtx.addInitScript(([partyId, hostToken]) => {
    if (!localStorage.getItem(`buildparty.seat.${partyId}`)) localStorage.setItem(`buildparty.seat.${partyId}`, JSON.stringify({ name: "Ana", hostToken }));
  }, [seed.partyId, seed.hostToken]);
  const ana = await anaCtx.newPage();
  const cdp = await anaCtx.newCDPSession(ana);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  // Publishing needs an account: signed out, the publish page says so.
  await ana.goto("/me/publish");
  await ana.getByRole("link", { name: "Save my stuff or sign in" }).click();
  await expect(ana.getByLabel("Your name")).toHaveValue("Ana");
  await ana.getByRole("button", { name: "Save my stuff" }).click();
  await expect(ana).toHaveURL(/\/me\/games$/);

  await ana.goto("/me/publish");
  const row = ana.getByRole("listitem", { name: "Lantern League" });
  await expect(row).toContainText("Not published");
  await row.getByRole("button", { name: "Publish" }).click();
  await expect(ana.getByLabel("Version")).toHaveValue("bp-v1");
  await expect(ana.getByLabel("Title")).toHaveValue("Lantern League");
  await expect(ana.getByLabel("One-line pitch")).toHaveValue(/Carry your lantern/);
  await ana.getByLabel(/Tags/).fill("co-op, cozy");
  await ana.getByLabel(/^Public/).check();
  await ana.screenshot({ path: `${SHOTS}/gallery-01-publish-ana-desktop.png`, fullPage: true });
  await ana.getByRole("button", { name: "Publish", exact: true }).click();
  await ana.getByRole("status").getByRole("link", { name: "Open the game page" }).click();
  await expect(ana).toHaveURL(new RegExp(`/gallery/${seed.slug}$`));
  await expect(ana.getByRole("heading", { name: "Lantern League" })).toBeVisible();
  await expect(ana.getByText("Visible to: everyone (listed)")).toBeVisible();
  await ana.screenshot({ path: `${SHOTS}/gallery-02-game-page-ana-desktop.png` });

  // --- A friend on a phone, logged out, never in the party.
  const phoneCtx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const phone = await phoneCtx.newPage();
  await phone.goto("/");
  await phone.getByRole("link", { name: "Browse games" }).click();
  await expect(phone).toHaveURL(/\/gallery$/);
  await phone.getByLabel("Search games").fill("lantern");
  await phone.getByRole("button", { name: "Search" }).click();
  const card = phone.getByRole("list", { name: "Games" }).getByRole("link", { name: "Lantern League" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("by Ana, Ben");
  await phone.screenshot({ path: `${SHOTS}/gallery-03-gallery-phone.png` });
  await card.click();
  await expect(phone.getByRole("heading", { name: "Lantern League" })).toBeVisible();
  await expect(phone.getByTestId("hero-makers")).toContainText("Ana, Ben");
  await phone.getByTestId("tab-credits").click();
  await expect(phone.getByTestId("credits")).toContainText("Ana, Ben");
  await expect(phone.getByRole("link", { name: "Download project" })).toHaveAttribute("href", `/games/${seed.slug}/export?version=bp-v1`);

  // Play: the build runs in place, in a sandboxed frame without the site's storage or cookies.
  await phone.getByRole("button", { name: "▶ Play" }).click();
  const game = phone.frameLocator(`iframe[title="Lantern League (playing)"]`);
  await expect(game.locator("#who")).toHaveText("Lantern League is running");
  await expect(game.locator("#who")).toHaveAttribute("data-storage", "sandboxed");
  await phone.screenshot({ path: `${SHOTS}/gallery-04-playing-phone.png` });

  // The Recipe tab: how it was made, nothing private.
  await phone.getByRole("tab", { name: "Recipe" }).click();
  const soul = phone.getByRole("region", { name: "GameSoul" });
  await expect(soul).toContainText("Carry your lantern through the dark maze");
  await expect(phone.getByRole("region", { name: "Plan" })).toContainText("Ana directed this: rooms and lantern posts");
  await expect(phone.getByRole("region", { name: "Assets" })).toContainText("CC0 (made by BuildParty)");
  await expect(phone.getByAltText("Style frame frame-1.png")).toBeVisible();
  await expect(phone.locator("body")).not.toContainText("PLANTED-CHAT");
  await phone.screenshot({ path: `${SHOTS}/gallery-05-recipe-phone.png`, fullPage: true });

  // The play was counted once for this phone.
  await phone.goto(`/gallery/${seed.slug}`);
  await expect(phone.getByTestId("game-stats")).toContainText("1 play");

  // A shared link unfurls: server-rendered title, description and cover.
  const html = await (await phone.request.get(`/gallery/${seed.slug}`)).text();
  expect(html).toContain("<title>Lantern League on BuildParty</title>");
  expect(html).toMatch(/<meta property="og:image" content="http:\/\/localhost:\d+\/gallery-covers\/lantern-league\/[A-Za-z0-9_-]+\.png">/);

  // --- Ana unpublishes: the phone's link stops working.
  await ana.goto(`/me/publish?game=${seed.slug}`);
  await ana.getByRole("button", { name: "Unpublish" }).click();
  await expect(ana.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
  await phone.goto(`/gallery/${seed.slug}`);
  // T-43: the friendly "game hidden" page.
  await expect(phone.getByRole("heading", { name: "This game is hidden" })).toBeVisible();

  await anaCtx.close();
  await phoneCtx.close();
});
