import { defineConfig, devices } from "@playwright/test";

// Runs the built client (vite preview, what ships) against the mock party
// server. The one config value that points the client at a server is
// VITE_PARTY_SERVER; T-15 points it at the real one (or leaves it empty for
// same origin).
const MOCK_PORT = Number(process.env.BP_MOCK_PORT ?? 2567);
const WEB_PORT = 4173;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"]] : [["list"]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: `npx tsx mock/bin.ts`,
      env: { PORT: String(MOCK_PORT) },
      url: `http://localhost:${MOCK_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npx vite build && npx vite preview --port ${WEB_PORT} --strictPort`,
      env: { BP_NOMINIFY: process.env.BP_NOMINIFY ?? "", VITE_PARTY_SERVER: `http://localhost:${MOCK_PORT}` },
      url: `http://localhost:${WEB_PORT}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
    },
  ],
});
