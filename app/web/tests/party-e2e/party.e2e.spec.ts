// T-15 acceptance: three friends in three browsers (host on desktop, two
// friends on phones) against the real party server with the real agents and
// mocked models: join by link, chat and pitch, merge and vote, GameSoul,
// realize votes with style frames, lanes, plan approval, a dry harness build
// on a kit, and all three see the play link. Records a video per browser and
// screenshots of each step on phone and desktop (test-results/party-e2e).
// T-16 adds the playtest: the Playtest button, the frozen version's link,
// feedback in chat and in the form, the next sprint with its notes, approval,
// a second build, version history and the host's rollback.
import { mkdirSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** Realize votes: most questions are the "Group vote"; the art style is UI-3's hidden style vote ("Pick a look"). */
const REALIZE_VOTE = /^(Group vote|Pick a look)$/;
const REALIZE_PICK_A = /^(Vote a|Pick style a): /;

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

// UI-1: phone tabs are Buddy, Stage and Party, found by test id.
const SHELL_TAB = { "Buddy chat": "tab-buddy", Board: "tab-stage", Party: "tab-party" } as const;

/** UI-4: friends tap I'm in, then the host locks the plan in. */
async function lockIn(host: Person, friends: Person[]) {
  for (const p of friends) {
    await tab(p, "Board");
    const plan = p.page.getByTestId("plan-view");
    await expect(plan).toBeVisible({ timeout: 30_000 });
    await plan.getByTestId("im-in").click();
    await expect(plan.getByTestId("im-in")).toHaveAttribute("aria-pressed", "true");
  }
  await tab(host, "Board");
  const lock = host.page.getByTestId("plan-view").getByTestId("lock-in");
  await expect(lock).toBeEnabled({ timeout: 15_000 });
  await lock.click();
  await expect(host.page.getByTestId("plan-view")).toHaveCount(0, { timeout: 15_000 });
}

/** UI-4: records every column each lane card shows on this page (dry builds can move faster than polling). */
async function watchLanes(p: Person) {
  await p.page.evaluate(() => {
    const w = window as unknown as { __laneCols: Record<string, string[]> };
    w.__laneCols = {};
    const read = () => {
      for (const el of Array.from(document.querySelectorAll("[data-testid=lane-card]"))) {
        const id = el.getAttribute("data-lane-id")!;
        const col = el.getAttribute("data-column")!;
        const seen = (w.__laneCols[id] ??= []);
        if (seen.at(-1) !== col) seen.push(col);
      }
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-column"] });
  });
}

async function tab(p: Person, name: "Buddy chat" | "Board" | "Party") {
  if (p.phone) await p.page.getByTestId(SHELL_TAB[name]).click();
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
    const texts = await chatLog(p).getByTestId("chat-msg").allInnerTexts();
    const last = texts.filter((t) => t.trim()).at(-1) ?? "";
    if (/posted|on the Board/i.test(last) && i > 2) break;
    const say = /May I post/i.test(last) ? "yes" : (script.shift() ?? "ok");
    const before = texts.length;
    // The server lets each friend send a buddy message every 2 s (burst 3): type like a person.
    if (i >= 2) await p.page.waitForTimeout(2_100);
    await input.fill(say);
    await p.page.getByRole("button", { name: "Send" }).click();
    await expect.poll(async () => (await chatLog(p).getByTestId("chat-msg").count()) > before + 1, { timeout: 20_000 }).toBe(true);
    if (say === "yes") break;
  }
}

test("three friends: hello to an approved plan to a play link, then a playtest and the next sprint", async ({ browser }) => {
  const ana = await person(browser, "Ana", false);
  const ben = await person(browser, "Ben", true);
  const cy = await person(browser, "Cy", true);
  const all = [ana, ben, cy];

  // --- the host starts a party (mode picked at creation) and shares the link
  await ana.page.goto("/");
  await ana.page.getByRole("button", { name: "Start a party" }).click();
  await ana.page.getByLabel("Your name").fill("Ana");
  await ana.page.getByText(/How will you decide\?/).click();
  await ana.page.getByRole("radio", { name: /Everyone pitches/ }).check();
  await shot(ana, "01-start");
  await ana.page.getByRole("button", { name: "Open my lobby" }).click();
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
  await expect(ana.page.getByTestId("seat-filled")).toHaveCount(3);
  await shot(ana, "02-lobby");
  await shot(ben, "02-lobby");

  // --- ideate: the host starts it; everyone pitches through their buddy
  await ana.page.getByTestId("start-phase").click();
  for (const p of all) await expect(p.page.getByTestId("phase-banner")).toContainText("Ideate together");
  await pitch(ana, "A cozy co-op game where we grow glowing mushrooms in a cave");
  await pitch(ben, "A top-down arena where we hold off a swarm of tiny robots");
  await shot(ben, "03-buddy-chat");
  await pitch(cy, "A puzzle game where we push crates onto plates to open doors");

  // --- the Director merges; everyone votes for the first merged card
  await expect(ana.page.getByTestId("phase-banner")).toContainText("Vote for the game", { timeout: 30_000 });
  // The fake Director titles every merge alike, so pick the first merged card by its id.
  const mergedId = await ana.page.locator('[data-testid="card"][data-kind="merged"]').first().getAttribute("data-card-id");
  await shot(ana, "04-merged-vote");
  for (const p of all) {
    await tab(p, "Board");
    await p.page.locator(`[data-card-id="${mergedId}"]`).getByTestId("vote-up").click();
  }
  await shot(cy, "04-merged-vote");

  // --- GameSoul written, realize: every question is a quick group vote
  for (const p of all) await expect(p.page.getByTestId("phase-banner")).toContainText("Realize together", { timeout: 30_000 });
  let sawStyles = false;
  for (let i = 0; i < 10; i++) {
    const vote = ana.page.getByRole("region", { name: REALIZE_VOTE });
    const approve = ana.page.getByRole("region", { name: /Lock in the plan/ });
    await expect(vote.or(approve)).toBeVisible({ timeout: 30_000 });
    if (await approve.isVisible()) break;
    const question = (await vote.locator(".question").innerText()).trim();
    if (await vote.getByTestId("style-card").first().isVisible()) {
      sawStyles = true;
      await expect(vote.getByTestId("style-card")).toHaveCount(3);
      await shot(ana, "05-style-vote");
      await tab(ben, "Board");
      await shot(ben, "05-style-vote");
    }
    for (const p of all) {
      await tab(p, "Board");
      // Wait for this friend's page to reach the same question: the host's page can be one patch ahead.
      const v = p.page.getByRole("region", { name: REALIZE_VOTE }).filter({ has: p.page.locator(".question", { hasText: question }) });
      if (!(await v.waitFor({ timeout: 15_000 }).then(() => true, () => false))) continue;
      await v.getByRole("button", { name: REALIZE_PICK_A }).click();
    }
    await expect(ana.page.getByRole("region", { name: REALIZE_VOTE }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 20_000 });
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

  // --- UI-4 ready-check: Ben and Cy tap I'm in, Ana locks it in; the lanes move through the columns (dry workers)
  await shot(ana, "07-plan-approval");
  await watchLanes(ana);
  await lockIn(ana, [ben, cy]);
  await shot(ana, "07b-locked-in");

  // --- the dry build runs the harness on each task; everyone gets the play link
  for (const p of all) await expect(p.page.getByRole("link", { name: "Play the game" })).toBeVisible({ timeout: 180_000 });
  // UI-4: every lane ended in Ready, after passing through earlier columns.
  await tab(ana, "Board");
  await expect(ana.page.getByTestId("build-lanes")).toBeVisible();
  const cols = await ana.page.evaluate(() => (window as unknown as { __laneCols: Record<string, string[]> }).__laneCols);
  expect(Object.keys(cols).length, "lanes seen on the build view").toBeGreaterThan(0);
  for (const [lane, seen] of Object.entries(cols)) {
    expect(seen.at(-1), `${lane} ends Ready`).toBe("ready");
    expect(seen.length, `${lane} moved through the columns: ${seen.join(" > ")}`).toBeGreaterThan(1);
  }
  // UI-10: built with every lane Ready, the lanes fold to one line; Show lanes opens them again.
  const n = Object.keys(cols).length;
  await expect(ana.page.getByTestId("build-lanes")).toContainText(`${n} of ${n} lanes ready`);
  await expect(ana.page.getByTestId("build-lanes").getByTestId("lane-card")).toHaveCount(0);
  await ana.page.getByTestId("build-lanes-toggle").click();
  await expect(ana.page.getByTestId("col-ready").getByTestId("lane-card")).toHaveCount(n);
  await shot(ana, "08a-lanes-ready");
  await tab(ben, "Board");
  await expect(ben.page.getByRole("img", { name: "build: pass" }).first()).toBeVisible();
  await shot(ana, "08-built");
  await shot(ben, "08-built");
  await shot(cy, "08-built");
  const href = await cy.page.getByRole("link", { name: "Play the game" }).getAttribute("href");
  // T-32a: Cy's own /play ticket rides in the link (a guest can open a private game's build).
  expect(href).toMatch(/\/play\/[a-z0-9-]+\/_t\/bpt1\.[^/]+\/$/);
  const play = await cy.ctx.newPage();
  await play.goto(href!);
  await expect(play.getByText(/Dry build/)).toBeVisible();
  await play.screenshot({ path: `${SHOTS}/09-play-cy-phone.png` });
  await play.close();

  // --- T-16 playtest: the host freezes version 1; everyone plays it; feedback; the next sprint
  const ptPanel = (p: Person) => p.page.getByRole("region", { name: /^Playtest/ });
  await ana.page.getByLabel("Play for").selectOption("1");
  await ana.page.getByTestId("playtest-start").click();
  for (const p of all) {
    await tab(p, "Board");
    // UI-5: the play-first stage: a big Play for the frozen version, plus a new-tab link.
    await expect(ptPanel(p).getByTestId("play-big")).toHaveText("Play version 1", { timeout: 20_000 });
  }
  expect(await cy.page.getByTestId("play-version-link").getAttribute("href")).toMatch(/--v1\/_t\/bpt1\.[^/]+\/$/);
  await shot(ana, "10-playtest");
  await shot(ben, "10-playtest");
  await ana.page.getByRole("button", { name: "End playtest" }).click();

  // Ana answers her buddy in chat; Ben and Cy use the form on their phones.
  await expect(chatLog(ana).getByTestId("chat-msg").last()).toContainText("Fun 1 to 5", { timeout: 15_000 });
  for (const [say, expectNext] of [["4", "One thing to change"], ["the jump feels too short, make it floatier", "OK to share"], ["yes", "Shared"]] as const) {
    await ana.page.waitForTimeout(2_100);
    await ana.page.getByPlaceholder(/^Message /).fill(say);
    await ana.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(chatLog(ana).getByTestId("chat-msg").last()).toContainText(expectNext, { timeout: 15_000 });
  }
  for (const [p, fun, note] of [[ben, 2, "jump is too short on the ledges"], [cy, 5, "more glowing mushrooms in the caves"]] as const) {
    const form = p.page.getByRole("form", { name: "Your feedback" });
    await expect(form).toBeVisible({ timeout: 15_000 });
    await form.getByRole("button", { name: `Fun ${fun} of 5` }).click();
    await form.getByLabel("One thing to change?").fill(note);
    if (p === ben) await shot(ben, "11-feedback");
    await form.getByRole("button", { name: "Send feedback" }).click();
  }

  // The Director's tasks, each with the notes behind it, through the same plan approval.
  const because = ana.page.getByRole("list", { name: "Because" }).first();
  await expect(because).toBeVisible({ timeout: 30_000 });
  await expect(ana.page.getByRole("list", { name: "Because" }).filter({ hasText: "jump feels too short" }).filter({ hasText: "jump is too short" }).first()).toBeVisible();
  await shot(ana, "12-next-sprint");
  await lockIn(ana, [ben, cy]);
  await expect(ana.page.getByTestId("phase-banner")).toContainText("Your game is built", { timeout: 180_000 });

  // Save points with average fun (UI-5); the host rewinds after confirming.
  const versions = ana.page.getByTestId("save-points");
  await expect(versions.getByText(/fun 3\.7 of 5/)).toBeVisible();
  await ana.page.getByTestId("playtest-start").click();
  await expect(ana.page.getByTestId("play-big")).toHaveText("Play version 2", { timeout: 20_000 });
  await ana.page.getByRole("button", { name: "End playtest" }).click();
  for (const p of all) {
    await tab(p, "Board");
    const form = p.page.getByRole("form", { name: "Your feedback" });
    await expect(form).toBeVisible({ timeout: 15_000 });
    await form.getByRole("button", { name: "Fun 4 of 5" }).click();
    await form.getByRole("button", { name: "Send feedback" }).click();
  }
  await expect(ana.page.getByRole("region", { name: /Lock in the plan/ })).toBeVisible({ timeout: 30_000 });
  await tab(cy, "Board");
  await expect(cy.page.getByTestId("save-points").getByRole("button", { name: /Rewind/ })).toHaveCount(0);
  await versions.getByTestId("rewind-1").click();
  await expect(ana.page.getByTestId("rewind-sheet")).toContainText("The next sprint waiting for approval is dropped");
  await shot(ana, "13-rollback-confirm");
  await ana.page.getByTestId("rewind-confirm").click();
  await expect(versions.locator('li[aria-current="true"]')).toContainText("v1 ·", { timeout: 15_000 });
  // The sprint planned on version 2 is dropped with the rollback.
  await expect(ana.page.getByRole("region", { name: /Lock in the plan/ })).toHaveCount(0);
  await expect(chatLog(ana).getByTestId("chat-msg").filter({ hasText: "was dropped" })).toHaveCount(1);
  await shot(ana, "14-versions");

  for (const p of all) await p.ctx.close();
});
