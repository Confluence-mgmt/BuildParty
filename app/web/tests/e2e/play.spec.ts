import { mkdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { friendJoins, hostStarts, MOCK, noHorizontalScroll } from "./helpers";

// UI-5 (hybrid UI spec rows 8 and 9) in the built client against the mock
// party server: the play-first stage, the world on the Stage with its HUD, a
// world toast whose Undo rewinds through the confirmation, a playtest rated
// on the fun card (score + tags, and "Say more" to the buddy), a rewind to a
// save point, and the call-out bottom sheet. Screenshots at 390x844 and
// 1440x900 go to BP_SCREENSHOT_DIR (the PR's before/after pairs).
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const SHOT = readFileSync(new URL("./fixtures/callout-coin.jpg", import.meta.url)).toString("base64");

/** Stands in for the game's web build (the real one is a Godot export; world-e2e plays that). */
async function fakeGame(ctx: BrowserContext) {
  const page = `<!doctype html><html lang="en"><title>Game</title><body style="margin:0;background:#000;display:grid;place-items:center;height:100vh"><img alt="The game" style="width:100%;height:100%;object-fit:cover" src="data:image/jpeg;base64,${SHOT}"></body></html>`;
  for (const pattern of ["**/worlds/glow/**", "**/play/glow--*/**"]) await ctx.route(pattern, (r) => r.fulfill({ contentType: "text/html", body: page }));
}

async function axeClean(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("[role=log]").exclude("iframe").analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 4).join(" | ")}`), "axe violations").toEqual([]);
}

async function tapsAtLeast48(page: Page, scope: string) {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    for (const root of Array.from(document.querySelectorAll(sel)))
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("button, input, select, textarea, a.button"))) {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && r.height < 47.5) out.push(`${el.tagName} "${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.height)} px`);
      }
    return out;
  }, scope);
  expect(small, "taps under 48 px").toEqual([]);
}

const feedback = async (partyId: string) =>
  (await (await fetch(`${MOCK}/mock/parties/${partyId}/feedback`)).json()) as { feedback: { memberId: string; fun?: number; tags?: string[]; more?: boolean }[]; versions: { n: number; current: boolean }[] };
const currentSave = async (partyId: string) => (await feedback(partyId)).versions.find((x) => x.current)?.n;

test("UI-5: play-first stage, world HUD, toast Undo, fun card, rewind, call-out sheet", async ({ browser }) => {
  test.setTimeout(90_000);
  mkdirSync(OUT, { recursive: true });
  const host = await hostStarts(browser);
  await host.page.setViewportSize(DESKTOP);
  await fakeGame(host.page.context());
  const ana = await friendJoins(browser, host.invite, "Ana", PHONE);
  await fakeGame(ana.context());
  await fetch(`${MOCK}/mock/parties/${host.partyId}/play`, { method: "POST" });

  // 1. The game is the Stage: a big Play in the centre, save points under it.
  const stage = host.page.getByTestId("play-stage");
  await expect(stage.getByTestId("play-big")).toBeVisible();
  await expect(host.page.getByTestId("save-points").getByRole("listitem")).toHaveCount(2);
  await expect(host.page.getByTestId("save-play-1")).toHaveAttribute("href", /\/play\/glow--v1\/$/);
  await expect(host.page.getByTestId("save-points").getByRole("listitem").first()).toContainText("v2 · Jumps higher · fun 4.0 of 5 · Ana");
  await host.page.screenshot({ path: `${OUT}/ui5-stage-desktop.png`, animations: "disabled" });
  await ana.getByTestId("tab-stage").click();
  await expect(ana.getByTestId("play-big")).toBeVisible();
  await noHorizontalScroll(ana);
  await tapsAtLeast48(ana, "[data-testid=play-stage]");
  await ana.screenshot({ path: `${OUT}/ui5-stage-phone.png`, fullPage: true, animations: "disabled" });
  await axeClean(host.page);

  // 2. Play: the live world full-bleed with the thin HUD; the phase bar collapses to "Back to party".
  await stage.getByTestId("play-big").click();
  const view = host.page.getByTestId("play-view");
  await expect(view.locator("iframe[title='Game world']")).toBeVisible();
  await expect(view.getByTestId("world-hud").getByRole("listitem")).toHaveCount(2);
  await expect(host.page.getByRole("navigation", { name: /phase/i })).toHaveCount(0);
  await ana.getByTestId("play-big").click();
  await expect(ana.getByTestId("world-hud")).toBeVisible();
  await expect(ana.getByRole("tablist")).toHaveCount(0);

  // 3. A change lands: a toast in Ana's colour; the host's Undo asks first, then rewinds to the save point.
  await fetch(`${MOCK}/mock/parties/${host.partyId}/reload`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ who: "Ana", task: "jumps higher" }) });
  const toast = host.page.getByTestId("world-toast");
  await expect(toast).toContainText("Ana's buddy: jumps higher");
  await expect(toast.getByRole("status")).toHaveAttribute("style", /--seat: var\(--p2\)/);
  await host.page.screenshot({ path: `${OUT}/ui5-world-toast-desktop.png`, animations: "disabled" });
  await expect(ana.getByTestId("world-toast").getByRole("status")).toBeVisible();
  await ana.screenshot({ path: `${OUT}/ui5-world-phone.png`, animations: "disabled" });
  await expect(ana.getByTestId("world-toast").getByRole("button", { name: "Undo" })).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  const undo = host.page.getByRole("dialog", { name: "Undo: back to save point v2?" });
  await expect(undo).toContainText("Rewinding is free and keeps everyone's notes.");
  await undo.getByTestId("rewind-confirm").click();
  await expect(host.page.getByRole("log", { name: /Chat with/ })).toContainText("rolled the game back to version 2");
  await host.page.getByRole("button", { name: "Back to party" }).click();
  await ana.getByRole("button", { name: "Back to party" }).click();

  // 4. A playtest: Ana plays the frozen version, then rates it on the fun card (score + tags).
  await host.page.getByTestId("playtest-start").click();
  await ana.getByTestId("tab-stage").click();
  await expect(ana.getByTestId("play-big")).toHaveText("Play version 3");
  await ana.getByTestId("play-big").click();
  await expect(ana.getByTestId("hud-timer")).toContainText("v3 ·");
  await host.page.getByRole("button", { name: "End playtest" }).click();
  const card = ana.getByTestId("fun-card");
  await expect(card).toBeVisible();
  await expect(ana.getByTestId("play-view")).toHaveCount(0);
  await card.getByRole("button", { name: "Fun 2 of 5" }).click();
  await card.getByTestId("fun-tag-too-hard").click();
  await card.getByTestId("fun-tag-confusing").click();
  await noHorizontalScroll(ana);
  await tapsAtLeast48(ana, "[data-testid=fun-card]");
  await ana.screenshot({ path: `${OUT}/ui5-fun-card-phone.png`, animations: "disabled" });
  await card.getByTestId("fun-send").click();
  await expect(ana.getByText("Thanks, your feedback is in.")).toBeVisible();
  // The host says more: the score and tags go in, the buddy asks the rest in chat.
  const hostCard = host.page.getByTestId("fun-card");
  await hostCard.getByRole("button", { name: "Fun 4 of 5" }).click();
  await hostCard.getByTestId("fun-tag-more").click();
  await host.page.screenshot({ path: `${OUT}/ui5-fun-card-desktop.png`, animations: "disabled" });
  await hostCard.getByTestId("fun-say-more").click();
  await expect(host.page.getByRole("log", { name: /Chat with/ })).toContainText("One thing to change?");
  expect((await feedback(host.partyId)).feedback).toEqual([
    { memberId: expect.any(String), fun: 2, tags: ["too-hard", "confusing"] },
    { memberId: "host", fun: 4, tags: ["more"], more: true },
  ]);
  await host.page.getByRole("complementary", { name: "Buddy chat" }).getByRole("textbox").fill("add a second level");
  await host.page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(host.page.getByRole("log", { name: /Chat with/ })).toContainText("Thanks for playtesting");
  expect((await feedback(host.partyId)).feedback[1]).toEqual({ memberId: "host", fun: 4, tags: ["more"], note: "add a second level" });

  // 5. Rewind to a save point: the confirmation names what changes; the game goes back.
  await host.page.getByTestId("rewind-1").click();
  const sheet = host.page.getByRole("dialog", { name: "Rewind to v1?" });
  await expect(sheet.getByRole("list", { name: "Undone" }).getByRole("listitem")).toHaveText(["v2 · Jumps higher · Ana", "v3 · Played again · Mike"]);
  await host.page.screenshot({ path: `${OUT}/ui5-rewind-desktop.png`, animations: "disabled" });
  await sheet.getByTestId("rewind-confirm").click();
  await expect.poll(() => currentSave(host.partyId)).toBe(1);
  await expect(host.page.getByTestId("save-points").getByRole("listitem").last()).toContainText("Now");
  await ana.getByTestId("tab-stage").click();
  await ana.screenshot({ path: `${OUT}/ui5-save-points-phone.png`, fullPage: true, animations: "disabled" });

  // 6. The call-out sheet: a bottom Sheet with big chips over the game.
  await ana.getByTestId("tab-party").click();
  await ana.getByTestId("world-play-here").click();
  // The game in the Stage frame calls out (as the kit's bp_callout does: postMessage to its parent).
  const game = ana.frameLocator("[data-testid=play-view] iframe");
  await expect(game.getByRole("img", { name: "The game" })).toBeVisible();
  await ana.frames().find((f) => f.url().includes("/worlds/glow/"))!.evaluate(
    (shot) => window.parent.postMessage({ type: "bp-callout", v: 1, game: "kit", objectId: "coin_5_7", label: "coin_5_7", marker: { x: 0.165, y: 0.707 }, screenshot: shot }, "*"),
    `data:image/jpeg;base64,${SHOT}`,
  );
  const callout = ana.getByRole("dialog", { name: "What's wrong with the coin?" });
  await expect(callout).toBeVisible();
  await expect(callout.getByTestId("callout-chip-too-big")).toBeVisible();
  await ana.screenshot({ path: `${OUT}/ui5-callout-phone.png`, animations: "disabled" });
  await callout.getByRole("button", { name: "Cancel" }).click();
  await expect(callout).toHaveCount(0);
});

test("UI-5: no horizontal scroll at 360 px on the play stage and in the world", async ({ browser }) => {
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana");
  await fakeGame(ana.context());
  await fetch(`${MOCK}/mock/parties/${host.partyId}/play`, { method: "POST" });
  await ana.getByTestId("tab-stage").click();
  await expect(ana.getByTestId("play-big")).toBeVisible();
  await noHorizontalScroll(ana);
  await ana.getByTestId("play-big").click();
  await expect(ana.getByTestId("world-hud")).toBeVisible();
  await noHorizontalScroll(ana);
});
