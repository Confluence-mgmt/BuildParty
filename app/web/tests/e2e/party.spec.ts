import { expect, test } from "@playwright/test";
import { friendJoins, hostStarts, noHorizontalScroll } from "./helpers";

test("two browsers join; both see a new card and the votes update live", async ({ browser }) => {
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana");

  // The host sees Ana arrive.
  const members = host.page.getByRole("region", { name: "Members" });
  await expect(members.getByRole("listitem", { name: /^Ana/ })).toBeVisible();

  // Ana tells her (mock) buddy a pitch; it lands on the Board for both.
  await ana.getByLabel("Message your buddy").fill("pitch: Glow garden - grow glowing mushrooms at night");
  await ana.getByRole("button", { name: "Send" }).click();
  await expect(ana.getByRole("log").getByText(/Posted "Glow garden"/)).toBeVisible();
  const hostCard = host.page.getByRole("article", { name: "Glow garden" });
  await expect(hostCard).toBeVisible();
  await expect(hostCard.getByText("Ana")).toBeVisible();

  await ana.getByRole("tab", { name: "Board" }).click();
  const anaCard = ana.getByRole("article", { name: "Glow garden" });
  await expect(anaCard).toBeVisible();

  // Votes update live in both directions.
  await hostCard.getByRole("button", { name: "Vote up Glow garden" }).click();
  await expect(anaCard.getByRole("img", { name: /^Score/ })).toHaveText("1");
  await anaCard.getByRole("button", { name: "Vote up Glow garden" }).click();
  await expect(hostCard.getByRole("img", { name: /^Score/ })).toHaveText("2");
  await expect(anaCard.getByRole("button", { name: "Vote up Glow garden" })).toHaveAttribute("aria-pressed", "true");
  await anaCard.getByRole("button", { name: "Vote down Glow garden" }).click();
  await expect(hostCard.getByRole("img", { name: /^Score/ })).toHaveText("0");

  // A card posted from elsewhere (the server side) shows up live too.
  await host.page.request.post(`http://localhost:${process.env.BP_MOCK_PORT ?? 2567}/mock/parties/${host.partyId}/cards`, {
    data: { title: "Robot swarm", oneLine: "Hold off tiny robots" },
  });
  await expect(ana.getByRole("article", { name: "Robot swarm" })).toBeVisible();
  await expect(host.page.getByRole("article", { name: "Robot swarm" })).toBeVisible();

  // The host moves the phase; Ana sees it.
  await host.page.getByRole("button", { name: "Start ideate" }).click();
  await ana.getByRole("tab", { name: "Party" }).click();
  await expect(ana.getByText("Phase:")).toContainText("ideate");

  // A reload keeps Ana as the same member (member token in localStorage).
  await ana.reload();
  await ana.getByRole("tab", { name: "Party" }).click();
  await expect(ana.getByRole("region", { name: "Members" }).getByRole("listitem", { name: /^Ana \(you\)/ })).toBeVisible();
  await expect(members.getByRole("listitem")).toHaveCount(2);
});

test("works at 360 px wide: no sideways scroll on any tab, keyboard reaches the tabs", async ({ browser }) => {
  const host = await hostStarts(browser);
  await host.page.request.post(`http://localhost:${process.env.BP_MOCK_PORT ?? 2567}/mock/parties/${host.partyId}/seed`);
  const raj = await friendJoins(browser, host.invite, "Raj");
  for (const tab of ["Buddy chat", "Board", "Party"]) {
    await raj.getByRole("tab", { name: tab }).click();
    await expect(raj.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await noHorizontalScroll(raj);
  }
  await raj.getByRole("tab", { name: "Party" }).focus();
  await raj.keyboard.press("ArrowLeft");
  await expect(raj.getByRole("tab", { name: "Board" })).toBeFocused();
  await expect(raj.getByRole("region", { name: "Lanes" })).toBeVisible();
  await expect(raj.getByRole("button", { name: /voice later/i })).toHaveCount(0);
  await raj.getByRole("tab", { name: "Buddy chat" }).click();
  await expect(raj.getByRole("button", { name: /voice later/i })).toBeDisabled();
});

test("a bad invite says so", async ({ page }) => {
  await page.goto("/join/not-a-real-token");
  // T-43: the friendly "invite expired" page with one next step.
  await expect(page.getByRole("heading", { name: "This invite has expired" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start your own party" })).toBeVisible();
});
