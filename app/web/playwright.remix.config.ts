import { defineConfig } from "@playwright/test";

// T-33: two friend groups publish, remix and republish, on the real party server with
// real Godot (web builds, the remix's world, a live patch) and mocked models ($0).
// The spec starts and restarts the server itself (tests/remix-e2e/server.ts
// under server/app), so there is no webServer here. Needs GODOT with the Web
// export templates (scripts/ci/install-godot.sh --templates) and a built web
// client (vite build). `make remix-e2e` does all of it.
export default defineConfig({
  testDir: "tests/remix-e2e",
  // Under the CI job limit (40 min), so a stuck run still reports what it waited for.
  timeout: (process.env.BP_REMIX_LIVE === "1" ? 75 : 26) * 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/remix-e2e/output",
  use: {
    trace: "off",
    // No click or fill waits forever: a missing control fails with its name.
    actionTimeout: 60_000,
    // Godot's web build draws with WebGL: software GL in headless Chromium.
    launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
  },
});
