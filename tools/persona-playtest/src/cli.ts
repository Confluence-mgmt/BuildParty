// persona-playtest CLI (T-55).
//
//   validate                         check every persona and scenario file
//   run --scenario <id> [--live]     run one scenario against --target
//   calibrate [--live]               the 3 seeded bugs, one run each; pass = 2 of 3 found
//   rejudge --run <dir> [--live]     re-make findings and the report from a stored transcript
//
// Dry (default): the heuristic stand-in persona, $0. Live: Claude Sonnet 5.5
// personas and a Haiku 5.5 judge; needs ANTHROPIC_API_KEY and PERSONA_LIVE=1,
// and refuses if docs/spend-log.md is within one run's cap of the $180 stop.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ClaudeJudge, ClaudePersona } from "./claude.ts";
import { ConfigError, listScenarios, loadPersonas, loadScenario, REPO_ROOT } from "./config.ts";
import { runScenario } from "./driver.ts";
import { finish, indexReport } from "./finish.ts";
import { HeuristicModel, type PersonaModel } from "./model.ts";
import { Transcript, type Persona, type Scenario, type SeedId, type Usage } from "./schema.ts";
import { SEEDS, seedEvidence, seedFound } from "./seeds.ts";
import { logSpend, spendGuard } from "./spend.ts";

export const OUT_ROOT = join(REPO_ROOT, "docs/ux-findings");

/** Which scenario each seed is calibrated on: the bug must sit on that scenario's path. */
export const CALIBRATION: Array<{ seed: SeedId; scenario: string }> = [
  { seed: "hidden-primary-button", scenario: "first-time-phone" },
  { seed: "silent-wait", scenario: "first-time-phone" },
  { seed: "broken-invite", scenario: "host-and-friends" },
];

export function heuristicFor(p: Persona): PersonaModel {
  return new HeuristicModel({
    click: p.dry_click.split("|").map((s) => s.trim()).filter(Boolean),
    typeText: p.dry_type,
    successText: new RegExp(p.dry_success, "i"),
    shareInvite: true,
  });
}

/** In a finally: a broken spend log must not hide the run's own error, but it must be loud. */
function safeLogSpend(row: Parameters<typeof logSpend>[0]): void {
  try {
    logSpend(row);
  } catch (e) {
    console.error(`[persona] COULD NOT LOG SPEND ($${row.cost.toFixed(2)}, ${row.suite}): ${(e as Error).message}. Add the row to docs/spend-log.md by hand.`);
  }
}

function liveGate(cap: number): void {
  if (!process.env.ANTHROPIC_API_KEY) throw new ConfigError("live run needs ANTHROPIC_API_KEY");
  if (process.env.PERSONA_LIVE !== "1") throw new ConfigError("live run needs PERSONA_LIVE=1 (it costs about $5 to $10)");
  const g = spendGuard(cap);
  if (!g.ok) throw new ConfigError(`spend stop: ${g.why}`);
}

async function runOne(s: Scenario, personas: Map<string, Persona>, o: { target: string; live: boolean; seeds: SeedId[]; out: string; maxSteps?: number }) {
  if (o.maxSteps) s = { ...s, max_steps: o.maxSteps };
  const runDir = mkdtempSync(join(tmpdir(), `persona-${s.id}-`));
  const client = o.live ? new ClaudePersona() : undefined;
  // Paid tokens are counted here as they are spent, so a run that breaks
  // half-way still logs what it cost.
  const meter: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cost_usd: 0 };
  const suite = `persona-playtest ${s.id}${o.seeds.length ? ` (seeded ${o.seeds.join(", ")})` : ""}`;
  let result = "aborted: the run broke before its report";
  try {
    const t = await runScenario(s, {
      target: o.target,
      outDir: runDir,
      personas,
      mode: o.live ? "live" : "dry",
      seeds: o.seeds,
      meter,
      model: (_a, p) => client ?? heuristicFor(p),
      log: (l) => console.log(l),
    });
    const done = await finish(t, runDir, o.out, o.live ? new ClaudeJudge() : undefined);
    const high = done.findings.findings.filter((f) => f.severity === "high").length;
    result = `${done.findings.findings.length} findings (${high} high); report docs/ux-findings/${done.name}.md`;
    console.log(`[persona] report ${done.reportPath}`);
    console.log(`[persona] findings ${done.findingsPath} (${done.findings.findings.length} findings, $${t.usage.cost_usd.toFixed(2)})`);
    return done;
  } finally {
    if (o.live) safeLogSpend({ date: new Date().toISOString().slice(0, 10), suite, task: "T-55", cost: meter.cost_usd, result });
  }
}

/** Runs each seed on its scenario and scores the lot: pass = at least 2 of the 3 found. */
export async function runCalibration(
  personas: Map<string, Persona>,
  o: { target: string; live: boolean; out: string; maxSteps?: number; scenarioFor: (id: string) => Scenario },
): Promise<{ passed: boolean; found: SeedId[]; markdown: string; path: string; crossHits: string[] }> {
  const found: SeedId[] = [];
  const rows: string[] = [];
  const crossHits: string[] = [];
  for (const c of CALIBRATION) {
    const sc = o.scenarioFor(c.scenario);
    const done = await runOne(sc, personas, { target: o.target, live: o.live, seeds: [c.seed], out: o.out, maxSteps: o.maxSteps });
    const hit = done.findings.calibration?.found.includes(c.seed) ?? false;
    if (hit) found.push(c.seed);
    const by = seedEvidence(SEEDS[c.seed], done.findings.findings, sc.seed_targets).map((f) => f.id).join(", ");
    // Cross-check: a run seeded with one bug must not count as finding the others.
    const others = (Object.keys(SEEDS) as SeedId[]).filter((id) => id !== c.seed && seedFound(SEEDS[id], done.findings.findings, sc.seed_targets));
    if (others.length) crossHits.push(`${c.seed} run also matched ${others.join(", ")}`);
    rows.push(`| ${c.seed} | ${c.scenario} | ${hit ? `found (${by})` : "missed"} | [report](${done.name}.md) |`);
  }
  const passed = found.length >= 2;
  const date = new Date().toISOString().slice(0, 10);
  const markdown = [
    `# Persona calibration ${date}${o.live ? "" : " (dry)"}`,
    "",
    `${o.live ? "Live" : "Dry (heuristic stand-in, no model, $0)"} run against \`${o.target}\`. Each seeded bug runs alone on the scenario whose path it sits on. Found ${found.length} of ${CALIBRATION.length}: ${passed ? "pass" : "fail, tune the persona prompts"}.`,
    "",
    "| Seed | Scenario | Result | Report |",
    "|---|---|---|---|",
    ...rows,
    "",
    crossHits.length ? `Scorer warning (a seed matched in another seed's run, so the matchers are too loose): ${crossHits.join("; ")}.` : "No seed matched in another seed's run.",
    "",
  ].join("\n");
  const path = join(o.out, `${date}-calibration${o.live ? "" : "-dry"}.md`);
  writeFileSync(path, markdown);
  indexReport(o.out, `${date}-calibration${o.live ? "" : "-dry"}.md`, `${date} calibration${o.live ? "" : " (dry)"}: ${found.length} of ${CALIBRATION.length} seeded bugs found`);
  return { passed, found, markdown, path, crossHits };
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      scenario: { type: "string" },
      target: { type: "string", default: process.env.PERSONA_TARGET ?? "http://localhost:2567" },
      live: { type: "boolean", default: false },
      seeds: { type: "string" },
      out: { type: "string", default: OUT_ROOT },
      run: { type: "string" },
      "max-steps": { type: "string" },
    },
  });
  const cmd = positionals[0] ?? "validate";
  const personas = loadPersonas();
  const maxSteps = values["max-steps"] ? Number(values["max-steps"]) : undefined;

  if (cmd === "validate") {
    for (const id of listScenarios()) loadScenario(id, personas);
    console.log(`[persona] ok: ${personas.size} personas, ${listScenarios().length} scenarios`);
    return 0;
  }
  if (cmd === "run") {
    if (!values.scenario) throw new ConfigError(`--scenario is required (have: ${listScenarios().join(", ")})`);
    const s = loadScenario(values.scenario, personas);
    if (values.live) liveGate(s.cost_cap_usd);
    const seeds = (values.seeds ?? "").split(",").filter(Boolean) as SeedId[];
    await runOne(s, personas, { target: values.target!, live: values.live!, seeds, out: values.out!, maxSteps });
    return 0;
  }
  if (cmd === "calibrate") {
    // All three runs must fit under the stop before the first one starts.
    if (values.live) liveGate(CALIBRATION.reduce((n, c) => n + loadScenario(c.scenario, personas).cost_cap_usd, 0));
    const res = await runCalibration(personas, {
      target: values.target!,
      live: values.live!,
      out: values.out!,
      maxSteps,
      scenarioFor: (id) => {
        const sc = loadScenario(id, personas);
        if (values.live) liveGate(sc.cost_cap_usd);
        return sc;
      },
    });
    console.log(res.markdown);
    return res.passed ? 0 : 1;
  }
  if (cmd === "rejudge") {
    if (!values.run) throw new ConfigError("--run <docs/ux-findings/<name>> is required");
    if (values.live) liveGate(0.5);
    const t = Transcript.parse(JSON.parse(readFileSync(join(values.run, "transcript.json"), "utf8")));
    const meter: Usage = { ...t.usage };
    let result = "aborted";
    try {
      const done = await finish(t, values.run, join(values.run, ".."), values.live ? new ClaudeJudge() : undefined);
      result = `${done.findings.findings.length} findings`;
    } finally {
      if (values.live) safeLogSpend({ date: new Date().toISOString().slice(0, 10), suite: `persona-playtest rejudge ${t.scenario}`, task: "T-55", cost: t.usage.cost_usd - meter.cost_usd, result });
    }
    console.log(`[persona] re-judged ${values.run}`);
    return 0;
  }
  throw new ConfigError(`unknown command "${cmd}" (validate, run, calibrate, rejudge)`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e instanceof ConfigError ? `persona-playtest: ${e.message}` : e);
      process.exit(2);
    },
  );
}
