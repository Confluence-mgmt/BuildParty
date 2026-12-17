// Acceptance 6 (dry): the three seeded UX bugs are injected without touching
// the page's code, and the calibration scorer matches findings to seeds. The
// free heuristic persona stands in for Claude; the live calibration (Claude
// personas on the real stack) uses the same code with --live.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CALIBRATION, runCalibration, heuristicFor } from "../src/cli.ts";
import { runScenario } from "../src/driver.ts";
import { consolidate } from "../src/judge.ts";
import { FindingsFile, type Finding, type SeedId } from "../src/schema.ts";
import { SEEDS, seedFound } from "../src/seeds.ts";
import { startFixture, type Fixture } from "./fixtures/server.ts";
import { personas, scenario, tmp } from "./helpers.ts";

let fx: Fixture;
before(async () => {
  fx = await startFixture();
});
after(async () => {
  await fx.close();
});

const fixtureScenario = (id: string) =>
  id === "host-and-friends"
    ? scenario({
        id,
        actors: [
          { as: "host", persona: "party-host", name: "Priya" },
          { as: "ben", persona: "party-friend", name: "Ben", start: "invite" },
        ],
      })
    : scenario({ id, seed_targets: { slow_ms: 5000 } });

test("each seed is calibrated on a scenario whose path it sits on", () => {
  assert.deepEqual(CALIBRATION.map((c) => c.seed).sort(), Object.keys(SEEDS).sort());
});

const finding = (o: Partial<Finding>): Finding => ({
  id: "F-01",
  severity: "medium",
  kind: "confusion",
  title: "",
  actor: "a",
  persona: "first-time-phone",
  step: 1,
  url: "http://localhost:2567/",
  screen: "/",
  quote: "",
  repro: ["Open the start page", "Wait for a friend's invite link in the group chat"],
  fix: "",
  count: 1,
  auto: false,
  ...o,
});
const matched = (f: Finding) => (Object.keys(SEEDS) as SeedId[]).filter((id) => seedFound(SEEDS[id], [f]));

test("the scorer matches each seed on its own screen and words only, never on repro text", () => {
  assert.deepEqual(matched(finding({ title: "I can't find a start button", kind: "missing" })), ["hidden-primary-button"]);
  assert.deepEqual(matched(finding({ kind: "slow_wait", title: "It took 61 s to respond", url: "http://localhost:2567/" })), ["silent-wait"]);
  assert.deepEqual(matched(finding({ kind: "dead_end", title: "The invite link doesn't work", url: "http://localhost:2567/join/tok1" })), ["broken-invite"]);
  assert.deepEqual(matched(finding({ title: "Not sure what the buddy wants", url: "http://localhost:2567/party/p1" })), [], "a lobby confusion matches nothing");
  // Words like "invite" and "wait" only in the repro steps must not count.
  assert.deepEqual(matched(finding({ title: "Colours are hard to read", url: "http://localhost:2567/party/p1" })), []);
  // A wait on the join screen is the broken invite's, not the silent wait's.
  assert.deepEqual(matched(finding({ kind: "slow_wait", title: "Waited 40 s", url: "http://localhost:2567/join/tok1" })), []);
});

test("the control run (no seeds) finds nothing a seed would match", async () => {
  const t = await runScenario(fixtureScenario("first-time-phone"), { target: fx.url, outDir: tmp(), personas, mode: "dry", model: (_a, p) => heuristicFor(p), settleMs: 600 });
  assert.equal(t.actors[0].outcome, "success", JSON.stringify(t.steps.map((s) => s.did)));
  const { findings } = consolidate(t);
  for (const seed of Object.values(SEEDS)) assert.equal(seedFound(seed, findings), false, `${seed.id} matched on a clean run: ${JSON.stringify(findings)}`);
});

test("dry calibration finds at least 2 of the 3 seeded bugs on the fixture", async () => {
  const out = tmp();
  const res = await runCalibration(personas, { target: fx.url, live: false, out, scenarioFor: fixtureScenario });
  assert.ok(res.passed, res.markdown);
  assert.ok(res.found.length >= 2, res.markdown);
  assert.deepEqual(res.crossHits, [], "a run seeded with one bug must not count as finding another");
  // Today the stand-in finds all three; keep this honest if a seed gets harder.
  assert.deepEqual(res.found.sort(), ["broken-invite", "hidden-primary-button", "silent-wait"], res.markdown);
  const md = readFileSync(res.path, "utf8");
  assert.match(md, /Found 3 of 3: pass/);
  for (const m of md.matchAll(/\[report\]\(([^)]+)\)/g)) {
    const name = m[1].replace(/\.md$/, "");
    const ff = FindingsFile.parse(JSON.parse(readFileSync(join(out, name, "findings.json"), "utf8")));
    assert.equal(ff.calibration?.passed, true, name);
  }
});
