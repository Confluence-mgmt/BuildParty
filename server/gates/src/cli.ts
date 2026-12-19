// gates run   --game <dir> --task "<text>" [options]   the harness, with the gates
// gates check --game <dir> --task "<text>" [options]   gate a game folder as it is
// Prints JSON on stdout. Exit 0 when passed or accepted, 1 when not, 2 on a usage error.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import { engineFor } from "../../engines/registry.ts";
import type { EngineChecks } from "../../engines/types.ts";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "../../harness/src/claude.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "../../harness/src/fake.ts";
import { runHarness, type HarnessDeps } from "../../harness/src/harness.ts";
import type { GateRunner } from "../../harness/src/types.ts";
import { createWorkerCopy } from "../../harness/src/workspace.ts";
import { codeFirstJudge } from "./evidence.ts";
import { FakePlaytester, FakeReviewer, PaletteReviewer } from "./fake.ts";
import { nonVisualGates } from "./nonvisual.ts";
import { GatePipeline } from "./pipeline.ts";
import { ClaudeReviewer } from "./reviewer.ts";

const USAGE = `usage: gates run   --game <dir> --task "<text>" [options]
       gates check --game <dir> --task "<text>" [options]

run: the studio harness (lead, workers) with the gate order build check,
playtest, reviewer, merge. check: run the gates once on the game as it is.

  --accept <text>     acceptance criterion (repeatable)
  --task-id <id>      plan task id: replay .buildparty/demos/<id>.json (T-08c); mechanic tasks need one
  --attempts <n>      worker rounds, at most 5 (3 from the base, the rest repairs) (run)
  --task-usd <n>      spend cap for the whole task (run, default 5)
  --worker-usd <n>    spend cap per worker attempt (run, default 1.5)
  --seconds <n>       game seconds to playtest (default 10)
  --quick             build check is import + script load only (no GUT, no Web export)
  --out <dir>         artifacts folder
  --no-merge          do not merge a passing copy back (run)
  --record-fixes      append verified fixes to docs/debug-log.md (run; the default since T-54b)
  --no-record-fixes   do not (dry or throwaway runs)
  --fake              fake models (run: fake everything; check: rule-based palette reviewer,
                      or for Roblox the rule-based remote-trust reviewer)
  --allow-unisolated  run Godot even where Linux namespaces are unavailable

Environment: real runs use the code-first verdict (T-54c) by default;
BP_REVIEWER=classic brings back the classic reviewer.
`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd !== "run" && cmd !== "check") {
    process.stderr.write(USAGE);
    return 2;
  }
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        game: { type: "string" },
        task: { type: "string" },
        "task-id": { type: "string" },
        accept: { type: "string", multiple: true },
        attempts: { type: "string" },
        "task-usd": { type: "string" },
        "worker-usd": { type: "string" },
        seconds: { type: "string" },
        quick: { type: "boolean" },
        out: { type: "string" },
        "no-merge": { type: "boolean" },
        "record-fixes": { type: "boolean" },
        "no-record-fixes": { type: "boolean" },
        fake: { type: "boolean" },
        "allow-unisolated": { type: "boolean" },
      },
    }));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!values.game || !values.task) {
    process.stderr.write(USAGE);
    return 2;
  }
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
  const game = resolve(values.game);
  const fakeAll = values.fake && cmd === "run";
  if (!values.fake && !process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("ANTHROPIC_API_KEY is not set. Use --fake for a dry run.\n");
    return 2;
  }

  let gates: GateRunner;
  let checks: EngineChecks | undefined;
  if (fakeAll) {
    const fc = new FakeChecks();
    gates = new GatePipeline({
      build: fc,
      playtest: new FakePlaytester((_c, out) => ({
        ok: true, reason: "fake playtest", checks: [], seconds: 10, frames: 300, errors: [], screenshots: [], probes: [],
        logPath: join(out, "playtest.log"), logTail: "",
      })),
      reviewer: new FakeReviewer(),
    });
  } else {
    // T-34: the game's engine adapter supplies the build check and the playtester.
    const engine = engineFor(game);
    checks = engine.checks({ allowUnisolated: values["allow-unisolated"], quick: values.quick });
    checks.prepare?.(game, { templates: !values.quick });
    // T-37: no headless playtest (Roblox): build, playtest skipped, reviewer on code evidence.
    if (!engine.playtester) gates = nonVisualGates(checks, { fake: values.fake, engineLabel: engine.label });
    else gates = new GatePipeline(
      {
        build: checks,
        playtest: engine.playtester(checks, { seconds: num(values.seconds) }),
        reviewer: values.fake ? new PaletteReviewer() : new ClaudeReviewer(),
        // T-54c: the code-first verdict by default (real runs only); BP_REVIEWER=classic opts out.
        ...(values.fake ? {} : { judge: codeFirstJudge() }),
      },
      // T-54b: every real run records verified fixes (the living debug log); --no-record-fixes turns it off.
      { recordFixes: !values["no-record-fixes"] },
    );
  }

  if (cmd === "check") {
    const out = resolve(values.out ?? join(REPO_ROOT, "build/gates", `${basename(game)}-${Date.now()}`));
    const copy = createWorkerCopy(game, join(mkdtempSync(join(tmpdir(), "bp-gates-")), basename(game)));
    const report = await gates.run({ task: values.task, taskId: values["task-id"], acceptance: values.accept ?? [values.task], gameDir: game, copyDir: copy, outDir: out });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return report.accepted ? 0 : 1;
  }

  const deps: HarnessDeps = fakeAll
    ? {
        lead: new FakeLead(),
        worker: new FakeWorker([(t) => t.write("HARNESS_FAKE.txt", `fake worker: ${values.task}\n`)]),
        judge: new FakeJudge(),
        checks: new FakeChecks(),
        gates,
      }
    : { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks: checks!, gates };
  const caps = Object.fromEntries(
    Object.entries({ taskUsd: num(values["task-usd"]), workerUsd: num(values["worker-usd"]) }).filter(([, v]) => v !== undefined),
  );
  const result = await runHarness(
    {
      gameDir: game,
      task: values.task,
      taskId: values["task-id"],
      acceptance: values.accept,
      maxAttempts: num(values.attempts),
      caps,
      artifactsDir: values.out,
      merge: !(values["no-merge"] || values.fake),
    },
    deps,
  );
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return result.status === "passed" ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("bin/gates.mjs")) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
