// T-46 acceptance (M5, dry, $0): the Godot group ships for desktop and Steam,
// and the pre-launch pieces work together in one live session. The real party
// server as `npm start` (and the Docker image) wires it: server/app/src/boot.ts
// with fake models, through server/app/tests/m5-e2e/server.ts (one test hook:
// SIGUSR2 throws an injected error). Real Godot for the desktop exports.
// The Roblox group's lane tasks, gates and .rbxl run on the real Roblox tools
// in the `roblox` CI job (server/engines/roblox/m5-group.test.ts); its party
// steps (the realize pick, the gallery's engine, a remix) run here.
//
//   1. Onboarding: Ana, on a phone, goes from the landing page to her lobby in
//      exactly 2 taps; Ben joins from the invite link on a desktop.
//   2. Godot group: Ana (desktop, the seeded platformer party's host) saves
//      her stuff with a passkey and publishes Rooftop Relay; the game page
//      offers desktop downloads; real Godot builds the Windows, Linux and
//      macOS zips, which download; the published project's export zip is laid
//      out for SteamPipe (dry) and the upload step skips without Steam keys.
//   2b. Roblox group: Ben remixes Rooftop Relay with Cleo and they vote Roblox,
//      then the obby kit, in realize: the plan is a Roblox plan with Roblox
//      lanes. Ana publishes Sky Steps (a Roblox game); its gallery page says
//      Roblox; Cleo's remix of it keeps Roblox and the obby kit without a vote.
//   3. /metrics: refused without the token; with it, it shows this run.
//   4. ErrorReporter: an injected crash (outside any request) reaches the mock Sentry, redacted.
//   5. Legal pages and the licence page render.
//   6. Rate limits: auth class 429 with Retry-After, 413, 411.
//   7. Backup mid-session, stop, wipe, restore, start: the party continues.
//   8. `ops preflight` (T-44, deploy/ops): passes or skips only key-gated items.
// Videos, screenshots and results.json in test-results/m5-e2e/.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, request as httpRequest, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const OUT = resolve("test-results/m5-e2e");
const SHOTS = join(OUT, "screens");
const VIDEOS = join(OUT, "videos");
const PORT = Number(process.env.BP_M5_PORT ?? 2617);
// localhost, not 127.0.0.1: a passkey's relying party must be a domain name.
const BASE = `http://localhost:${PORT}`;
const GODOT = process.env.GODOT;
const REPO = resolve("../..");
const SERVER_DIR = join(REPO, "server/app");
const METRICS_TOKEN = "m5-e2e-metrics-token-0123456789";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const root = mkdtempSync(join(tmpdir(), "bp-m5-e2e-"));
const data = join(root, "data");
const backups = join(root, "backups");
const seedFile = join(root, "seed.json");
const log: string[] = [];
const results: { step: string; status: "passed" | "failed"; detail?: string }[] = [];
let server: ChildProcess | undefined;

// ------------------------------------------------------------------ mock Sentry

const envelopes: string[] = [];
let sentry: Server | undefined;
let sentryPort = 0;

async function startSentry(): Promise<void> {
  sentry = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      if (req.method === "POST" && /^\/api\/\d+\/envelope\/$/.test(req.url ?? "")) envelopes.push(body);
      res.writeHead(200, { "content-type": "application/json" }).end('{"id":"ok"}');
    });
  });
  await new Promise<void>((r) => sentry!.listen(0, "127.0.0.1", () => r()));
  sentryPort = (sentry.address() as { port: number }).port;
}

// ------------------------------------------------------------------ server

function serverEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PORT: String(PORT),
    HOST: "127.0.0.1",
    PUBLIC_URL: BASE,
    // Everything in one data dir, default layout (as the image's /data volume): what a backup covers.
    DATABASE_PATH: join(data, "buildparty.sqlite"),
    WEB_DIR: resolve("dist"),
    BUILDPARTY_MODELS: "fake",
    ANTHROPIC_API_KEY: "",
    SAFETY_MODELS: "fake",
    // As behind Fly's proxy: each person's own address comes in X-Forwarded-For (so the T-41 guard limits them).
    TRUSTED_PROXY: "loopback",
    METRICS_TOKEN,
    SENTRY_DSN: `http://m5publickey@127.0.0.1:${sentryPort}/4242`,
    SENTRY_ENVIRONMENT: "m5-e2e",
    BACKUP_DIR: backups,
    // Backups on, as in production (preflight checks it); the hourly schedule does not fire in
    // this run, so the drill takes its backup by hand, mid-session, and restores that one by id.
    BACKUP_EVERY_MINUTES: "60",
    BP_GAME_HOST: "local",
    BP_GAME_PORTS: process.env.BP_M5_GAME_PORTS ?? "9380-9389",
    BP_GAME_MEMORY_MB: "0",
    BP_GAME_CPU_PERCENT: "0",
    GODOT: GODOT!,
    M5_SEED: seedFile,
  };
}

async function startServer(): Promise<void> {
  const child = spawn(process.execPath, ["--import", "tsx", "tests/m5-e2e/server.ts"], { cwd: SERVER_DIR, env: serverEnv(), stdio: ["ignore", "pipe", "pipe"], detached: true });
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

/** A command of the repo (the backup CLI, the Steam tools), with the server's own environment. */
function run(cmd: string, args: string[], cwd: string, extra: NodeJS.ProcessEnv = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...serverEnv(), ...extra }, encoding: "utf8", timeout: 600_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  log.push(`$ ${cmd} ${args.join(" ")}`, ...out.split("\n").filter(Boolean));
  return { code: r.status, out };
}

test.beforeAll(async () => {
  // On CI a missing Godot is a failure, never a green skip.
  if (!GODOT && process.env.CI) throw new Error("GODOT is not set (scripts/ci/install-godot.sh --desktop-templates)");
  test.skip(!GODOT, "needs GODOT (scripts/ci/install-godot.sh --desktop-templates)");
  await startSentry();
  const seeded = run(process.execPath, ["--import", "tsx", "tests/m5-e2e/seed.ts"], SERVER_DIR);
  if (seeded.code !== 0) throw new Error(`seed failed:\n${seeded.out}`);
  await startServer();
});

test.afterAll(async () => {
  await stopServer();
  sentry?.close();
  writeFileSync(join(OUT, "server.log"), log.join("\n") + "\n");
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2) + "\n");
  if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------ people

interface Person {
  name: string;
  phone: boolean;
  ctx: BrowserContext;
  page: Page;
  passkey?: { cdp: CDPSession; id: string };
}

const ADDRESS: Record<string, string> = { Ana: "198.51.100.20", AnaDesk: "198.51.100.20", Ben: "203.0.113.30", Cleo: "203.0.113.41" };

async function person(browser: Browser, name: string, phone: boolean, init?: (ctx: BrowserContext) => Promise<unknown>): Promise<Person> {
  const ctx = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    recordVideo: { dir: VIDEOS, size: phone ? PHONE : DESKTOP },
  });
  await ctx.route("**/*", (route) => route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ADDRESS[name] ?? "192.0.2.99" } }));
  if (init) await init(ctx);
  const page = await ctx.newPage();
  const p: Person = { name, phone, ctx, page };
  // A Chrome virtual authenticator: this browser's platform passkey.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  p.passkey = { cdp, id: authenticatorId };
  return p;
}

const shot = (p: Person, step: string, fullPage = false) =>
  p.page.screenshot({ path: join(SHOTS, `${step}-${p.name.toLowerCase()}-${p.phone ? "phone" : "desktop"}.png`), fullPage });

async function step(name: string, fn: () => Promise<void>) {
  await test.step(name, async () => {
    try {
      await fn();
      results.push({ step: name, status: "passed" });
    } catch (e) {
      results.push({ step: name, status: "failed", detail: (e as Error).message.slice(0, 400) });
      throw e;
    }
  });
}

/** Raw HTTP, for what fetch cannot send (no Content-Length, a lying Content-Length). */
function raw(method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((done, fail) => {
    const req = httpRequest({ host: "127.0.0.1", port: PORT, method, path, headers }, (res) => {
      res.resume();
      done({ status: res.statusCode ?? 0, headers: res.headers });
    });
    req.on("error", fail);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/**
 * fetch, retried once when the server had closed a kept-alive socket: the
 * long spawnSync steps (desktop export, backup CLI) block this process's event
 * loop, so the client only sees the server's idle close when it reuses the socket.
 */
async function get(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (!/fetch failed/.test((e as Error).message)) throw e;
    return fetch(url, init);
  }
}

const REALIZE_VOTE = /^(Group vote|Pick a look)$/;
const REALIZE_PICK_A = /^(Vote a|Pick style a): /;

/**
 * Every realize question until the plan waits to be locked in. Each friend
 * votes the option a `pick` pattern names when the question has one (and that
 * pick is marked seen), else option a (the M3/M4 e2es' way). Stops at the plan.
 */
async function realize(people: Person[], pick: Record<string, RegExp>): Promise<Record<string, boolean>> {
  const host = people[0]!;
  const seen = Object.fromEntries(Object.keys(pick).map((k) => [k, false]));
  for (const p of people) await expect(p.page.getByTestId("phase-banner")).toContainText("Realize together", { timeout: 60_000 });
  for (let i = 0; i < 16; i++) {
    const vote = host.page.getByRole("region", { name: REALIZE_VOTE });
    const approve = host.page.getByRole("region", { name: /Lock in the plan/ });
    await expect(vote.or(approve).first()).toBeVisible({ timeout: 60_000 });
    if (await approve.isVisible()) return seen;
    const question = (await vote.locator(".question").innerText()).trim();
    for (const p of people) {
      const v = p.page.getByRole("region", { name: REALIZE_VOTE }).filter({ has: p.page.locator(".question", { hasText: question }) });
      // Every friend votes on every question: a page that never shows it fails here, not as a timeout later.
      await v.waitFor({ timeout: 15_000 });
      let button = v.getByRole("button", { name: REALIZE_PICK_A });
      for (const [k, re] of Object.entries(pick)) {
        const b = v.getByRole("button", { name: re });
        if (await b.count()) {
          seen[k] = true;
          button = b;
        }
      }
      await button.click();
    }
    await expect(host.page.getByRole("region", { name: REALIZE_VOTE }).locator(".question").filter({ hasText: question })).toHaveCount(0, { timeout: 30_000 });
  }
  throw new Error("realize never reached the plan");
}

// ------------------------------------------------------------------ the run

test("M5: a Godot group ships for desktop and Steam; backups, metrics, errors, legal, onboarding and limits hold in one session", async ({ browser }) => {
  type Seat = { partyId: string; hostToken: string; slug: string };
  const seed = JSON.parse(readFileSync(seedFile, "utf8")) as Seat & { roblox: Seat };
  const ana = await person(browser, "Ana", true, async (ctx) =>
    // Every tap, kept across page loads in this tab (sessionStorage), so a flow that reloads cannot reset the count.
    ctx.addInitScript(() => {
      window.addEventListener("click", () => sessionStorage.setItem("bp-e2e-taps", String(Number(sessionStorage.getItem("bp-e2e-taps") ?? 0) + 1)), true);
    }),
  );
  const ben = await person(browser, "Ben", false);
  let party = "";

  await step("onboarding: landing to lobby in 2 taps on a phone; a friend joins from the invite", async () => {
    await ana.page.goto(BASE + "/");
    await expect(ana.page.getByRole("heading", { level: 1, name: "Make games with your friends and your AI buddies" })).toBeVisible();
    await shot(ana, "01-landing");
    await ana.page.getByRole("button", { name: "Start a party" }).tap();
    // The name is prefilled: a new visitor types nothing.
    await expect(ana.page.getByLabel("Your name")).not.toHaveValue("");
    await ana.page.getByRole("button", { name: "Open my lobby" }).tap();
    await expect(ana.page).toHaveURL(/\/party\/p_\w+$/);
    expect(await ana.page.evaluate(() => Number(sessionStorage.getItem("bp-e2e-taps") ?? 0)), "taps from landing to lobby").toBe(2);
    party = new URL(ana.page.url()).pathname;
    await shot(ana, "02-lobby");
    // On a phone the invite link is on the Party tab.
    await ana.page.getByTestId("tab-party").tap();
    const invite = await ana.page.getByLabel("Invite link").inputValue();
    await ben.page.goto(invite);
    await ben.page.getByLabel("Your name").fill("Ben");
    await ben.page.getByRole("button", { name: "Join" }).click();
    await expect(ben.page).toHaveURL(new RegExp(`${party}$`));
    await expect(ana.page.getByTestId("seat-filled")).toHaveCount(2);
    await shot(ben, "03-joined");
  });

  const anaDesk = await person(browser, "AnaDesk", false, async (ctx) =>
    ctx.addInitScript(
      (seats) => {
        for (const [partyId, hostToken] of seats)
          if (!localStorage.getItem(`buildparty.seat.${partyId}`)) localStorage.setItem(`buildparty.seat.${partyId}`, JSON.stringify({ name: "Ana", hostToken }));
      },
      [[seed.partyId, seed.hostToken], [seed.roblox.partyId, seed.roblox.hostToken]],
    ),
  );
  const version = "bp-v1";
  const zips: Record<string, number> = {};

  await step("Godot group: publish, desktop zips built by real Godot, SteamPipe layout (dry), upload skips", async () => {
    const page = anaDesk.page;
    await page.goto(BASE + "/me/publish");
    await page.getByRole("link", { name: "Save my stuff or sign in" }).click();
    await page.getByLabel("Your name").fill("Ana");
    await page.getByRole("button", { name: "Save my stuff" }).click();
    await expect(page).toHaveURL(/\/me\/games$/);
    await page.goto(BASE + "/me/publish");
    const row = page.getByRole("listitem", { name: "Rooftop Relay" });
    await row.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByLabel("Version")).toHaveValue(version);
    await page.getByLabel(/^Public/).check();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("status").getByRole("link", { name: "Open the game page" }).click();
    await expect(page).toHaveURL(new RegExp(`/gallery/${seed.slug}$`));
    const downloads = page.getByRole("group", { name: "Desktop download" });
    await expect(downloads).toBeVisible();
    await shot(anaDesk, "04-game-page-desktop-downloads");

    // Logged out, like any player: the published game's desktop builds (real Godot, one build per commit).
    for (const platform of ["windows", "linux", "macos"]) {
      const url = `${BASE}/games/${seed.slug}/desktop/${platform}?version=${version}`;
      const end = Date.now() + 8 * 60_000;
      let state = "";
      while (Date.now() < end) {
        const r = await get(`${url}&prepare=1`);
        state = ((await r.json()) as { state: string }).state;
        if (state === "ready" || state === "failed") break;
        await new Promise((d) => setTimeout(d, 3000));
      }
      expect(state, `${platform} desktop build`).toBe("ready");
      const zip = await get(url);
      expect(zip.status, `${platform} zip`).toBe(200);
      expect(zip.headers.get("content-type")).toContain("application/zip");
      const bytes = Buffer.from(await zip.arrayBuffer());
      expect(bytes.subarray(0, 2).toString("latin1"), `${platform} is a zip`).toBe("PK");
      expect(bytes.length, `${platform} zip size`).toBeGreaterThan(1_000_000);
      zips[platform] = bytes.length;
      writeFileSync(join(root, `${platform}.zip`), bytes);
    }
    const listing = spawnSync("unzip", ["-l", join(root, "linux.zip")], { encoding: "utf8" });
    expect(listing.stdout).toMatch(/\.x86_64\b/);

    // The published project (the gallery's "Download project") -> the server's desktop exporter -> SteamPipe.
    const project = await get(`${BASE}/games/${seed.slug}/export?version=${version}`);
    expect(project.status).toBe(200);
    writeFileSync(join(root, "project.zip"), Buffer.from(await project.arrayBuffer()));
    const game = join(root, "project");
    expect(spawnSync("unzip", ["-q", join(root, "project.zip"), "-d", game]).status).toBe(0);
    const gameDir = existsSync(join(game, "project.godot")) ? game : join(game, readdirSync(game).find((d) => existsSync(join(game, d, "project.godot")))!);
    const desk = join(root, "desktop");
    const exp = run(process.execPath, ["--import", "tsx", "godot/export-desktop/cli.ts", gameDir, desk, "--slug", seed.slug, "--version", version], join(REPO, "server/engines"));
    expect(exp.code, exp.out.slice(-2000)).toBe(0);
    const steam = join(root, "steam");
    const lay = run(process.execPath, [join(REPO, "tools/steam/steampipe.mjs"), "layout", "--builds", desk, "--out", steam], REPO);
    expect(lay.code, lay.out).toBe(0);
    const app = readFileSync(join(steam, "scripts/app_build.vdf"), "utf8");
    expect(app).toMatch(/"Preview"\s+"1"/);
    expect(app).toMatch(/"AppID"\s+"1000"/);
    // The game's own name (its GameSoul), not the kit's (debug log, T-46).
    expect(app).toMatch(/"Desc"\s+"Rooftop Relay bp-v1/);
    for (const p of ["windows", "linux", "macos"]) {
      expect(existsSync(join(steam, `scripts/depot_build_${p}.vdf`)), `depot ${p}`).toBe(true);
      expect(readdirSync(join(steam, "content", p)).length, `content/${p}`).toBeGreaterThan(0);
    }
    writeFileSync(join(OUT, "app_build.vdf"), app);
    const up = run("bash", [join(REPO, "tools/steam/upload.sh"), desk, "--preview"], REPO, { STEAM_APP_ID: "", STEAM_BUILDER_USER: "", STEAM_CONFIG_VDF: "" });
    expect(up.code, up.out).toBe(0);
    expect(up.out).toMatch(/SKIP/);
  });

  const cleo = await person(browser, "Cleo", false);
  /** A party's remix game (the lobby banner's answer) and its plan.json on the server's data volume. */
  const remixGame = async (partyPath: string) => (await (await get(`${BASE}/parties/${partyPath.split("/").pop()}/remix`)).json()).gameId as string;
  const planOf = (gameId: string) => JSON.parse(readFileSync(join(data, "games", gameId, ".buildparty/plan.json"), "utf8")) as { engine?: string; kit?: { slug?: string } };

  await step("Roblox group: two friends vote Roblox and the obby kit in realize; the gallery says Roblox; a remix keeps it", async () => {
    // 1. Ben remixes Rooftop Relay (start fresh), Cleo joins, and the two pick Roblox in the realize vote.
    await ben.page.goto(`${BASE}/remix/${seed.slug}?version=${version}`);
    await ben.page.getByLabel("Your name").fill("Ben");
    await ben.page.getByRole("button", { name: "Remix" }).click();
    await expect(ben.page).toHaveURL(/\/party\/p_\w+$/);
    const picked = new URL(ben.page.url()).pathname;
    await ben.page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("buildparty.seat.") && /hostToken/.test(localStorage.getItem(k) ?? "")));
    const invite = await ben.page.getByLabel("Invite link").inputValue();
    await cleo.page.goto(invite);
    await cleo.page.getByLabel("Your name").fill("Cleo");
    await cleo.page.getByRole("button", { name: "Join" }).click();
    await expect(cleo.page).toHaveURL(new RegExp(`${picked}$`));
    await ben.page.getByTestId("start-phase").click();
    for (const p of [ben, cleo]) {
      const base = p.page.getByRole("article", { name: "Remix: Rooftop Relay" });
      await expect(base).toBeVisible({ timeout: 30_000 });
      await base.getByRole("button", { name: /^Vote up / }).click();
    }
    const steps = await realize([ben, cleo], { Roblox: /^Vote [a-z]: Roblox: builds and tests here/, kit: /^Vote [a-z]: Roblox obby: / });
    expect(steps.Roblox, "the target question offers Roblox").toBe(true);
    expect(steps.kit, "the Roblox kit question follows it").toBe(true);
    const pickedGame = await remixGame(picked);
    expect(planOf(pickedGame)).toMatchObject({ engine: "roblox", kit: { slug: "obby" } });
    const plan = ben.page.getByTestId("plan-view");
    for (const lane of ["Gameplay", "World", "UI", "Data"]) await expect(plan, `the ${lane} lane`).toContainText(lane);
    await shot(ben, "04b-roblox-plan");

    // 2. Ana publishes Sky Steps (a Roblox game); its gallery page and the gallery list say Roblox.
    await anaDesk.page.goto(BASE + "/me/publish");
    const row = anaDesk.page.getByRole("listitem", { name: "Sky Steps" });
    await row.getByRole("button", { name: "Publish" }).click();
    await expect(anaDesk.page.getByLabel("Version")).toHaveValue(version);
    await anaDesk.page.getByLabel(/^Public/).check();
    await anaDesk.page.getByRole("button", { name: "Publish", exact: true }).click();
    await anaDesk.page.getByRole("status").getByRole("link", { name: "Open the game page" }).click();
    await expect(anaDesk.page).toHaveURL(new RegExp(`/gallery/${seed.roblox.slug}$`));
    await expect(anaDesk.page.getByTestId("engine-tag")).toHaveText("Roblox");
    await expect(anaDesk.page.getByText("Download project and .rbxl")).toBeVisible();
    await shot(anaDesk, "04c-gallery-roblox");
    const { games: cards } = (await (await get(`${BASE}/api/gallery?sort=new`)).json()) as { games: { slug: string; engine?: string }[] };
    expect(cards.find((c) => c.slug === seed.roblox.slug)?.engine, "the gallery card's engine").toBe("roblox");
    expect(cards.find((c) => c.slug === seed.slug)?.engine).toBe("godot");

    // 3. Cleo remixes Sky Steps: realize keeps Roblox and the obby kit without asking.
    await cleo.page.goto(`${BASE}/remix/${seed.roblox.slug}?version=${version}`);
    await cleo.page.getByLabel("Your name").fill("Cleo");
    await cleo.page.getByRole("button", { name: "Remix" }).click();
    await expect(cleo.page).toHaveURL(/\/party\/p_\w+$/);
    const kept = new URL(cleo.page.url()).pathname;
    await cleo.page.getByTestId("start-phase").click();
    const base = cleo.page.getByRole("article", { name: "Remix: Sky Steps" });
    await expect(base).toBeVisible({ timeout: 30_000 });
    await base.getByRole("button", { name: /^Vote up / }).click();
    const asked = await realize([cleo], { target: /^Vote [a-z]: Roblox: builds and tests here/, kit: /^Vote [a-z]: Roblox obby: / });
    expect(asked, "a remix of a Roblox game is never asked the target or the Roblox kit").toEqual({ target: false, kit: false });
    await expect(cleo.page.getByRole("log", { name: /Chat with/ })).toContainText("Kept from the original game: Roblox", { timeout: 15_000 });
    expect(planOf(await remixGame(kept))).toMatchObject({ engine: "roblox", kit: { slug: "obby" } });
    await shot(cleo, "04d-remix-keeps-roblox");
    await ben.page.goto(BASE + party);
  });

  await step("/metrics: refused without the token; with it, this run's parties, players and requests", async () => {
    expect((await get(`${BASE}/metrics`)).status).toBe(401);
    const text = await (await get(`${BASE}/metrics`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } })).text();
    const value = (name: string) => Number(text.match(new RegExp(`^${name}(?:\\{[^}]*\\})? (\\S+)$`, "m"))?.[1] ?? NaN);
    expect(value("bp_parties_stored"), "two parties stored").toBeGreaterThanOrEqual(2);
    expect(value("bp_party_members"), "members of the parties").toBeGreaterThanOrEqual(3);
    expect(text).toMatch(/^bp_http_requests_total\{[^}]*route="\/games\/:id\/desktop\/:platform"/m);
    expect(text).toMatch(/^bp_process_uptime_seconds /m);
    writeFileSync(join(OUT, "metrics.txt"), text);
  });

  await step("ErrorReporter: an injected crash reaches the mock Sentry, redacted", async () => {
    const before = envelopes.length;
    process.kill(server!.pid!, "SIGUSR2");
    await expect.poll(() => envelopes.length, { timeout: 20_000 }).toBeGreaterThan(before);
    const env = envelopes.slice(before).join("\n");
    expect(env).toContain("m5-e2e injected crash");
    expect(env).toContain('"environment":"m5-e2e"');
    expect(env, "the token never leaves the server").not.toContain("PLANTEDSECRET");
    expect(env, "nor the email").not.toContain("ana@example.com");
    writeFileSync(join(OUT, "sentry-envelope.txt"), env);
  });

  await step("legal pages and the licence page render", async () => {
    const page = ben.page;
    for (const [slug, title] of [
      ["terms", "Terms of Service"],
      ["privacy", "Privacy Policy"],
      ["content", "Content Policy"],
      ["ai", "AI-generated content notice"],
      ["acceptable-use", "Acceptable Use"],
      ["cookies", "Cookies"],
    ] as const) {
      await page.goto(`${BASE}/legal/${slug}`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole("note", { name: "Draft" })).toContainText("DRAFT, needs lawyer review");
    }
    await page.goto(`${BASE}/legal/licenses`);
    await expect(page.getByRole("heading", { level: 2, name: "Borrowed code and art" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Godot Engine" })).toBeVisible();
    await shot(ben, "05-licences");
    await page.goto(`${BASE}/legal`);
    await expect(page.getByRole("link", { name: /Terms of Service/ }).first()).toBeVisible();
    await page.goto(BASE + party);
  });

  await step("rate limits: auth class 429 with Retry-After, oversized body 413, no length 411", async () => {
    // One flooding address (as behind the proxy); everyone else is untouched.
    const flood = { "x-forwarded-for": "192.0.2.77", "content-type": "application/json", "content-length": "2" };
    let limited: { status: number; headers: Record<string, string | string[] | undefined> } | undefined;
    for (let i = 0; i < 80 && !limited; i++) {
      const r = await raw("POST", `/parties/${seed.partyId}/ticket`, flood, "{}");
      if (r.status === 429) limited = r;
    }
    expect(limited, "the auth class limits one address").toBeDefined();
    expect(Number(limited!.headers["retry-after"])).toBeGreaterThan(0);
    const big = await raw("POST", "/parties", { "x-forwarded-for": "192.0.2.78", "content-type": "application/json", "content-length": String(4 * 1024 * 1024) });
    expect(big.status, "a body over the route's cap").toBe(413);
    const chunked = await raw("POST", "/parties", { "x-forwarded-for": "192.0.2.79", "content-type": "application/json", "transfer-encoding": "chunked" }, "{}");
    expect(chunked.status, "a write with no length").toBe(411);
    // The people in the party were not limited by any of it.
    expect((await get(`${BASE}/parties/${seed.partyId}`, { headers: { "x-forwarded-for": ADDRESS.Ben! } })).status).toBe(200);
  });

  await step("backup mid-session, stop, wipe, restore, start: the party continues", async () => {
    const taken = run(process.execPath, [join(REPO, "server/backup/bin/backup.mjs"), "run"], join(REPO, "server/backup"));
    expect(taken.code, taken.out).toBe(0);
    const listed = run(process.execPath, [join(REPO, "server/backup/bin/backup.mjs"), "list"], join(REPO, "server/backup"));
    const id = listed.out.split("\n").filter((l) => /\smanual\s/.test(l)).at(-1)?.split(/\s+/)[0];
    expect(id, listed.out).toBeTruthy();
    await stopServer();
    rmSync(data, { recursive: true, force: true });
    const restored = run(process.execPath, [join(REPO, "server/backup/bin/backup.mjs"), "restore", "--at", id!], join(REPO, "server/backup"));
    expect(restored.code, restored.out).toBe(0);
    await startServer();
    // Both seats work on the restored server, in the same party.
    await ana.page.reload();
    await ben.page.reload();
    await expect(ben.page).toHaveURL(new RegExp(`${party}$`));
    await ana.page.getByTestId("tab-party").tap();
    await expect(ana.page.getByTestId("seat-filled")).toHaveCount(2);
    // The party goes on: Ben talks to his buddy and hears back.
    const chat = ben.page.getByRole("log", { name: /Chat with/ });
    const before = await chat.getByTestId("chat-msg").count();
    await ben.page.getByPlaceholder(/^Message /).fill("I want rooftops we can race across");
    await ben.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => chat.getByTestId("chat-msg").count(), { timeout: 30_000 }).toBeGreaterThanOrEqual(before + 2);
    await shot(ben, "06-after-restore");
    // The published game came back too.
    expect((await get(`${BASE}/gallery/${seed.slug}`)).status).toBe(200);
  });

  await step("ops preflight: passes, or skips only the key-gated items", async () => {
    // T-44's operator command (deploy/ops, the image's /app/deploy/ops), against this server with its own env.
    const ops = join(REPO, "deploy/ops");
    expect(existsSync(ops), "T-44's deploy/ops").toBe(true);
    const r = run("sh", [ops, "preflight", "--base", BASE, "--json"], REPO);
    const report = JSON.parse(r.out.slice(r.out.indexOf("{"))) as { ok: boolean; checks: { id: string; status: string; detail: string }[] };
    writeFileSync(join(OUT, "preflight.json"), JSON.stringify(report, null, 2));
    expect(report.checks.filter((c) => c.status === "fail"), "no preflight check fails").toEqual([]);
    for (const c of report.checks.filter((x) => x.status === "skip")) expect(c.detail, `${c.id} skips only for a missing key or Mike-only setting`).toMatch(/\bkeys?\b|\bno [A-Z][A-Z0-9_]{2,}/);
    expect(report.ok).toBe(true);
    expect(r.code, r.out).toBe(0);
    results.push({ step: "ops preflight checks", status: "passed", detail: report.checks.map((c) => `${c.id}:${c.status}`).join(" ") });
  });

  writeFileSync(join(OUT, "zips.json"), JSON.stringify(zips, null, 2));
  for (const p of [ana, ben, anaDesk, cleo]) await p.ctx.close();
});
