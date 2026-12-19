// Acceptance 5 and 7: configs are validated; the live runner is gated.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.ts";
import { ConfigError, listScenarios, loadScenario, parsePersona, parseScenario, PERSONA_DIR } from "../src/config.ts";
import { loggedSpend, logSpend, spendGuard } from "../src/spend.ts";
import { personas, tmp } from "./helpers.ts";

test("every persona and scenario in the repo is valid, and the brief's three are there", () => {
  assert.ok(personas.has("first-time-phone") && personas.has("party-host") && personas.has("kid-everyone"));
  for (const p of personas.values()) {
    for (const field of ["goal", "patience", "tech_comfort", "device", "talks_like", "success"] as const) assert.ok(p[field], `${p.id}.${field}`);
  }
  assert.deepEqual(listScenarios(), ["first-time-phone", "host-and-friends", "kid-everyone"]);
  const party = loadScenario("host-and-friends", personas);
  assert.equal(party.actors.length, 4, "a host and 3 friends");
  assert.deepEqual(new Set(party.actors.map((a) => a.device ?? personas.get(a.persona)!.device)).size > 1, true, "mixed devices");
  assert.ok(party.actors.some((a) => a.join_delay_s > 0), "one friend joins late");
  assert.ok(party.actors.some((a) => /disagree/i.test(a.brief ?? "")), "one friend disagrees");
  assert.equal(loadScenario("kid-everyone", personas).content_level, "everyone");
  assert.equal(personas.get("first-time-phone")!.device, "phone");
});

test("a bad persona fails with the file and the field", () => {
  const good = readFileSync(join(PERSONA_DIR, "first-time-phone.md"), "utf8");
  assert.throws(() => parsePersona(good.replace(/^goal:.*$/m, ""), "x.md"), (e: Error) => e instanceof ConfigError && /x\.md: invalid persona/.test(e.message) && /goal/.test(e.message));
  assert.throws(() => parsePersona(good.replace(/^patience:.*$/m, "patience: endless"), "x.md"), /patience/);
  assert.throws(() => parsePersona(good.replace(/^dry_success:.*$/m, "dry_success: ([unclosed"), "x.md"), /dry_success must be a valid regex/);
  assert.throws(() => parsePersona("no front matter", "x.md"), /front matter/);
  assert.throws(() => parsePersona(good.replace(/---\n\n[\s\S]*$/, "---\nshort"), "x.md"), /too short/);
});

test("a bad scenario fails with every problem", () => {
  const ok = { id: "s", title: "Scenario", actors: [{ as: "a", persona: "party-host", name: "A" }] };
  assert.equal(parseScenario(ok, personas).wait_threshold_s, 30, "the brief's 30 s by default");
  assert.equal(parseScenario(ok, personas).seed_targets.slow_ms, 60_000, "the 60 s silent wait seed by default");
  assert.throws(() => parseScenario({ ...ok, actors: [{ as: "a", persona: "nobody", name: "A" }] }, personas), /unknown persona\(s\): nobody/);
  assert.throws(() => parseScenario({ ...ok, actors: [ok.actors[0], ok.actors[0]] }, personas), /appears twice/);
  assert.throws(() => parseScenario({ ...ok, actors: [{ ...ok.actors[0], start: "invite" }] }, personas), /at least one actor must have start: start/);
  assert.throws(() => parseScenario({ ...ok, actors: Array.from({ length: 7 }, (_, i) => ({ as: `a${i}`, persona: "party-host", name: "A" })) }, personas), /actors/);
  assert.throws(() => parseScenario({ ...ok, cost_cap_usd: 50 }, personas), /cost_cap_usd/);
  assert.throws(() => parseScenario({ ...ok, start_path: "party" }, personas), /start_path/);
});

const LOG = `| Date | Suite | Task | Cost (USD) | Result |
|---|---|---|---|---|
| 2026-12-17 | studio (batch 1) | T-08b | 13.78 | no task accepted |
| 2026-12-17 | question flow | T-08b | about 11 (estimate) | not metered |
| 2026-12-17 | studio (batch 7) | T-08b | pending | later |

**Total metered: $13.78** over 1 paid run. Treat cumulative spend as about **$63** until batch 7 reports.
`;

test("spend: the log is read, the $180 stop holds, and runs are appended", () => {
  assert.equal(loggedSpend(LOG), 63);
  // 13.78 + 11 + a pending row with no cap counted at $15.
  assert.equal(loggedSpend(LOG.replace("about **$63**", "about **$10**")), 39.78, "the summed cells win when larger");
  assert.equal(
    loggedSpend(LOG.replace("about **$63**", "about **$10**").replace("| pending | later |", "| pending | later, cap about $40 |")),
    64.78,
    "a pending row counts at its stated cap",
  );
  const f = join(tmp(), "spend-log.md");
  writeFileSync(f, LOG);
  assert.equal(spendGuard(10, f).ok, true);
  writeFileSync(f, LOG.replace("$63", "$175"));
  const g = spendGuard(10, f);
  assert.equal(g.ok, false);
  assert.match(g.why ?? "", /\$175\.00.*\$180 stop/);
  assert.equal(spendGuard(10, join(tmp(), "missing.md")).ok, false);
  writeFileSync(f, LOG);
  logSpend({ date: "2026-12-18", suite: "persona-playtest first-time-phone", task: "T-55", cost: 4.256, result: "3 findings | 1 high" }, f);
  const rows = readFileSync(f, "utf8").split("\n").filter((l) => l.startsWith("| 2026"));
  assert.equal(rows.at(-1), "| 2026-12-18 | persona-playtest first-time-phone | T-55 | 4.26 | 3 findings / 1 high |");
  const after = readFileSync(f, "utf8");
  assert.match(after, /Total metered: \$18\.04\*\*/, "the metered total moves with the new row");
  assert.match(after, /about \*\*\$67\.26\*\*/, "the stated cumulative total moves with the new row");
  assert.equal(loggedSpend(after), 67.26);
});

test("the live runner and calibration stop at the $180 line before any browser starts", async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, live: process.env.PERSONA_LIVE, log: process.env.PERSONA_SPEND_LOG };
  const f = join(tmp(), "spend-log.md");
  writeFileSync(f, LOG.replace("$63", "$175"));
  try {
    process.env.ANTHROPIC_API_KEY = "test-not-a-key";
    process.env.PERSONA_LIVE = "1";
    process.env.PERSONA_SPEND_LOG = f;
    await assert.rejects(main(["run", "--scenario", "first-time-phone", "--live"]), /spend stop: .*\$175\.00/);
    await assert.rejects(main(["calibrate", "--live"]), /spend stop/);
    // Calibration checks its three runs at once: $160 + $6 fits one run, but $160 + $22 passes $180.
    writeFileSync(f, LOG.replace("$63", "$160"));
    await assert.rejects(main(["calibrate", "--live"]), /spend stop: .*\$160\.00.*\$22/);
  } finally {
    for (const [k, v] of [["ANTHROPIC_API_KEY", saved.key], ["PERSONA_LIVE", saved.live], ["PERSONA_SPEND_LOG", saved.log]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("the live runner refuses without the key or the opt-in", async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, live: process.env.PERSONA_LIVE };
  try {
    delete process.env.ANTHROPIC_API_KEY;
    await assert.rejects(main(["run", "--scenario", "first-time-phone", "--live"]), /needs ANTHROPIC_API_KEY/);
    process.env.ANTHROPIC_API_KEY = "test-not-a-key";
    delete process.env.PERSONA_LIVE;
    await assert.rejects(main(["run", "--scenario", "first-time-phone", "--live"]), /needs PERSONA_LIVE=1/);
    await assert.rejects(main(["run", "--scenario", "nope"]), /no scenario "nope"/);
    assert.equal(await main(["validate"]), 0);
  } finally {
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.live === undefined) delete process.env.PERSONA_LIVE;
    else process.env.PERSONA_LIVE = saved.live;
  }
});
