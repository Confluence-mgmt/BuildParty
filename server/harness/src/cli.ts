// harness run --game games/smoke --task "<text>" [options]
// Prints the JSON result on stdout. Exit 0 when the task passed, 1 otherwise,
// 2 on a usage error.
import { parseArgs } from "node:util";
import { ClaudeJudge, ClaudeLead, ClaudeWorker } from "./claude.ts";
import { engineFor } from "../../engines/registry.ts";
import { FakeChecks, FakeJudge, FakeLead, FakeWorker } from "./fake.ts";
import { runHarness, type HarnessDeps } from "./harness.ts";
import { realWorkers, workerIsolation } from "./sandbox.ts";

const USAGE = `usage: harness run --game <dir> --task "<text>" [options]

  --accept <text>     acceptance criterion (repeatable; the lead adds more)
  --attempts <n>      worker rounds, at most 5: 3 from the base, the rest repairs (default 5)
  --task-usd <n>      spend cap for the whole task (default 5)
  --task-turns <n>    turn cap for the whole task (default 300)
  --worker-usd <n>    spend cap per worker attempt (default 1.5)
  --worker-turns <n>  turn cap per worker attempt (default 60)
  --out <dir>         artifacts folder (default build/harness/<run id>)
  --no-merge          do not merge a passing copy back into the game
  --keep              keep worker copies
  --fake              fake models and checks (no API key, no Godot)
  --allow-unisolated  run checks even where worker tool processes cannot be
                      isolated (dev laptops only: refused with BP_WORKERS=real
                      and in production)

Exit codes: 0 passed, 1 failed, 2 usage error, 3 real workers refused because
worker tool processes cannot be isolated here (T-26e).
`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd !== "run") {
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
        accept: { type: "string", multiple: true },
        attempts: { type: "string" },
        "task-usd": { type: "string" },
        "task-turns": { type: "string" },
        "worker-usd": { type: "string" },
        "worker-turns": { type: "string" },
        out: { type: "string" },
        "no-merge": { type: "boolean" },
        keep: { type: "boolean" },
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
  let deps: HarnessDeps;
  if (values.fake) {
    deps = {
      lead: new FakeLead(),
      worker: new FakeWorker([(t) => t.write("HARNESS_FAKE.txt", `fake worker: ${values.task}\n`)]),
      judge: new FakeJudge(),
      checks: new FakeChecks(),
    };
  } else {
    if (!process.env.ANTHROPIC_API_KEY) {
      process.stderr.write("ANTHROPIC_API_KEY is not set. Use --fake for a dry run.\n");
      return 2;
    }
    // T-26e: real workers' tool processes run only in the workspace jail. Never silently without it.
    const iso = workerIsolation();
    if (!iso.ok && (realWorkers() || !values["allow-unisolated"])) {
      process.stderr.write(
        `harness: refusing to run real workers: worker tool processes cannot be isolated here (${iso.why}). ` +
          `Use --fake for a dry run${realWorkers() ? "" : ", or --allow-unisolated on a dev machine"}.\n`,
      );
      return 3;
    }
    // T-34: the game's engine adapter runs its checks (Godot: the CI checks in the sandbox).
    const engine = engineFor(values.game);
    const checks = engine.checks({ allowUnisolated: values["allow-unisolated"] });
    checks.prepare?.(values.game);
    deps = { lead: new ClaudeLead(), worker: new ClaudeWorker(), judge: new ClaudeJudge(), checks, engine };
  }
  const caps = Object.fromEntries(
    Object.entries({
      taskUsd: num(values["task-usd"]),
      taskTurns: num(values["task-turns"]),
      workerUsd: num(values["worker-usd"]),
      workerTurns: num(values["worker-turns"]),
    }).filter(([, v]) => v !== undefined),
  );
  const result = await runHarness(
    {
      gameDir: values.game,
      task: values.task,
      acceptance: values.accept,
      maxAttempts: num(values.attempts),
      caps,
      artifactsDir: values.out,
      merge: !(values["no-merge"] || values.fake),
      keepCopies: values.keep,
    },
    deps,
  );
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return result.status === "passed" ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("bin/harness.mjs")) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
