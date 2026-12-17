// T-27 acceptance: accounts with passkeys in real Chrome, using the Chrome
// DevTools WebAuthn virtual authenticator, against the real party server.
// A guest joins a party, taps "Save my stuff" (one passkey, the seat is
// claimed), sees My games, signs out, signs in with the passkey on a second
// browser (the passkey synced there), and continues the party as the same
// member. Screenshots in test-results/party-e2e/screens/account-*.png.
import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type CDPSession, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const SHOTS = "test-results/party-e2e/screens";
mkdirSync(SHOTS, { recursive: true });

/** A Chrome virtual authenticator: a platform passkey (fingerprint) that always says yes. */
async function passkeyDevice(ctx: BrowserContext, page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { cdp, id: authenticatorId };
}

test("a guest saves their stuff with a passkey, signs in elsewhere and continues", async ({ browser }) => {
  // --- Ana hosts (desktop); Ben joins as a guest on his phone.
  const anaCtx = await browser.newContext({ viewport: DESKTOP });
  const ana = await anaCtx.newPage();
  await ana.goto("/");
  await ana.getByRole("button", { name: "Start a party" }).click();
  await ana.getByLabel("Your name").fill("Ana");
  await ana.getByRole("button", { name: "Open my lobby" }).click();
  await expect(ana).toHaveURL(/\/party\/p_\w+$/);
  const partyUrl = new URL(ana.url()).pathname;
  const invite = await ana.getByLabel("Invite link").inputValue();

  const benCtx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  const ben = await benCtx.newPage();
  const benKey = await passkeyDevice(benCtx, ben);
  await ben.goto(invite);
  await ben.getByLabel("Your name").fill("Ben");
  await ben.getByRole("button", { name: "Join" }).click();
  await expect(ben).toHaveURL(new RegExp(`${partyUrl}$`));
  await ben.getByRole("tab", { name: "Party" }).click();
  await expect(ben.locator(".members li").filter({ hasText: "Ben" })).toHaveCount(1);
  // Seated: the server's welcome gave this browser its member token.
  await ben.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("buildparty.seat.") && /memberToken/.test(localStorage.getItem(k) ?? "")));

  // --- Save my stuff: one passkey makes the account and claims the guest seat.
  await ben.getByRole("link", { name: "Save my stuff" }).click();
  await expect(ben.getByRole("heading", { name: "Save my stuff" })).toBeVisible();
  await expect(ben.getByLabel("Your name")).toHaveValue("Ben");
  await expect(ben.getByText("Brings along 1 party from this browser.")).toBeVisible();
  await ben.screenshot({ path: `${SHOTS}/account-01-save-my-stuff-phone.png` });
  await ben.getByRole("button", { name: "Save my stuff" }).click();
  await expect(ben).toHaveURL(/\/me\/games$/);
  const row = ben.getByRole("listitem", { name: "Ana's party" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Joined as Ben");
  await expect(row).toContainText("last played");
  await ben.screenshot({ path: `${SHOTS}/account-02-my-games-phone.png` });
  const creds = await benKey.cdp.send("WebAuthn.getCredentials", { authenticatorId: benKey.id });
  expect(creds.credentials).toHaveLength(1);
  expect(creds.credentials[0]!.isResidentCredential).toBe(true);

  // --- Sign out, then sign back in with the passkey on the same phone.
  await ben.goto("/account");
  await expect(ben.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(ben.getByText("1 passkey")).toBeVisible();
  await ben.screenshot({ path: `${SHOTS}/account-03-account-phone.png` });
  await ben.getByRole("button", { name: "Sign out" }).click();
  await expect(ben.getByRole("heading", { name: "Save my stuff" })).toBeVisible();
  await ben.getByRole("button", { name: /sign in with a passkey/ }).click();
  await expect(ben).toHaveURL(/\/me\/games$/);
  await expect(ben.getByRole("listitem", { name: "Ana's party" })).toBeVisible();

  // --- A second browser (Ben's laptop) where the passkey has synced: sign in, My games, Continue.
  const laptopCtx = await browser.newContext({ viewport: DESKTOP });
  const laptop = await laptopCtx.newPage();
  const laptopKey = await passkeyDevice(laptopCtx, laptop);
  // Synced as it is now (with the phone's latest signature counter).
  const synced = await benKey.cdp.send("WebAuthn.getCredentials", { authenticatorId: benKey.id });
  await laptopKey.cdp.send("WebAuthn.addCredential", { authenticatorId: laptopKey.id, credential: synced.credentials[0]! });
  await laptop.goto("/me/games");
  await expect(laptop.getByRole("link", { name: "Save my stuff or sign in" })).toBeVisible();
  await laptop.getByRole("link", { name: "Save my stuff or sign in" }).click();
  await laptop.getByRole("button", { name: /sign in with a passkey/ }).click();
  await expect(laptop).toHaveURL(/\/me\/games$/);
  const laptopRow = laptop.getByRole("listitem", { name: "Ana's party" });
  await expect(laptopRow).toContainText("Joined as Ben");
  await laptop.screenshot({ path: `${SHOTS}/account-04-my-games-desktop.png` });
  await laptopRow.getByRole("button", { name: "Continue" }).click();
  await expect(laptop).toHaveURL(new RegExp(`${partyUrl}$`));
  // Same member, not a new seat: the party still has two people, Ben once.
  const members = laptop.locator(".members li");
  await expect(members).toHaveCount(2);
  await expect(members.filter({ hasText: "Ben" })).toHaveCount(1);
  await expect(members.filter({ hasText: "Ben" })).toContainText("you");
  await laptop.screenshot({ path: `${SHOTS}/account-05-continued-desktop.png` });

  for (const c of [anaCtx, benCtx, laptopCtx]) await c.close();
});
