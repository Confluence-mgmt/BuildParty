// T-33 acceptance (M4 done): publish, discover, remix, republish, for two
// separate friend groups. Real party server (the `npm start` wiring in
// server/app/src/boot.ts: accounts, game store, gallery, publish safety,
// remix, local game host, merge queue, hot reload) with the real agents on
// fake models ($0) and real Godot: every build is the production web export
// (server/app/src/webbuild.ts), the remix's world runs on a headless Godot
// server and its change goes in as a live patch. The lane agent is scripted
// (server/app/tests/remix-e2e/server.ts).
//
//   0. Mo, the admin, makes an account; the server restarts with
//      ADMIN_ACCOUNT_IDS set to it (as a deploy would).
//   1. Group A: Ana (desktop host) and Ben (desktop) save their stuff with
//      passkeys, make a game on the multiplayer platformer kit, playtest it
//      (version 1) and Ana publishes it publicly; the checks pass.
//   2. Group B: Gus (phone, logged out) finds it in the gallery, plays it
//      (the real Godot build in the sandboxed frame), opens the recipe, taps
//      Remix as a guest, saves his stuff (passkey) and lands in a party with
//      the original's pitch; Hal (desktop) joins.
//   3. Group B keeps the base, builds, joins the remix's world, and Gus's
//      request ("make jumps higher") goes live; a playtest freezes it; Gus
//      publishes the remix.
//   4. The credit chain: B's game is a remix of A's. The export zip of B's
//      game imports headless in Godot.
//   5. Ana unpublishes A's game: B's game still plays, credit "original
//      removed".
//   6. Ana, Ben and Hal report B's game: it is hidden. Mo restores it.
// Videos and screenshots in test-results/remix-e2e/.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Frame, type Page } from "@playwright/test";

/** Realize votes: most questions are the "Group vote"; the art style is UI-3's hidden style vote ("Pick a look"). */
const REALIZE_VOTE = /^(Group vote|Pick a look)$/;
const REALIZE_PICK_A = /^(Vote a|Pick style a): /;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const OUT = resolve("test-results/remix-e2e");
const SHOTS = join(OUT, "screens");
const VIDEOS = join(OUT, "videos");
const PORT = Number(process.env.BP_REMIX_PORT ?? 2597);
// localhost, not 127.0.0.1: a passkey's relying party must be a domain name.
const BASE = `http://localhost:${PORT}`;
const GODOT = process.env.GODOT;
/** `make remix-live` (manual, Mike-funded): a real worker makes Gus's change and Haiku runs the publish checks. */
const LIVE = process.env.BP_REMIX_LIVE === "1";
const SERVER_DIR = resolve("../../server/app");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const data = mkdtempSync(join(tmpdir(), "bp-remix-e2e-"));
const e2eDir = join(data, "e2e");
const log: string[] = [];
let server: ChildProcess | undefined;
let adminIds = "";

// ------------------------------------------------------------------ server

async function startServer(): Promise<void> {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/remix-e2e/server.ts"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      PUBLIC_URL: BASE,
      DATABASE_PATH: join(data, "party.sqlite"),
      GAMES_DIR: join(data, "games"),
      PLAY_DIR: join(data, "play"),
      WORLDS_DIR: join(data, "worlds"),
      WEB_DIR: resolve("dist"),
      BUILDPARTY_MODELS: "fake",
      ANTHROPIC_API_KEY: LIVE ? (process.env.ANTHROPIC_API_KEY ?? "") : "",
      SAFETY_MODELS: LIVE ? "live" : "fake",
      BP_REMIX_LIVE: LIVE ? "1" : "",
      ADMIN_ACCOUNT_IDS: adminIds,
      // The three reporters made their accounts minutes ago; in production they must be a day old (or have played).
      SAFETY_REPORTER_MIN_AGE_HOURS: "0.0001",
      // As behind Fly's proxy: each person's own address comes in X-Forwarded-For (reports from one network count once).
      TRUSTED_PROXY: "loopback",
      BP_GAME_HOST: "local",
      BP_GAME_PORTS: process.env.BP_REMIX_GAME_PORTS ?? "9340-9359",
      BP_GAME_DATA_DIR: join(data, "game-data"),
      BP_GAME_MEMORY_MB: "0",
      BP_GAME_CPU_PERCENT: "0",
      BACKUP_EVERY_MINUTES: "0",
      BP_E2E_DIR: e2eDir,
      BP_GAME_PROBE_OUT: join(e2eDir, "probe"),
      GODOT: GODOT!,
      PITCH_WAIT_MS: "120000",
      VOTE_WAIT_MS: "120000",
      REVIEW_WAIT_MS: "120000",
      QUESTION_WAIT_MS: "90000",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const keep = (d: Buffer) => {
    for (const line of d.toString().split("\n")) if (line.trim()) log.push(line);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  server = child;
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`the party server exited (${child.exitCode}):\n${log.slice(-40).join("\n")}`);
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`the party server did not come up:\n${log.slice(-40).join("\n")}`);
}

async function stopServer(): Promise<void> {
  const child = server;
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  await Promise.race([gone, new Promise((r) => setTimeout(r, 30_000))]);
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      /* gone */
    }
  }
}

test.beforeAll(async () => {
  // On CI a missing Godot is a failure, never a green skip.
  if (!GODOT && process.env.CI) throw new Error("GODOT is not set (scripts/ci/install-godot.sh --templates)");
  test.skip(!GODOT, "needs GODOT (scripts/ci/install-godot.sh --templates)");
  await startServer();
});

test.afterAll(async () => {
  await stopServer();
  try {
    process.kill(-server!.pid!, "SIGKILL");
  } catch {
    /* gone */
  }
  writeFileSync(join(OUT, "server.log"), log.join("\n") + "\n");
  for (const f of ["harness.jsonl", "kits.txt"]) if (existsSync(join(e2eDir, f))) writeFileSync(join(OUT, f), readFileSync(join(e2eDir, f)));
  if (!process.env.KEEP) rmSync(data, { recursive: true, force: true });
});

// ------------------------------------------------------------------ people

interface Person {
  name: string;
  phone: boolean;
  ctx: BrowserContext;
  page: Page;
  game?: Page;
  passkey?: { cdp: CDPSession; id: string };
}

/** Each person's own home network (documentation addresses), sent the way Fly's proxy does. */
const ADDRESS: Record<string, string> = { Mo: "192.0.2.10", Ana: "198.51.100.20", Ben: "203.0.113.30", Gus: "100.64.1.40", Hal: "100.64.2.50" };

async function person(browser: Browser, name: string, phone: boolean, passkey = true): Promise<Person> {
  const ctx = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    recordVideo: { dir: VIDEOS, size: phone ? PHONE : DESKTOP },
  });
  // Added on the way out (as a proxy would), not by the page: a page-set header would make the
  // sandboxed game frame's fetches CORS preflights.
  await ctx.route("**/*", (route) => route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ADDRESS[name]! } }));
  const page = await ctx.newPage();
  // T-97: a render error unmounts the whole party page (no error boundary): keep it for the failure message.
  page.on("pageerror", (e) => log.push(`[${name} page] pageerror: ${e.message}`));
  page.on("crash", () => log.push(`[${name} page] crashed`));
  const p: Person = { name, phone, ctx, page };
  if (passkey) {
    // A Chrome virtual authenticator: this browser's platform passkey (a fingerprint that always says yes).
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    p.passkey = { cdp, id: authenticatorId };
  }
  return p;
}

const shot = (p: Person, step: string, page: Page = p.page, fullPage = false) =>
  page.screenshot({ path: join(SHOTS, `${step}-${p.name.toLowerCase()}-${p.phone ? "phone" : "desktop"}.png`), fullPage });

// UI-1: phone tabs are Buddy, Stage and Party, found by test id.
const SHELL_TAB = { "Buddy chat": "tab-buddy", Board: "tab-stage", Party: "tab-party" } as const;

async function tab(p: Person, name: "Buddy chat" | "Board" | "Party") {
  if (!p.phone) return;
  // T-97: seen 8 times on CI (never locally, even under load): Gus's phone party page had no tab
  // bar right after the world step. Say what the page showed instead of a bare timeout.
  try {
    await p.page.getByTestId(SHELL_TAB[name]).click();
  } catch (e) {
    const shown = await p.page.evaluate(() => ({ url: location.href, w: innerWidth, shell: document.querySelector("[data-testid=party-shell]")?.className ?? "none", text: document.body.innerText.slice(0, 600) })).catch((x: Error) => x.message);
    throw new Error(`${(e as Error).message}\n${p.name}'s page: ${JSON.stringify(shown)}\n${log.filter((l) => /\] (pageerror|crashed)/.test(l)).slice(-10).join("\n")}\n${log.slice(-15).join("\n")}`);
  }
}

/** "Save my stuff": one passkey makes the account and claims every seat this browser holds. Back to `back` after. */
async function saveMyStuff(p: Person, back?: string): Promise<string> {
  await p.page.goto(BASE + "/account");
  await expect(p.page.getByRole("heading", { name: "Save my stuff" })).toBeVisible();
  const name = p.page.getByLabel("Your name");
  if (!(await name.inputValue())) await name.fill(p.name);
  await p.page.getByRole("button", { name: "Save my stuff" }).click();
  await expect(p.page).toHaveURL(/\/me\/games$/);
  await p.page.goto(BASE + "/account");
  const id = (await p.page.getByText(/^Account id: /).innerText()).replace(/^Account id: /, "").trim();
  expect(id).toMatch(/^[\w-]{6,}$/);
  const creds = await p.passkey!.cdp.send("WebAuthn.getCredentials", { authenticatorId: p.passkey!.id });
  expect(creds.credentials, `${p.name} has one passkey`).toHaveLength(1);
  if (back) await p.page.goto(BASE + back);
  return id;
}

const chatLog = (p: Person) => p.page.getByRole("log", { name: /Chat with/ });
const lastSent = new Map<string, number>();

async function say(p: Person, text: string): Promise<number> {
  await tab(p, "Buddy chat");
  const wait = 2_100 - (Date.now() - (lastSent.get(p.name) ?? 0));
  if (wait > 0) await p.page.waitForTimeout(wait);
  await p.page.getByPlaceholder(/^Message /).fill(text);
  await p.page.getByRole("button", { name: "Send", exact: true }).click();
  const at = Date.now();
  lastSent.set(p.name, at);
  return at;
}

async function heard(p: Person, text: RegExp | string, timeout = 30_000) {
  await tab(p, "Buddy chat");
  await expect(chatLog(p).getByTestId("chat-msg").filter({ hasText: text }).last()).toBeVisible({ timeout });
}

/** Talk to the buddy until this person's pitch is on the Board (T-15's script). */
async function pitch(p: Person, idea: string) {
  await tab(p, "Buddy chat");
  const script = ["I like games we play together", idea, "ok", "ok", "ok", "ok", "ok", "ok"];
  for (let i = 0; i < 20; i++) {
    const texts = await chatLog(p).getByTestId("chat-msg").allInnerTexts();
    const last = texts.filter((t) => t.trim()).at(-1) ?? "";
    if (/posted|on the Board/i.test(last) && i > 2) break;
    const line = /May I post/i.test(last) ? "yes" : (script.shift() ?? "ok");
    const before = texts.length;
    await say(p, line);
    await expect.poll(async () => (await chatLog(p).getByTestId("chat-msg").count()) > before + 1, { timeout: 20_000 }).toBe(true);
    if (line === "yes") break;
  }
}

/** Realize together: everyone takes the recommended answer (a) until the plan waits for approval; then the friends tap I'm in and the host locks it in. */
async function realizeAndApprove(people: Person[]) {
  const host = people[0]!;
  for (const p of people) await expect(p.page.getByTestId("phase-banner")).toContainText("Realize together", { timeout: 60_000 });
  for (let i = 0; i < 12; i++) {
    await tab(host, "Board");
    const vote = host.page.getByRole("region", { name: REALIZE_VOTE });
    const approve = host.page.getByRole("region", { name: /Lock in the plan/ });
    await expect(vote.or(approve)).toBeVisible({ timeout: 60_000 });
    if (await approve.isVisible()) break;
    const question = (await vote.locator(".question").innerText()).trim();
    for (const p of people) {
      await tab(p, "Board");
      // Wait for this friend's page to reach the same question: the host's page can be one patch ahead.
      const v = p.page.getByRole("region", { name: REALIZE_VOTE }).filter({ has: p.page.locator(".question", { hasText: question }) });
      if (!(await v.waitFor({ timeout: 15_000 }).then(() => true, () => false))) continue;
      await v.getByRole("button", { name: REALIZE_PICK_A }).click();
    }
    await expect(host.page.getByRole("region", { name: REALIZE_VOTE }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 30_000 });
  }
  await shot(host, "plan");
  // UI-4 ready-check: the friends are in, the host locks it in.
  for (const p of people.slice(1)) {
    await tab(p, "Board");
    await p.page.getByTestId("plan-view").getByTestId("im-in").click();
  }
  await tab(host, "Board");
  await expect(host.page.getByTestId("lock-in")).toBeEnabled({ timeout: 15_000 });
  await host.page.getByTestId("lock-in").click();
  // The build: the plan's tasks through the harness and the merge queue, then the real web export.
  for (const p of people) await expect(p.page.getByRole("link", { name: "Play the game" })).toBeVisible({ timeout: 420_000 });
}

/** The host freezes version 1 (T-16) and ends the round at once; the version's page is the game as frozen. */
async function playtestVersion1(host: Person) {
  await tab(host, "Board");
  await host.page.getByLabel("Play for").selectOption("1");
  await host.page.getByTestId("playtest-start").click();
  // The freeze rebuilds the web export of the frozen game (T-33), so this can take a minute.
  // UI-5: the play-first stage: a big Play for the frozen version.
  await expect(host.page.getByTestId("play-big")).toHaveText("Play version 1", { timeout: 300_000 });
  await host.page.getByRole("button", { name: "End playtest" }).click();
}

/** Publish the host's newest version publicly from /me/publish; returns the game page path. */
async function publish(p: Person, tags: string): Promise<{ slug: string; title: string }> {
  await p.page.goto(BASE + "/me/publish");
  const row = p.page.getByRole("list", { name: "Your games" }).getByRole("listitem").first();
  await expect(row).toContainText("Not published");
  await row.getByRole("button", { name: "Publish" }).click();
  await expect(p.page.getByLabel("Version")).toHaveValue("bp-v1");
  const title = await p.page.getByLabel("Title").inputValue();
  expect(title.length).toBeGreaterThan(2);
  await p.page.getByLabel(/Tags/).fill(tags);
  await p.page.getByLabel(/^Public/).check();
  await shot(p, "publish", p.page, true);
  await p.page.getByRole("button", { name: "Publish", exact: true }).click();
  // The checks (text classifier, images, IP and named-game guard) run first; a block shows "Change these first".
  const opened = p.page.getByRole("status").getByRole("link", { name: "Open the game page" });
  await expect(opened.or(p.page.getByRole("alert"))).toBeVisible({ timeout: LIVE ? 180_000 : 60_000 });
  if (!(await opened.isVisible())) throw new Error(`publish was refused: ${await p.page.getByRole("alert").innerText()}`);
  await opened.click();
  await expect(p.page).toHaveURL(/\/gallery\/[\w-]+$/);
  const slug = new URL(p.page.url()).pathname.split("/").pop()!;
  await expect(p.page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(p.page.getByText("Visible to: everyone (listed)")).toBeVisible();
  return { slug, title };
}

// ------------------------------------------------------------------ the games

interface Probe {
  mode: string;
  version: { base?: string; patches?: string[] };
  players: Record<string, { pos: [number, number] }>;
  tuning: { jump_velocity?: number };
}

async function frameProbe(frame: Frame | Page): Promise<Probe | undefined> {
  const raw = await frame.evaluate(() => (window as unknown as { __bpProbe?: string }).__bpProbe).catch(() => undefined);
  return raw ? (JSON.parse(raw) as Probe) : undefined;
}

/** Press ▶ Play on a gallery page: the published Godot build runs in the sandboxed frame, alone (offline). */
async function playInGallery(p: Person, title: string): Promise<Probe> {
  await p.page.getByRole("button", { name: "▶ Play" }).click();
  const iframe = p.page.locator(`iframe[title="${title} (playing)"]`);
  await expect(iframe).toBeVisible();
  expect(await iframe.getAttribute("sandbox"), "no allow-same-origin: the game can't reach the site's storage").not.toContain("allow-same-origin");
  let frame: Frame | null = null;
  const end = Date.now() + 120_000;
  let seen: Probe | undefined;
  while (Date.now() < end) {
    frame = await (await iframe.elementHandle())!.contentFrame();
    seen = frame ? await frameProbe(frame) : undefined;
    if (seen && seen.mode === "offline" && Object.keys(seen.players).length === 1) return seen;
    await p.page.waitForTimeout(500);
  }
  throw new Error(`the published game never ran in ${p.name}'s gallery frame (${frame?.url()}): ${JSON.stringify(seen)}\n${log.slice(-20).join("\n")}`);
}

function serverProbe(): Probe | undefined {
  try {
    return JSON.parse(readFileSync(join(e2eDir, "probe", "server.json"), "utf8")) as Probe;
  } catch {
    return undefined;
  }
}

async function joinWorld(p: Person): Promise<void> {
  await tab(p, "Party");
  const start = p.page.getByRole("button", { name: "Join world" });
  if (await start.isVisible()) await start.click();
  const link = p.page.getByRole("link", { name: "Join world" });
  await expect(link).toBeVisible({ timeout: 120_000 });
  const [game] = await Promise.all([p.ctx.waitForEvent("page"), link.click()]);
  p.game = game;
  game.on("console", (m) => {
    if (/Reload:|SCRIPT ERROR|ERROR/.test(m.text())) log.push(`[${p.name} game] ${m.text()}`);
  });
  const end = Date.now() + 180_000;
  while ((await frameProbe(game))?.players[p.name] === undefined) {
    if (Date.now() > end) throw new Error(`${p.name}'s hero never showed up in the world (${game.url()}): ${JSON.stringify(await frameProbe(game))}\nserver: ${JSON.stringify(serverProbe())}\n${log.slice(-40).join("\n")}`);
    await game.waitForTimeout(500);
  }
  await game.evaluate(() => ((window as unknown as { __bpStayed?: boolean }).__bpStayed = true));
}

const t0 = Date.now();
function step<T>(name: string, body: () => Promise<T>): Promise<T> {
  console.log(`[remix-e2e +${Math.round((Date.now() - t0) / 1000)} s] ${name}`);
  return test.step(name, body);
}

// ------------------------------------------------------------------ the test

test("two groups: publish, discover, remix, change live, republish, credit, export, unpublish, report, restore", async ({ browser }) => {
  const mo = await person(browser, "Mo", false);
  const ana = await person(browser, "Ana", false);
  const ben = await person(browser, "Ben", false);
  const gus = await person(browser, "Gus", true);
  const hal = await person(browser, "Hal", false);
  let a = { slug: "", title: "" };
  let b = { slug: "", title: "" };
  let pitchA = "";

  await step("Mo, the admin, makes an account; the server restarts with it as ADMIN_ACCOUNT_IDS", async () => {
    const id = await saveMyStuff(mo);
    adminIds = id;
    await stopServer();
    await startServer();
    await mo.page.goto(BASE + "/admin");
    await expect(mo.page.getByRole("heading", { name: "Moderation" })).toBeVisible();
    await expect(mo.page.getByText("Nothing to review.")).toBeVisible();
  });

  let partyA = "";
  await step("group A: a party, passkeys for both, ideate, realize, build on the platformer kit", async () => {
    await ana.page.goto(BASE + "/");
    await ana.page.getByRole("button", { name: "Start a party" }).click();
    await ana.page.getByLabel("Your name").fill("Ana");
    await ana.page.getByText(/How will you decide\?/).click();
    await ana.page.getByRole("radio", { name: /Everyone pitches/ }).check();
    await ana.page.getByRole("button", { name: "Open my lobby" }).click();
    await expect(ana.page).toHaveURL(/\/party\/p_\w+$/);
    partyA = new URL(ana.page.url()).pathname;
    const invite = await ana.page.getByLabel("Invite link").inputValue();
    await ben.page.goto(invite);
    await ben.page.getByLabel("Your name").fill("Ben");
    await ben.page.getByRole("button", { name: "Join" }).click();
    await expect(ben.page).toHaveURL(new RegExp(`${partyA}$`));
    await expect(ana.page.getByTestId("seat-filled")).toHaveCount(2);
    // Both save their stuff: a passkey each, the party seats claimed.
    for (const p of [ana, ben]) {
      await p.page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("buildparty.seat.") && /(member|host)Token/.test(localStorage.getItem(k) ?? "")));
      await saveMyStuff(p, partyA);
    }
    await ana.page.getByTestId("start-phase").click();
    await pitch(ana, "A co-op platformer where we jump across glowing mushroom caves and stomp critters");
    await pitch(ben, "A platformer race where we jump over spikes and collect coins together");
    await expect(ana.page.getByTestId("phase-banner")).toContainText("Vote for the game", { timeout: 60_000 });
    const merged = ana.page.locator('[data-testid="card"][data-kind="merged"]').first();
    const mergedId = await merged.getAttribute("data-card-id");
    for (const p of [ana, ben]) await p.page.locator(`[data-card-id="${mergedId}"]`).getByTestId("vote-up").click();
    await realizeAndApprove([ana, ben]);
    expect(readFileSync(join(e2eDir, "kits.txt"), "utf8").trim(), "group A's game starts from the multiplayer platformer kit").toBe("mp-platformer");
    // The play link is the real Godot web export now, not the dry page.
    const play = await ana.page.getByRole("link", { name: "Play the game" }).getAttribute("href");
    const html = await (await ana.page.request.get(new URL(play!, BASE).href)).text();
    expect(html, "the build is a Godot web export").toMatch(/index\.js|Engine/);
    expect(html).not.toContain("Dry build");
    await shot(ana, "a1-built");
  });

  await step("group A: playtest version 1, then Ana publishes it publicly and the checks pass", async () => {
    await playtestVersion1(ana);
    a = await publish(ana, "co-op, platformer");
    pitchA = (await ana.page.locator(".hero-text .lead").innerText()).trim();
    await expect(ana.page.getByTestId("hero-makers")).toContainText("Ana");
    await shot(ana, "a2-published");
  });

  await step("group B: Gus (phone, logged out) finds it, plays it and reads the recipe", async () => {
    await gus.page.goto(BASE + "/");
    await gus.page.getByRole("link", { name: "Browse games" }).click();
    await expect(gus.page).toHaveURL(/\/gallery$/);
    const card = gus.page.getByRole("list", { name: "Games" }).getByRole("link", { name: a.title });
    await expect(card).toBeVisible();
    await shot(gus, "b1-gallery");
    await card.click();
    await expect(gus.page.getByRole("heading", { name: a.title, level: 1 })).toBeVisible();
    const seen = await playInGallery(gus, a.title);
    expect(seen.tuning.jump_velocity, "the original's jump").toBe(-560);
    await shot(gus, "b2-playing");
    await gus.page.getByRole("tab", { name: "Recipe" }).click();
    await expect(gus.page.getByRole("region", { name: "GameSoul" })).toContainText(a.title.split(" ")[0]!);
    await expect(gus.page.getByRole("region", { name: "Plan" })).toBeVisible();
    await shot(gus, "b3-recipe", gus.page, true);
  });

  let partyB = "";
  await step("group B: Gus taps Remix as a guest, saves his stuff, lands in a party with the original's pitch; Hal joins", async () => {
    await gus.page.getByTestId("tab-about").click();
    await gus.page.getByTestId("remix-with-friends").click();
    await expect(gus.page).toHaveURL(new RegExp(`/remix/${a.slug}\\?version=bp-v1$`));
    await gus.page.getByLabel("Your name").fill("Gus");
    await gus.page.getByRole("button", { name: "Remix" }).click();
    await expect(gus.page).toHaveURL(/\/party\/p_\w+$/);
    partyB = new URL(gus.page.url()).pathname;
    await expect(gus.page.getByRole("region", { name: "Remixing" })).toContainText(`Remixing ${a.title}`);
    await gus.page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("buildparty.seat.") && /hostToken/.test(localStorage.getItem(k) ?? "")));
    await shot(gus, "b4-remix-lobby");
    await saveMyStuff(gus, partyB);
    const banner = gus.page.getByRole("region", { name: "Remixing" });
    await expect(banner).toContainText(pitchA.slice(0, 40));
    await tab(gus, "Party");
    const invite = await gus.page.getByLabel("Invite link").inputValue();
    await hal.page.goto(invite);
    await hal.page.getByLabel("Your name").fill("Hal");
    await hal.page.getByRole("button", { name: "Join" }).click();
    await expect(hal.page).toHaveURL(new RegExp(`${partyB}$`));
    await hal.page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("buildparty.seat.") && /memberToken/.test(localStorage.getItem(k) ?? "")));
    await saveMyStuff(hal, partyB);
  });

  await step("group B: keep the base, realize, build the remix", async () => {
    await tab(gus, "Party");
    await gus.page.getByTestId("start-phase").click();
    const base = (p: Person) => p.page.getByRole("article", { name: `Remix: ${a.title}` });
    for (const p of [gus, hal]) {
      await tab(p, "Board");
      await expect(base(p)).toContainText(pitchA.slice(0, 40), { timeout: 30_000 });
      await base(p).getByRole("button", { name: /^Vote up / }).click();
    }
    await realizeAndApprove([gus, hal]);
    await shot(gus, "b5-built");
  });

  await step("group B: in the remix's world, Gus's \"make jumps higher\" goes live", async () => {
    await joinWorld(gus);
    expect(serverProbe()?.tuning.jump_velocity, "the remix starts with the original's jump").toBe(-560);
    await say(gus, "make jumps higher");
    await heard(gus, /Send "make jumps higher" to the studio\?/);
    await say(gus, "yes");
    const want = (v?: Probe) => (LIVE ? (v?.tuning.jump_velocity ?? 0) < -560 : v?.tuning.jump_velocity === -700);
    await expect.poll(async () => want(serverProbe()) && want(await frameProbe(gus.game!)), { timeout: LIVE ? 900_000 : 180_000, intervals: [500] }).toBe(true);
    expect(await gus.game!.evaluate(() => (window as unknown as { __bpStayed?: boolean }).__bpStayed === true), "Gus never left the world").toBe(true);
    expect(serverProbe()?.version.patches?.length ?? 0, "a live patch").toBeGreaterThanOrEqual(1);
    await shot(gus, "b6-jumps-higher", gus.game);
    await gus.game!.close();
  });

  await step("group B: playtest version 1 and Gus publishes the remix", async () => {
    await gus.page.bringToFront();
    await playtestVersion1(gus);
    b = await publish(gus, "remix, platformer");
    expect(b.slug).not.toBe(a.slug);
    await shot(gus, "b7-published");
  });

  await step("the credit chain shows B's game as a remix of A's; it plays with the change", async () => {
    await hal.page.goto(BASE + `/gallery/${b.slug}`);
    await hal.page.getByTestId("tab-credits").click();
    const credits = hal.page.getByTestId("credits");
    await expect(credits).toContainText("Gus");
    const chain = credits.getByRole("listitem").first();
    await expect(chain).toContainText(`Remix of ${a.title}`);
    await expect(chain).toContainText("Ana");
    await expect(chain.getByRole("link", { name: a.title })).toHaveAttribute("href", `/gallery/${a.slug}`);
    const seen = await playInGallery(hal, b.title);
    expect(LIVE ? (seen.tuning.jump_velocity ?? 0) < -560 : seen.tuning.jump_velocity === -700, `the published remix has Gus's change: ${JSON.stringify(seen.tuning)}`).toBe(true);
    await shot(hal, "c1-credits");
    // The original lists the remix.
    const info = await hal.page.request.get(BASE + `/games/${a.slug}/remix-info`);
    expect((await info.json()).remixCount).toBe(1);
  });

  await step("the export zip of B's game imports headless", async () => {
    const href = await hal.page.getByRole("link", { name: "Download project" }).getAttribute("href");
    expect(href).toMatch(new RegExp(`^/games/${b.slug}/export\\?version=bp-v1$`));
    const res = await hal.page.request.get(BASE + href!);
    expect(res.status()).toBe(200);
    const dir = join(data, "export-b");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "game.zip"), await res.body());
    const unzip = spawnSync("unzip", ["-q", "-o", "game.zip", "-d", "project"], { cwd: dir, encoding: "utf8" });
    expect(unzip.status, unzip.stderr).toBe(0);
    let root = join(dir, "project");
    if (!existsSync(join(root, "project.godot"))) root = join(root, readdirSync(root).find((d) => existsSync(join(root, d, "project.godot")))!);
    expect(existsSync(join(root, "project.godot"))).toBe(true);
    expect(existsSync(join(root, ".buildparty", "chat.json")), "no private chat in a public download").toBe(false);
    const r = spawnSync(GODOT!, ["--headless", "--path", root, "--import"], { encoding: "utf8", timeout: 240_000, env: { ...process.env, XDG_DATA_HOME: join(dir, "xdg") } });
    const out = `${r.stdout}\n${r.stderr}`;
    writeFileSync(join(OUT, "export-import.log"), out);
    expect(r.status, out.slice(-2000)).toBe(0);
    const errors = out.split("\n").filter((l) => /SCRIPT ERROR|Parse Error|^ERROR:/.test(l) && !/resources still in use at exit/.test(l));
    expect(errors, "Godot import errors").toEqual([]);
    expect(readFileSync(join(root, "scripts/player.gd"), "utf8")).toMatch(LIVE ? /JUMP_VELOCITY/ : /const JUMP_VELOCITY := -700/);
  });

  await step("Ana unpublishes A's game: B's game still plays, credit \"original removed\"", async () => {
    await ana.page.goto(BASE + `/me/publish?game=${a.slug}`);
    await ana.page.getByRole("button", { name: "Unpublish" }).click();
    await expect(ana.page.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
    await gus.page.goto(BASE + `/gallery/${a.slug}`);
    await expect(gus.page.getByRole("heading", { name: "This game is hidden" })).toBeVisible();
    await gus.page.goto(BASE + `/gallery/${b.slug}`);
    await gus.page.getByTestId("tab-credits").click();
    const chain = gus.page.getByTestId("credits").getByRole("listitem").first();
    await expect(chain).toContainText("Remix of original removed");
    await expect(chain).not.toContainText(a.title);
    await playInGallery(gus, b.title);
    await shot(gus, "d1-original-removed");
  });

  await step("Ana, Ben and Hal report B's game: it is hidden; Mo restores it", async () => {
    for (const p of [ana, ben, hal]) {
      await p.page.goto(BASE + `/gallery/${b.slug}`);
      await p.page.getByRole("button", { name: "Report" }).click();
      await p.page.getByLabel(/What's wrong\?/).selectOption({ index: 1 });
      await p.page.getByLabel(/Anything to add\?/).fill(`${p.name}: e2e report`);
      await p.page.getByRole("button", { name: "Send report" }).click();
      await expect(p.page.getByRole("status")).toContainText("Thanks, we'll take a look.");
    }
    await shot(hal, "e1-reported");
    // Gus still sees his own game; anyone else (a logged-out visitor) gets the hidden page.
    await gus.page.goto(BASE + `/gallery/${b.slug}`);
    await expect(gus.page.getByRole("heading", { name: b.title, level: 1 })).toBeVisible();
    const visitor = await (await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true })).newPage();
    await visitor.goto(BASE + `/gallery/${b.slug}`);
    await expect(visitor.getByRole("heading", { name: "This game is hidden" })).toBeVisible();
    await visitor.goto(BASE + "/gallery");
    await expect(visitor.getByRole("list", { name: "Games" }).getByRole("link", { name: b.title })).toHaveCount(0);

    await mo.page.goto(BASE + "/admin");
    const row = mo.page.getByTestId("admin-queue").getByRole("listitem", { name: b.title });
    await expect(row).toContainText("hidden by reports");
    await expect(row).toContainText("3 reporters");
    // UI-6: the queue on the left opens the case on the right, with one action row.
    await row.getByRole("button").click();
    const caseCard = mo.page.getByTestId("admin-case");
    await expect(caseCard.getByRole("heading", { name: b.title })).toBeVisible();
    await shot(mo, "e2-admin-queue");
    await caseCard.getByRole("button", { name: "Restore" }).click();
    await expect(caseCard.getByRole("button", { name: "Restore" })).toHaveCount(0);
    await visitor.goto(BASE + `/gallery/${b.slug}`);
    await expect(visitor.getByRole("heading", { name: b.title, level: 1 })).toBeVisible();
    await visitor.goto(BASE + "/gallery");
    await expect(visitor.getByRole("list", { name: "Games" }).getByRole("link", { name: b.title })).toBeVisible();
    await visitor.context().close();
    await gus.page.goto(BASE + `/gallery/${b.slug}`);
    await playInGallery(gus, b.title);
    await shot(gus, "e3-restored");
  });

  for (const p of [mo, ana, ben, gus, hal]) await p.ctx.close();
});
