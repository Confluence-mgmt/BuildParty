import { defineConfig } from "@playwright/test";

// T-46 (M5 done): the Godot group's desktop and Steam path plus the pre-launch
// checks, on the real party server with fake models ($0) and real Godot for
// the desktop exports. The spec starts, stops and restores the server itself
// (tests/m5-e2e/server.ts under server/app), so there is no webServer here.
// Needs GODOT with the desktop export templates
// (scripts/ci/install-godot.sh --desktop-templates) and a built web client
// (vite build). `make m5-e2e` does all of it.
export default defineConfig({
  testDir: "tests/m5-e2e",
  // Under the CI job limit (40 min), so a stuck run still reports what it waited for.
  timeout: 30 * 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/m5-e2e/output",
  use: {
    trace: "off",
    // No click or fill waits forever: a missing control fails with its name.
    actionTimeout: 60_000,
  },
});
