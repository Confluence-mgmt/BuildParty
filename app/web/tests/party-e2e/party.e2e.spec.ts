// T-15 acceptance: three friends in three browsers (host on desktop, two
// friends on phones) against the real party server with the real agents and
// mocked models: join by link, chat and pitch, merge and vote, GameSoul,
// realize votes with style frames, lanes, plan approval, a dry harness build
// on a kit, and all three see the play link. Records a video per browser and
// screenshots of each step on phone and desktop (test-results/party-e2e).
import { mkdirSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const SHOTS = "test-results/party-e2e/screens";
const VIDEOS = "test-results/party-e2e/videos";
mkdirSync(SHOTS, { recursive: true });

interface Person {
  name: string;
  page: Page;
  ctx: BrowserContext;
  phone: boolean;
}

async function person(browser: Browser, name: string, phone: boolean): Promise<Person> {
  const ctx = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    recordVideo: { dir: VIDEOS, size: phone ? PHONE : { width: 1280, height: 800 } },
  });
  return { name, ctx, page: await ctx.newPage(), phone };
}

async function shot(p: Person, step: string) {
  await p.page.screenshot({ path: `${SHOTS}/${step}-${p.name.toLowerCase()}-${p.phone ? "phone" : "desktop"}.png`, fullPage: p.phone });
}

async function tab(p: Person, name: "Buddy chat" | "Board" | "Party") {
  if (p.phone) await p.page.getByRole("tab", { name }).click();
}

function chatLog(p: Person) {
  return p.page.getByRole("log", { name: /Chat with/ });
}

/** Talk to the buddy until this person's pitch is on the Board: warm-up, pitch, defaults, then yes. */
async function pitch(p: Person, idea: string) {
  await tab(p, "Buddy chat");
  const script = ["I like cozy games", idea, "ok", "ok", "ok", "ok", "ok", "ok"];
  const input = p.page.getByPlaceholder(/^Message /);
  for (let i = 0; i < 20; i++) {
    const texts = await chatLog(p).locator("li").allInnerTexts();
    const last = texts.filter((t) => t.trim()).at(-1) ?? "";
    if (/posted|on the Board/i.test(last) && i > 2) break;
    const say = /May I post/i.test(last) ? "yes" : (script.shift() ?? "ok");
    const before = texts.length;
    // The server lets each friend send a buddy message every 2 s (burst 3): type like a person.
    if (i >= 2) await p.page.waitForTimeout(2_100);
    await input.fill(say);
    await p.page.getByRole("button", { name: "Send" }).click();
    await expect.poll(async () => (await chatLog(p).locator("li").count()) > before + 1, { timeout: 20_000 }).toBe(true);
    if (say === "yes") break;
  }
}

test("three friends: hello to an approved plan to a play link", async ({ browser }) => {
  const ana = await person(browser, "Ana", false);
  const ben = await person(browser, "Ben", true);
  const cy = await person(browser, "Cy", true);
  const all = [ana, ben, cy];

  // --- the host starts a party (mode picked at creation) and shares the link
  await ana.page.goto("/");
  await ana.page.getByLabel("Your name").fill("Ana");
  await ana.page.getByRole("radio", { name: /Everyone pitches/ }).check();
  await shot(ana, "01-start");
  await ana.page.getByRole("button", { name: "Start a party" }).click();
  await expect(ana.page).toHaveURL(/\/party\/p_\w+$/);
  const invite = await ana.page.getByLabel("Invite link").inputValue();

  // --- two friends join by the link on their phones
  for (const f of [ben, cy]) {
    await f.page.goto(invite);
    await expect(f.page.getByRole("heading", { name: /Join Ana's party/ })).toBeVisible();
    await f.page.getByLabel("Your name").fill(f.name);
    await f.page.getByRole("button", { name: "Join" }).click();
    await expect(f.page.getByRole("tablist")).toBeVisible();
  }
  await expect(ana.page.locator(".members .member")).toHaveCount(3);
  await shot(ana, "02-lobby");
  await shot(ben, "02-lobby");

  // --- ideate: the host starts it; everyone pitches through their buddy
  await ana.page.getByRole("button", { name: "Start ideate" }).click();
  for (const p of all) await expect(p.page.getByRole("banner", { name: "Phase" })).toContainText("Ideate together");
  await pitch(ana, "A cozy co-op game where we grow glowing mushrooms in a cave");
  await pitch(ben, "A top-down arena where we hold off a swarm of tiny robots");
  await shot(ben, "03-buddy-chat");
  await pitch(cy, "A puzzle game where we push crates onto plates to open doors");

  // --- the Director merges; everyone votes for the first merged card
  await expect(ana.page.getByRole("banner", { name: "Phase" })).toContainText("Vote for the game", { timeout: 30_000 });
  // The fake Director titles every merge alike, so pick the first merged card by its id.
  const mergedId = await ana.page.locator("article.card-merged").first().getAttribute("data-card-id");
  await shot(ana, "04-merged-vote");
  for (const p of all) {
    await tab(p, "Board");
    await p.page.locator(`article[data-card-id="${mergedId}"]`).getByRole("button", { name: /^Vote up / }).click();
  }
  await shot(cy, "04-merged-vote");

  // --- GameSoul written, realize: every question is a quick group vote
  for (const p of all) await expect(p.page.getByRole("banner", { name: "Phase" })).toContainText("Realize together", { timeout: 30_000 });
  let sawStyles = false;
  for (let i = 0; i < 10; i++) {
    const vote = ana.page.getByRole("region", { name: "Group vote" });
    const approve = ana.page.getByRole("region", { name: /Approve the plan/ });
    await expect(vote.or(approve)).toBeVisible({ timeout: 30_000 });
    if (await approve.isVisible()) break;
    const question = (await vote.locator(".question").innerText()).trim();
    if (await vote.getByRole("img", { name: /Style a/ }).isVisible()) {
      sawStyles = true;
      await expect(vote.getByRole("img")).toHaveCount(3);
      await shot(ana, "05-style-vote");
      await tab(ben, "Board");
      await shot(ben, "05-style-vote");
    }
    for (const p of all) {
      await tab(p, "Board");
      const v = p.page.getByRole("region", { name: "Group vote" });
      if (!(await v.isVisible())) continue;
      if ((await v.locator(".question").innerText()).trim() !== question) continue;
      await v.getByRole("button", { name: /^Vote a: / }).click();
    }
    await expect(ana.page.getByRole("region", { name: "Group vote" }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 20_000 });
  }
  expect(sawStyles, "the style vote showed three style frames").toBe(true);

  // --- lanes: Cy claims a lane
  await tab(cy, "Board");
  // The fake Producer leaves lanes with the Director, so there is always one to claim.
  const claim = cy.page.getByRole("button", { name: /^Claim / }).first();
  await expect(claim).toBeVisible();
  const lane = (await claim.getAttribute("aria-label"))!.replace(/^Claim /, "");
  await claim.click();
  await expect(cy.page.getByRole("button", { name: `Release ${lane}` })).toBeVisible();
  await shot(cy, "06-lanes");

  // --- the plan: a majority approves
  await shot(ana, "07-plan-approval");
  for (const p of [ana, ben]) {
    await tab(p, "Board");
    await p.page.getByRole("region", { name: /Approve the plan/ }).getByRole("button", { name: "Approve plan" }).click();
  }

  // --- the dry build runs the harness on each task; everyone gets the play link
  for (const p of all) await expect(p.page.getByRole("link", { name: "Play the game" })).toBeVisible({ timeout: 180_000 });
  await tab(ben, "Board");
  await expect(ben.page.getByRole("img", { name: "build: pass" }).first()).toBeVisible();
  await shot(ana, "08-built");
  await shot(ben, "08-built");
  await shot(cy, "08-built");
  const href = await cy.page.getByRole("link", { name: "Play the game" }).getAttribute("href");
  expect(href).toMatch(/\/play\/[a-z0-9-]+\/$/);
  const play = await cy.ctx.newPage();
  await play.goto(href!);
  await expect(play.getByText(/Dry build/)).toBeVisible();
  await play.screenshot({ path: `${SHOTS}/09-play-cy-phone.png` });

  for (const p of all) await p.ctx.close();
});
