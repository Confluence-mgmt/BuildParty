import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { friendJoins, hostStarts, noHorizontalScroll } from "./helpers";

// T-21 call-out sheet in the built client against the mock party server: the
// game (here: the page itself, as the "Play here" frame would) sends a
// call-out with a real kit screenshot (scripts/ci/callout_check.py on the
// platformer); the sheet shows it with the marker; chips and words go to
// POST /parties/:id/callouts; the buddy asks to confirm in chat; a yes puts
// the call-out on the Board with its thumbnail, linked to its task.
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";
const SHOT = `data:image/jpeg;base64,${readFileSync(new URL("./fixtures/callout-coin.jpg", import.meta.url)).toString("base64")}`;
const CALLOUT = {
  type: "bp-callout",
  v: 1,
  game: "BuildParty kit: platformer",
  objectId: "coin_5_7",
  label: "coin_5_7",
  scene: "res://kit/scenes/Coin.tscn",
  script: "res://kit/coin.gd",
  pos: { x: 176, y: 240, z: 0 },
  marker: { x: 0.165, y: 0.707 },
  screenshot: SHOT,
};

async function gameCallsOut(page: Page) {
  await page.evaluate((m) => window.postMessage(m, window.location.origin), CALLOUT);
}

test("call-out sheet: screenshot and marker, chips and words, confirm in chat, on the Board", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostStarts(browser);
  const ana = await friendJoins(browser, host.invite, "Ana");

  // Ana (phone) points at a coin in the game.
  const posted: unknown[] = [];
  ana.on("request", (r) => {
    if (r.method() === "POST" && /\/parties\/[^/]+\/callouts$/.test(r.url())) posted.push(r.postDataJSON());
  });
  await gameCallsOut(ana);
  const sheet = ana.getByRole("dialog", { name: "What's wrong with the coin?" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("img", { name: /pointed at the coin/ })).toBeVisible();
  const marker = sheet.getByTestId("callout-marker");
  await expect(marker).toBeVisible();
  // The marker sits where Ana pointed on the screenshot. UI-5: the bottom Sheet slides in, so wait for its
  // animations to end and measure the picture and the marker in the same frame.
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  const [img, dot] = await sheet.evaluate((el) =>
    [el.querySelector("img")!, el.querySelector('[data-testid="callout-marker"]')!].map((n) => {
      const r = n.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
  expect(Math.abs(dot!.x + dot!.width / 2 - (img!.x + img!.width * 0.165))).toBeLessThan(3);
  expect(Math.abs(dot!.y + dot!.height / 2 - (img!.y + img!.height * 0.707))).toBeLessThan(3);
  await sheet.getByRole("button", { name: "Too big" }).click();
  await sheet.getByLabel("Say it your way").fill("it hides the ledge");
  await noHorizontalScroll(ana);
  await ana.screenshot({ path: `${OUT}/callout-sheet-phone.png` });
  await sheet.getByRole("button", { name: "Send call-out" }).click();
  await expect(sheet).toHaveCount(0);
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ text: "it hides the ledge", chips: ["too-big"], objectId: "coin_5_7", scene: "kit/scenes/Coin.tscn", marker: CALLOUT.marker });

  // The buddy asks to confirm in chat (the sheet switched Ana to the chat tab).
  await expect(ana.getByTestId("tab-buddy")).toHaveAttribute("aria-selected", "true");
  await expect(ana.getByText("Make the coin smaller?")).toBeVisible();
  await ana.getByLabel("Message your buddy").fill("yes");
  await ana.getByRole("button", { name: "Send", exact: true }).click();
  await expect(ana.getByText(/Got it: "Make the coin smaller"/)).toBeVisible();

  // Everyone sees it on the Board, with its thumbnail and task.
  const list = host.page.getByRole("region", { name: "Call-outs" });
  const item = list.getByRole("listitem").first();
  await expect(item).toContainText("Ana on coin_5_7: it hides the ledge; too big");
  await expect(item).toContainText("being fixed");
  await expect(item.getByRole("link", { name: /Task: Make the coin smaller \(Call-outs\)/ })).toHaveAttribute("href", /#task-t-co_/);
  await expect(item.locator("img")).toHaveJSProperty("complete", true);
  expect(await item.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await expect(host.page.getByRole("group", { name: "Call-outs" }).getByText("Make the coin smaller")).toBeVisible();
  await list.screenshot({ path: `${OUT}/callout-board-desktop.png` });

  // The host (desktop) gets the sheet too; Cancel closes it without sending.
  await gameCallsOut(host.page);
  const hostSheet = host.page.getByRole("dialog", { name: "What's wrong with the coin?" });
  await expect(hostSheet).toBeVisible();
  await host.page.screenshot({ path: `${OUT}/callout-sheet-desktop.png` });
  await host.page.keyboard.press("Escape");
  await expect(hostSheet).toHaveCount(0);
  // A message from another origin never opens it.
  await host.page.evaluate((m) => window.dispatchEvent(new MessageEvent("message", { data: m, origin: "https://evil.example" })), CALLOUT);
  await expect(hostSheet).toHaveCount(0);
});
