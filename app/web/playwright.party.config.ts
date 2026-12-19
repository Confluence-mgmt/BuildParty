import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig } from "@playwright/test";

// T-15: the whole group flow in three browsers against the REAL party server
// (server/app with the real agents and scripted fake models, $0), serving the
// built client from the same origin, as the Docker image does.
const PORT = Number(process.env.BP_PARTY_PORT ?? 2577);
// T-44: BP_E2E_BASE_URL runs the specs against a deployed server (staging,
// .github/workflows/staging-smoke.yml) instead of starting one here.
const REMOTE = process.env.BP_E2E_BASE_URL?.replace(/\/+$/, "");
const BASE = REMOTE || `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "bp-party-e2e-"));
// T-29: the gallery test's seed (a hosted game with a playtest version) lands here.
export const GALLERY_SEED = resolve("test-results/party-e2e/gallery-seed.json");

export default defineConfig({
  testDir: "tests/party-e2e",
  timeout: 480_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/party-e2e",
  use: { baseURL: BASE, trace: "off" },
  webServer: REMOTE ? undefined : {
    command: `npx vite build && cd ../../server/app && npx tsx tests/gallery-e2e-seed.ts && npx tsx tests/remix-e2e-seed.ts && npx tsx src/main.ts`,
    env: {
      VITE_PARTY_SERVER: "",
      PORT: String(PORT),
      HOST: "127.0.0.1",
      PUBLIC_URL: BASE,
      DATABASE_PATH: join(data, "party.sqlite"),
      GAMES_DIR: join(data, "games"),
      PLAY_DIR: join(data, "play"),
      WEB_DIR: resolve("dist"),
      GALLERY_SEED,
      BUILDPARTY_MODELS: "fake",
      ANTHROPIC_API_KEY: "",
      // Waits long enough for people in a browser, short enough that a stuck step fails fast.
      PITCH_WAIT_MS: "120000",
      VOTE_WAIT_MS: "120000",
      REVIEW_WAIT_MS: "120000",
      QUESTION_WAIT_MS: "90000",
    },
    url: `${BASE}/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
