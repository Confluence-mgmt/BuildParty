import { mkdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { hostStarts, noHorizontalScroll, PHONE } from "./helpers";

// T-24 "Continue a world" in the built client. The mock party server has no
// worlds routes, so this test answers them in the browser with the shapes
// server/worlds returns (its own route tests cover the server side).
const OUT = process.env.BP_SCREENSHOT_DIR ?? "screenshots";
// A real mp-smoke client screenshot (scripts/ci/mp_check.py), as a client would upload it.
const THUMB = readFileSync(new URL("./fixtures/world-thumb.png", import.meta.url));

test("continue a world: list, continue, host backups and restore", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const host = await hostStarts(browser);
  const page = host.page;
  const now = Date.now();
  const restored: string[] = [];
  await page.route(/\/parties\/[^/]+\/worlds(\/.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const auth = route.request().headers()["authorization"] ?? "";
    if (!auth.startsWith("Bearer ")) return route.fulfill({ status: 401, json: { error: "token required" } });
    const p = url.pathname.replace(/^\/parties\/[^/]+\/worlds/, "");
    if (p === "") {
      return route.fulfill({
        json: {
          worlds: [
            { worldId: "w_1", gameSlug: "crate-doors", lastPlayedAt: now - 26 * 3600_000, saves: 3, latest: { saveId: "s_3", savedAt: now - 26 * 3600_000, gameVersion: "b7f2c1", reason: "last-leave" }, notice: "", hasThumbnail: true },
            { worldId: "w_2", gameSlug: "robot-swarm", lastPlayedAt: now - 3 * 86400_000, saves: 1, latest: { saveId: "s_9", savedAt: now - 3 * 86400_000, gameVersion: "a1d004", reason: "stop" }, notice: "The save was upgraded from world state 1.", hasThumbnail: false },
          ],
        },
      });
    }
    if (p === "/w_1/thumbnail.png") return route.fulfill({ contentType: "image/png", body: THUMB });
    if (p === "/w_1/continue") return route.fulfill({ json: { worldId: "w_1", gameSlug: "crate-doors", status: "starting", url: "/play/x" } });
    if (p === "/w_1/saves") {
      return route.fulfill({
        json: {
          canRestore: true,
          saves: [
            { saveId: "s_3", savedAt: now - 26 * 3600_000, gameVersion: "b7f2c1", stateVersion: 2, reason: "last-leave", restoredFrom: null },
            { saveId: "s_2", savedAt: now - 27 * 3600_000, gameVersion: "b7f2c1", stateVersion: 2, reason: "autosave", restoredFrom: null },
            { saveId: "s_1", savedAt: now - 50 * 3600_000, gameVersion: "9e01aa", stateVersion: 1, reason: "stop", restoredFrom: null },
          ],
        },
      });
    }
    if (p === "/w_1/restore") {
      restored.push((route.request().postDataJSON() as { saveId: string }).saveId);
      return route.fulfill({ json: { save: {}, restarted: true } });
    }
    return route.fulfill({ status: 404, json: { error: "no such world" } });
  });
  await page.reload();

  const section = page.getByRole("region", { name: "Continue a world" });
  await expect(section).toBeVisible();
  const crate = section.getByRole("listitem", { name: "crate-doors" });
  await expect(crate.getByText(/Last played yesterday · version b7f2c1/)).toBeVisible();
  await expect(section.getByText("The save was upgraded from world state 1.")).toBeVisible();
  await crate.getByRole("button", { name: "Continue" }).click();
  await expect(crate.getByRole("status")).toHaveText("World starting");
  await crate.getByRole("button", { name: "Backups" }).click();
  const backups = crate.getByRole("list", { name: "Backups of crate-doors" });
  await expect(backups.getByRole("listitem")).toHaveCount(3);
  await backups.getByRole("listitem").nth(2).getByRole("button", { name: "Restore" }).click();
  await expect(crate.getByRole("status")).toHaveText("Restored. The world restarts on that save.");
  expect(restored).toEqual(["s_1"]);
  await section.screenshot({ path: `${OUT}/worlds-desktop.png` });

  await page.setViewportSize(PHONE);
  await page.getByRole("tab", { name: "Party" }).click();
  await expect(section).toBeVisible();
  await noHorizontalScroll(page);
  await page.screenshot({ path: `${OUT}/worlds-phone.png`, fullPage: true });
});
