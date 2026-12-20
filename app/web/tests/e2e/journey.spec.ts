import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { MOCK } from "./helpers";

// UI-7: the whole UX journey in one party, on the new UI, against the mock
// party server (scripted, $0). Three people: Mike hosts on a desktop, Ana is
// on a phone, Raj on a laptop. Landing, room code, lobby, buddy chips, Board
// vote and reveal, style vote, plan ready-check and Lock it in, build lanes,
// play and rate, the live world with a toast, a save-point rewind, publish,
// and the gallery game page.
//
// Every step runs the UX lint on every screen it shows: axe (WCAG 2.1 AA, so
// 4.5:1 contrast), every visible control at least 48 px tall, and nothing
// scrolls sideways at 360 px. The lint findings are collected and the test
// fails at the end if there are any, so one run lists them all.
//
// BP_JOURNEY_DIR=<dir> (make ui-journey) also records a video per person and
// writes one screenshot per step at phone (390x844) and desktop (1440x900),
// plus Raj's laptop (1280x800, files named "laptop")
// sizes, plus sheet.png (every step in one image) and steps.json.
// The real-server versions of these screens are party-e2e, world-e2e and remix-e2e.
const OUT = process.env.BP_JOURNEY_DIR;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1280, height: 800 };
const SHOT = readFileSync(new URL("./fixtures/callout-coin.jpg", import.meta.url));
const THUMB = readFileSync(new URL("./fixtures/world-thumb.png", import.meta.url));

type Person = { name: string; page: Page; size: "phone" | "desktop" | "laptop"; viewport?: { width: number; height: number } };
const findings: string[] = [];
const steps: { n: number; id: string; title: string; caption: string; shots: string[] }[] = [];

async function person(browser: Browser, name: string, size: Person["size"], viewport = size === "phone" ? PHONE : size === "laptop" ? LAPTOP : DESKTOP): Promise<Person> {
  const ctx = await browser.newContext({
    viewport,
    ...(size === "phone" ? { hasTouch: true, isMobile: true } : {}),
    ...(OUT ? { recordVideo: { dir: join(OUT, "videos", name.toLowerCase()), size: viewport } } : {}),
  });
  await fakeGame(ctx);
  await gallery(ctx);
  return { name, page: await ctx.newPage(), size };
}

/** Stands in for the game's web build (the real one is a Godot export; world-e2e plays that). */
async function fakeGame(ctx: BrowserContext) {
  const body = `<!doctype html><html lang="en"><title>Game</title><body style="margin:0;background:#000;display:grid;place-items:center;height:100vh"><img alt="The game" style="width:100%;height:100%;object-fit:cover" src="data:image/jpeg;base64,${SHOT.toString("base64")}"></body></html>`;
  for (const pattern of ["**/worlds/glow/**", "**/play/glow--*/**", "**/play/glow/**"]) await ctx.route(pattern, (r) => r.fulfill({ contentType: "text/html", body }));
}

// The mock party server has no account, gallery or publish routes, so the browser answers them with the servers' shapes (as ui6.spec.ts does).
const now = Date.UTC(2026, 11, 20, 1, 0);
let published = false;
const glowCard = () => ({
  slug: "glow",
  title: "Glow Garden",
  pitch: "Grow a glowing garden by day, guard it from curious robots by night.",
  genre: "Platformer",
  tags: ["cozy", "co-op"],
  contentLevel: "everyone",
  coverUrl: "/gallery-covers/glow/c.jpg",
  plays: 1,
  remixes: 0,
  multiplayer: true,
  makers: ["Mike", "Ana", "Raj"],
  publishedAt: now,
});
async function gallery(ctx: BrowserContext) {
  await ctx.route(/\/auth\/me$/, (r) => r.fulfill({ json: { account: { id: "a1", displayName: "Mike" }, csrfToken: "c", providers: [] } }));
  await ctx.route(/\/api\/gallery\/mine/, (r) =>
    r.fulfill({
      json: {
        checks: "on",
        games: [
          {
            gameId: "glow",
            suggested: { title: "Glow Garden", pitch: glowCard().pitch, genre: "Platformer" },
            versions: [
              { version: "bp-v3", date: "2026-12-20", message: "Played again", hasBuild: true },
              { version: "bp-v2", date: "2026-12-20", message: "Jumps higher", hasBuild: true },
              { version: "bp-v1", date: "2026-12-20", message: "Glowing caves, Coins", hasBuild: true },
            ],
            ...(published ? { published: { version: "bp-v1", title: "Glow Garden", pitch: glowCard().pitch, tags: ["cozy"], visibility: "public", contentLevel: "everyone", live: true, hidden: false, url: "/gallery/glow" } } : {}),
          },
        ],
      },
    }),
  );
  await ctx.route(/\/api\/gallery\/glow\/publish/, (r) => {
    published = true;
    return r.fulfill({ json: { url: "/gallery/glow", game: page() } });
  });
  await ctx.route(/\/api\/gallery(\?|$)/, (r) =>
    r.fulfill({ json: { games: published ? [glowCard()] : [], total: published ? 1 : 0, genres: ["Platformer"], viewerLevel: "everyone" } }),
  );
  await ctx.route(/\/api\/gallery\/glow(\?|$)/, (r) => r.fulfill({ json: { game: page() } }));
  await ctx.route(/\/api\/gallery\/glow\/recipe/, (r) =>
    r.fulfill({
      json: {
        recipe: {
          version: "bp-v1",
          gameSoul: "# Glow Garden\n\n**Genre:** Platformer\n\n**Pitch:** Grow a glowing garden by day, guard it from curious robots by night.",
          styleBible: "Glowing pixel caves, deep blues with bright fungus.",
          lanes: [
            { name: "World", owner: "Ana", tasks: [{ title: "Garden tilemap", acceptance: [] }] },
            { name: "Robots", owner: "Raj", tasks: [{ title: "Robot wander AI", acceptance: [] }] },
          ],
          planHistory: [],
          versions: [{ version: "bp-v1", date: "2026-12-20", message: "Glowing caves, Coins" }],
          playtests: [{ version: 3, fun: 3, answers: 2 }],
          styleFrames: [],
          assets: [],
          prompts: [],
        },
      },
    }),
  );
  await ctx.route(/\/api\/gallery\/glow\/play/, (r) => r.fulfill({ json: { ok: true } }));
  await ctx.route(/\/gallery-covers\//, (r) => r.fulfill({ body: THUMB, contentType: "image/png" }));
  await ctx.route(/\/gallery-files\//, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><html lang=en><title>Game</title><body style='margin:0;background:#000'></body></html>" }));
}
const page = () => ({
  ...glowCard(),
  version: "bp-v1",
  versions: [{ version: "bp-v1", at: now, playUrl: "/gallery-files/glow/k/bp-v1/index.html", current: true }],
  playUrl: "/gallery-files/glow/k/bp-v1/index.html",
  credits: [],
  remixUrl: "/remix/glow?version=bp-v1",
  downloadUrl: "/api/gallery/glow/download",
  canReport: false,
  canEdit: true,
  visibility: "public",
});

// ---------------------------------------------------------------- the UX lint

async function lint(p: Person, where: string) {
  const at = `${where} (${p.name}, ${p.size})`;
  // Sheets and toasts fade in: check them once they have finished (looping animations are left alone).
  await p.page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), undefined, { timeout: 5_000 });
  const { violations } = await new AxeBuilder({ page: p.page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("iframe").analyze();
  for (const v of violations) findings.push(`${at}: axe ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
  // Every visible control is a 48 px tap, bar text links in running copy and the legal footer.
  const small = await p.page.evaluate(() => {
    const out: string[] = [];
    const sel = "button, [role=tab], input:not([type=radio]):not([type=checkbox]):not([type=hidden]), select, textarea, a.button, label.mode";
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (el.closest("footer, iframe, [aria-hidden=true]")) continue;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === "hidden") continue;
      if (r.height < 47.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
    }
    return out;
  });
  for (const s of small) findings.push(`${at}: tap under 48 px: ${s}`);
  if (p.size === "phone") {
    const size = p.page.viewportSize()!;
    await p.page.setViewportSize({ width: 360, height: size.height });
    await p.page.waitForTimeout(100);
    const { scroll, client } = await p.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    if (scroll > client) findings.push(`${at}: scrolls sideways at 360 px (${scroll} > ${client})`);
    await p.page.setViewportSize(size);
  }
}

/** One step of the journey: lint every screen, then (with BP_JOURNEY_DIR) a screenshot of each at its size. */
async function step(id: string, title: string, caption: string, people: Person[], scrollTo?: string) {
  const n = steps.length + 1;
  const shots: string[] = [];
  for (const p of people) {
    const was = p.viewport ? p.page.viewportSize() : null;
    if (p.viewport) await p.page.setViewportSize(p.viewport);
    if (scrollTo) await p.page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), scrollTo);
    await lint(p, `${n}. ${title}`);
    if (OUT) {
      mkdirSync(join(OUT, "screens"), { recursive: true });
      const file = `${String(n).padStart(2, "0")}-${id}-${p.name.toLowerCase()}-${p.size}.png`;
      await p.page.waitForTimeout(250);
      await p.page.screenshot({ path: join(OUT, "screens", file), animations: "disabled" });
      shots.push(file);
    }
    if (was) await p.page.setViewportSize(was);
  }
  steps.push({ n, id, title, caption, shots });
}

test.use({ actionTimeout: 15_000 });

const card = (p: Page, title: string) => p.locator('[data-testid="card"]').filter({ has: p.getByRole("article", { name: title }) });

test("UI-7 journey: landing to the gallery game page, three people, UX lint on every screen", async ({ browser }) => {
  test.setTimeout(240_000);

  // 1. Landing: Mike on his desktop, Ana on her phone.
  const mike = await person(browser, "Mike", "desktop");
  const ana = await person(browser, "Ana", "phone");
  const raj = await person(browser, "Raj", "laptop");
  await mike.page.goto("/");
  await ana.page.goto("/");
  await expect(mike.page.locator("h1").first()).toBeVisible();
  await expect(ana.page.getByTestId("join-by-code")).toBeVisible();
  await mike.page.waitForLoadState("networkidle");
  // UI-10: "Played by friends" tiles with no cover show their kit's thumbnail, not a big letter on grey.
  for (const p of [mike, ana]) {
    const strip = p.page.getByTestId("played-strip");
    await expect(strip.locator(".game-tile-art img")).toHaveCount(3);
    await expect(strip.locator(".game-tile-letter")).toHaveCount(0);
  }
  await step("landing", "Landing", "Mike opens BuildParty; Ana has the same page on her phone, with the room-code field.", [mike, ana]);

  // 2. Mike starts a party: the lobby with the room code, QR and open seats.
  await mike.page.getByRole("button", { name: "Start a party" }).click();
  await mike.page.getByLabel("Your name").fill("Mike");
  await mike.page.getByRole("button", { name: "Open my lobby" }).click();
  await expect(mike.page).toHaveURL(/\/party\/p[0-9a-f]+$/);
  const partyId = new URL(mike.page.url()).pathname.split("/").at(-1)!;
  const invite = await mike.page.getByLabel("Invite link").inputValue();
  const code = (await mike.page.getByTestId("room-code").textContent())!.trim();
  expect(code).toMatch(/^[A-Z]{4}$/);
  await expect(mike.page.getByRole("img", { name: "QR code to join this party" })).toBeVisible();

  // Ana types the room code on her phone and picks a name.
  await ana.page.getByTestId("code-input").fill(code.toLowerCase());
  await ana.page.getByTestId("code-join").tap();
  await expect(ana.page.getByRole("heading", { name: /Join Mike's party/ })).toBeVisible();
  await ana.page.getByLabel("Your name").fill("Ana");
  await step("room-code", "Room code", `Mike's lobby shows the room code ${code}; Ana typed it on her phone and is about to join.`, [mike, ana]);
  await ana.page.getByRole("button", { name: "Join" }).tap();
  await expect(ana.page.getByRole("tablist")).toBeVisible();

  // 3. Raj opens the invite link on his laptop. Everyone's in.
  await raj.page.goto(invite);
  await raj.page.getByLabel("Your name").fill("Raj");
  await raj.page.getByRole("button", { name: "Join" }).click();
  await expect(mike.page.getByTestId("seat-filled")).toHaveCount(3);
  await expect(mike.page.getByTestId("start-phase")).toHaveText("Everyone's in, start");
  await ana.page.getByTestId("tab-party").tap();
  await step("lobby", "Lobby", "Three seats filled, one colour per friend. Mike's button now reads \"Everyone's in, start\".", [mike, ana, raj]);
  await mike.page.getByTestId("start-phase").click();

  // 4. Buddy chips: Ana tells her buddy an idea, one tap posts it to the Board. Raj pitches by chat.
  await ana.page.getByTestId("tab-buddy").tap();
  await ana.page.getByLabel("Message your buddy").fill("a cozy game where we grow glowing mushrooms");
  await ana.page.getByRole("button", { name: "Send" }).tap();
  await expect(ana.page.getByTestId("quick-reply").first()).toBeVisible();
  await raj.page.getByLabel("Message your buddy").fill("pitch: Robot swarm - Hold off waves of tiny robots together");
  await raj.page.getByRole("button", { name: "Send" }).click();
  await expect(raj.page.getByRole("log").getByText(/Posted "Robot swarm"/)).toBeVisible();
  await step("buddy-chips", "Buddy chips", "Ana's buddy turns her idea into a pitch and asks with quick-reply chips.", [mike, ana, raj]);
  await ana.page.getByTestId("quick-reply").first().tap();
  await expect(ana.page.getByTestId("posted-card")).toBeVisible();
  await expect(mike.page.getByRole("article", { name: /^Cozy game where/ })).toBeVisible();
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/cards`, { data: { title: "Moss maze", oneLine: "Find the way out of a mossy maze before dawn" } });

  // 5. Board vote: hidden picks, a shared timer, then the host reveals and the winner gets a crown.
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/vote`, { data: { seconds: 300, perPerson: 1 } });
  await ana.page.getByTestId("tab-stage").tap();
  await expect(mike.page.getByTestId("vote-bar")).toContainText("0 of 3 done");
  await card(ana.page, "Robot swarm").getByTestId("vote-up").tap();
  await card(raj.page, "Robot swarm").getByTestId("vote-up").click();
  await expect(mike.page.getByTestId("vote-bar")).toContainText("2 of 3 done");
  // UI-9: while the vote is open the sticky "Talk to <buddy>" stays off Ana's phone (it covered the cards).
  await expect(ana.page.locator(".shell-primary")).toHaveCount(0);
  await step("board-vote", "Board vote", "Picks stay hidden until the reveal: Mike sees \"2 of 3 done\" but not who picked what.", [mike, ana], '[data-testid="board-canvas"]');
  await mike.page.getByTestId("vote-reveal").click();
  for (const p of [mike, ana, raj]) await expect(p.page.getByTestId("vote-result")).toContainText("Robot swarm wins!");
  await expect(card(ana.page, "Robot swarm").getByRole("img", { name: "Winner" })).toBeVisible();
  await step("board-reveal", "Board reveal", "The host reveals: seat-colour dots land on the cards and Robot swarm gets the crown.", [mike, ana], '[data-testid="board-canvas"]');

  // 6. The plan's lanes come in (the Director and Producer, scripted), then the style vote on three frames.
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/seed`);
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/style`, { data: { seconds: 300 } });
  for (const p of [mike, ana]) await expect(p.page.getByTestId("style-vote").getByTestId("style-card")).toHaveCount(3);
  await ana.page.getByTestId("style-vote").getByTestId("style-card").nth(0).tap();
  await raj.page.getByTestId("style-vote").getByTestId("style-card").nth(0).click();
  await expect(mike.page.getByTestId("style-vote")).toContainText("2 of 3 done");
  await step("style-vote", "Style vote", "Three style frames, one hidden pick each, or \"Describe your own\".", [mike, ana], '[data-testid="style-vote"]');
  await mike.page.getByTestId("style-vote").getByTestId("vote-reveal").click();
  // UI-10: the reveal names who didn't vote (Mike) instead of "Votes are in (anyone who didn't vote…)".
  for (const p of [mike, ana]) {
    await expect(p.page.getByTestId("style-reveal").getByRole("status")).toHaveText(/^.+ wins! \(Mike didn't vote, so they took the recommended look\.\)$/);
    await expect(p.page.getByTestId("style-reveal")).not.toContainText("Votes are in");
  }
  await step("style-reveal", "Style reveal", "The winning look is crowned for everyone; it becomes the style bible.", [mike, ana], '[data-testid="style-reveal"]');

  // 7. The plan: lanes in owner colours, an ETA, the ready-check. Everyone taps I'm in; Mike locks it in.
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/approval`);
  const plan = mike.page.getByTestId("plan-view");
  await expect(plan).toBeVisible();
  await expect(plan.getByTestId("lock-in")).toBeDisabled();
  // UI-9: a lane nobody claimed reads "Open lane" with a Claim button, not "Director"; Raj claims Robots.
  const robots = (p: Page) => p.getByTestId("plan-view").locator('[data-lane-id="robots-lane"]');
  await expect(robots(mike.page)).toContainText("Open lane");
  await expect(plan).not.toContainText("Director");
  await robots(raj.page).getByTestId("lane-claim").click();
  await expect(robots(mike.page)).toContainText("Raj · 1 task");
  await expect(robots(mike.page).getByTestId("lane-claim")).toHaveCount(0);
  await ana.page.getByTestId("plan-view").getByTestId("im-in").tap();
  await expect(mike.page.getByRole("listitem", { name: "Ana is in" })).toBeVisible();
  await step("plan", "Plan ready-check", "The plan in plain words. Ana tapped \"I'm in\"; Lock it in waits for Raj.", [mike, ana], '[data-testid="plan-view"]');
  await raj.page.getByTestId("plan-view").getByTestId("im-in").click();
  await expect(plan.getByTestId("lock-in")).toBeEnabled();
  await plan.getByTestId("lock-in").click();

  // 8. Build lanes: Queued, Building, Testing, Ready, with the preview beside them.
  const lanes = mike.page.getByTestId("build-lanes");
  await expect(lanes).toBeVisible();
  for (let i = 0; i < 2; i++) await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/build-step`);
  await expect(lanes.getByTestId("col-testing")).toContainText("Playtest bot passed ✓");
  await expect(lanes.locator('[data-lane-id="ui"]')).toContainText("Open lane");
  await expect(lanes).not.toContainText("Director's buddy");
  // On Raj's laptop (1280 px) each lane column is narrow: its title must still read as words, not one letter a line.
  const titles = await raj.page.getByTestId("build-lanes").getByTestId("lane-card").locator("h3").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect.soft(Math.min(...titles), "lane titles squeezed on a 1280 px laptop").toBeGreaterThan(60);
  await step("build-lanes", "Build lanes", "Each lane moves through Queued, Building, Testing and Ready; the playtest bot checks every change.", [mike, ana, raj], '[data-testid="build-lanes"]');
  let guard = 0;
  while ((await lanes.getByTestId("col-ready").getByTestId("lane-card").count()) < (await lanes.getByTestId("lane-card").count()) && guard++ < 10) {
    await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/build-step`);
    await mike.page.waitForTimeout(150);
  }

  // 9. Built: the game is the Stage. A playtest, then the fun card.
  await mike.page.request.post(`${MOCK}/mock/parties/${partyId}/play`);
  await expect(mike.page.getByTestId("play-stage").getByTestId("play-big")).toBeVisible();
  await expect(ana.page.getByTestId("play-big")).toBeVisible();
  // UI-9: the host publishes from the party; friends don't see it. No phase buttons in Play.
  await expect(mike.page.getByTestId("publish-game")).toHaveAttribute("href", "/me/publish?game=glow");
  await expect(ana.page.getByTestId("publish-game")).toHaveCount(0);
  await expect(mike.page.getByTestId("start-phase")).toHaveCount(0);
  // UI-10: the finished lanes fold to one line under the game, so the phone reaches the save points without scrolling past them.
  for (const p of [mike, ana]) {
    await expect(p.page.getByTestId("build-lanes")).toHaveClass(/is-folded/);
    await expect(p.page.getByTestId("build-lanes")).toContainText("3 of 3 lanes ready");
    await expect(p.page.getByTestId("build-lanes").getByTestId("lane-card")).toHaveCount(0);
  }
  const folded = await ana.page.getByTestId("build-lanes").boundingBox();
  expect(folded!.height, "folded lanes on Ana's phone").toBeLessThan(160);
  await step("play-stage", "Game is the Stage", "Built: a big Play button, and save points underneath with who made each change.", [mike, ana], '[data-testid="play-stage"]');
  await mike.page.getByTestId("playtest-start").click();
  await expect(ana.page.getByTestId("play-big")).toHaveText(/Play version 3/);
  await ana.page.getByTestId("play-big").tap();
  await expect(ana.page.getByTestId("hud-timer")).toContainText("v3 ·");
  await mike.page.getByRole("button", { name: "End playtest" }).click();
  const fun = ana.page.getByTestId("fun-card");
  await expect(fun).toBeVisible();
  await fun.getByRole("button", { name: "Fun 4 of 5" }).tap();
  await fun.getByTestId("fun-tag-too-hard").tap();
  await step("rate", "Play and rate", "After the playtest each friend rates it: a fun score and a few tags, or \"Say more\" to the buddy.", [mike, ana], '[data-testid="fun-card"]');
  await fun.getByTestId("fun-send").tap();
  await expect(ana.page.getByText("Thanks, your feedback is in.")).toBeVisible();
  await raj.page.getByTestId("fun-card").getByRole("button", { name: "Fun 4 of 5" }).click();
  await raj.page.getByTestId("fun-card").getByTestId("fun-send").click();
  // Mike says more: the score goes in, his buddy asks the rest in chat.
  const hostFun = mike.page.getByTestId("fun-card");
  await hostFun.getByRole("button", { name: "Fun 3 of 5" }).click();
  await hostFun.getByTestId("fun-tag-more").click();
  await hostFun.getByTestId("fun-say-more").click();
  await expect(mike.page.getByRole("log", { name: /Chat with/ })).toContainText("One thing to change?");
  await mike.page.getByRole("complementary", { name: "Buddy chat" }).getByRole("textbox").fill("add a second level");
  await mike.page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(mike.page.getByRole("log", { name: /Chat with/ })).toContainText("Thanks for playtesting");

  // 10. The live world: full-bleed, a thin HUD, and a toast in Ana's colour when her change lands.
  await mike.page.getByTestId("world-play-here").click();
  await ana.page.getByTestId("tab-party").tap();
  await ana.page.getByTestId("world-play-here").tap();
  await expect(mike.page.getByTestId("world-hud")).toBeVisible();
  await expect(ana.page.getByTestId("world-hud")).toBeVisible();
  await fetch(`${MOCK}/mock/parties/${partyId}/reload`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ who: "Ana", task: "jumps higher" }) });
  await expect(mike.page.getByTestId("world-toast")).toContainText("Ana's buddy: jumps higher");
  await expect(ana.page.getByTestId("world-toast").getByRole("status")).toBeVisible();
  // UI-9: the cookie notice (never dismissed in this run) stays off the world.
  await expect(ana.page.locator(".site-footer")).toBeHidden();
  await step("world-toast", "Live world with a toast", "Everyone plays the live world. Ana's change lands without a reload; the toast says whose buddy made it.", [mike, ana]);
  await mike.page.getByRole("button", { name: "Back to party" }).click();
  await ana.page.getByRole("button", { name: "Back to party" }).click();
  // UI-9: leaving the world clears its toast (it sat over the rewind sheet).
  await expect(mike.page.getByTestId("world-toast")).toHaveCount(0);

  // 11. Rewind to a save point: the sheet names what gets undone.
  await mike.page.getByTestId("rewind-1").click();
  const sheet = mike.page.getByRole("dialog", { name: "Rewind to v1?" });
  await expect(sheet.getByRole("list", { name: "Undone" }).getByRole("listitem")).toHaveCount(2);
  // The same sheet on Mike's phone: his own page at 390x844 (a second context would not hold the host's seat).
  await step("rewind", "Save-point rewind", "Rewind is free and keeps everyone's notes; the sheet lists the versions it undoes.", [mike, { ...mike, size: "phone", viewport: PHONE }]);
  await sheet.getByTestId("rewind-confirm").click();
  await expect(mike.page.getByTestId("save-points").getByRole("listitem").last()).toContainText("Now");
  await ana.page.getByTestId("tab-stage").tap();
  await expect(ana.page.getByTestId("save-points")).toBeVisible();
  await step("rewound", "Back on v1", "Everyone is back on v1; the save points show where the game is now.", [mike, ana], '[data-testid="save-points"]');

  // 12. Publish: Mike picks the version, title and visibility.
  await mike.page.getByTestId("publish-game").click();
  await expect(mike.page).toHaveURL(/\/me\/publish\?game=glow$/);
  await expect(mike.page.getByRole("heading", { name: "Publish a game" })).toBeVisible();
  const phonePublish = await person(browser, "Mike-phone", "phone");
  await phonePublish.page.goto("/me/publish?game=glow");
  await expect(phonePublish.page.getByRole("heading", { name: "Publish a game" })).toBeVisible();
  await step("publish", "Publish", "Mike picks a version, a title, tags and who can see it. The safety checks run on publish.", [mike, { ...phonePublish, name: "Mike" }]);
  await mike.page.getByRole("button", { name: /^Publish$/ }).click();
  await expect(mike.page.getByRole("status").filter({ hasText: "Published!" })).toBeVisible();

  // 13. The gallery game page: play, the recipe, Remix with friends.
  await mike.page.goto("/gallery/glow");
  await ana.page.goto("/gallery/glow");
  for (const p of [mike, ana]) await expect(p.page.getByRole("heading", { name: "Glow Garden", level: 1 })).toBeVisible();
  await expect(ana.page.getByTestId("remix-with-friends")).toBeVisible();
  await step("game-page", "Gallery game page", "Glow Garden is in the gallery: play it, read its recipe, or remix it with friends.", [mike, ana]);

  for (const p of [mike, ana, raj, phonePublish]) await p.page.context().close();
  if (OUT) await writeSheet(browser);
  expect(findings, "UX lint findings (axe, 48 px taps, 360 px)").toEqual([]);
});

/** One image with every step's screenshots side by side, desktop and phone at the same height. */
async function writeSheet(browser: Browser) {
  writeFileSync(join(OUT!, "steps.json"), JSON.stringify({ steps, lint: findings }, null, 2));
  const img = (f: string) => `data:image/png;base64,${readFileSync(join(OUT!, "screens", f)).toString("base64")}`;
  const rows = steps
    .map(
      (s) => `<section><h2><b>${s.n}</b> ${s.title}</h2><p>${s.caption}</p><div class="shots">${s.shots
        .map((f) => `<figure class="${f.includes("phone") ? "phone" : "desk"}"><img src="${img(f)}"><figcaption>${f.replace(/^\d+-[\w-]+?-(\w+)-(phone|desktop|laptop)\.png$/, "$1 · $2")}</figcaption></figure>`)
        .join("")}</div></section>`,
    )
    .join("");
  const html = `<!doctype html><html><head><style>
    body{margin:0;padding:32px;background:#0F0D18;color:#F4F1FF;font:16px Inter,system-ui,sans-serif;width:2400px}
    h1{font-size:40px;margin:0 0 24px} section{margin:0 0 28px;padding:20px;border-radius:16px;background:#1A1726}
    h2{margin:0 0 4px;font-size:24px} h2 b{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#6B4EF0;margin-right:8px}
    p{margin:0 0 12px;color:#C9C3E0} .shots{display:flex;gap:16px;align-items:flex-start}
    figure{margin:0} img{height:420px;display:block;border-radius:10px;border:1px solid #2E2A40} figcaption{font-size:13px;color:#A996FF;margin-top:4px}
  </style></head><body><h1>BuildParty UX journey (UI-7): ${steps.length} steps, 3 friends</h1>${rows}</body></html>`;
  const sheet = await (await browser.newContext({ viewport: { width: 2464, height: 900 } })).newPage();
  await sheet.setContent(html);
  await sheet.screenshot({ path: join(OUT!, "sheet.png"), fullPage: true });
  await sheet.context().close();
  // The videos: one webm per person (make ui-journey joins them side by side).
  for (const who of ["mike", "ana", "raj"]) {
    const dir = join(OUT!, "videos", who);
    const files = readdirSync(dir).filter((f) => f.endsWith(".webm"));
    expect(files.length, `${who}'s video`).toBeGreaterThan(0);
  }
}
