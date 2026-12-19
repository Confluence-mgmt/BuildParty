// The dry calibration against the fixture start flow (no model, $0), written
// where you point it: `npx tsx scripts/dry-calibration.ts [outDir]`. Used to
// make the sample reports in docs/ux-findings and the PR's screenshots.
import { runCalibration } from "../src/cli.ts";
import { startFixture } from "../tests/fixtures/server.ts";
import { personas, scenario } from "../tests/helpers.ts";

const out = process.argv[2] ?? "/tmp/persona-dry-calibration";
const fx = await startFixture();
const pick = (id: string) =>
  id === "host-and-friends"
    ? scenario({ id, title: "Fixture: a host and a friend", actors: [{ as: "host", persona: "party-host", name: "Priya" }, { as: "ben", persona: "party-friend", name: "Ben", start: "invite" }] })
    : scenario({ id, title: "Fixture: first-time phone user", seed_targets: { slow_ms: 5000 } });
try {
  const r = await runCalibration(personas, { target: fx.url, live: false, out, scenarioFor: pick });
  console.log(r.markdown);
} finally {
  await fx.close();
}
