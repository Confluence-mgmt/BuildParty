// studio new "<idea>" [options]: one sentence to a playable web build.
// Prints the summary (markdown) on stdout; exit 0 when playable (passed or
// partial), 1 when there is no playable build, 2 on a usage error.
import { parseArgs } from "node:util";
import { fakeDeps, liveBaseline, liveDeps } from "./deps.ts";
import { DEFAULTS, renderSummary, studioNew } from "./studio.ts";

const USAGE = `usage: studio new "<one sentence>" [options]

Runs the question flow on recommended defaults (--auto is the only mode for
now), copies the genre kit into games/<slug>/, builds each plan task with the
harness and the gates, then exports for the web. Outputs in build/studio/<slug>/.

  --slug <name>          game folder name (default: from the idea)
  --budget-usd <n>       whole game, every task (default ${DEFAULTS.budgetUsd})
  --task-usd <n>         one plan task (default ${DEFAULTS.taskUsd})
  --worker-usd <n>       one worker attempt (default ${DEFAULTS.workerUsd})
  --attempts <n>         worker attempts per task, at most 3 (default ${DEFAULTS.attempts})
  --deadline-minutes <n> no new task starts after this (default ${DEFAULTS.deadlineMinutes})
  --max-tasks <n>        run only the first n plan tasks
  --out <dir>            artifacts folder
  --full-build           full build gate (GUT and Web export) on every task; default is import + load
  --fake                 no models, no Godot in the tasks ($0; kit copy, baseline gates and export are real)
  --allow-unisolated     run Godot where Linux namespaces are unavailable
`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        auto: { type: "boolean" },
        slug: { type: "string" },
        "budget-usd": { type: "string" },
        "task-usd": { type: "string" },
        "worker-usd": { type: "string" },
        attempts: { type: "string" },
        "deadline-minutes": { type: "string" },
        "max-tasks": { type: "string" },
        out: { type: "string" },
        "full-build": { type: "boolean" },
        fake: { type: "boolean" },
        "allow-unisolated": { type: "boolean" },
      },
    });
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  const { values: v, positionals } = parsed;
  const idea = positionals.join(" ").trim();
  if (cmd !== "new" || !idea) {
    process.stderr.write(USAGE);
    return 2;
  }
  const num = (s: string | undefined, name: string): number | undefined => {
    if (s === undefined) return undefined;
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`--${name} must be a positive number, got ${s}`);
    return n;
  };
  let opts;
  try {
    opts = {
      idea,
      slug: v.slug || undefined,
      outDir: v.out,
      budgetUsd: num(v["budget-usd"], "budget-usd"),
      taskUsd: num(v["task-usd"], "task-usd"),
      workerUsd: num(v["worker-usd"], "worker-usd"),
      attempts: num(v.attempts, "attempts"),
      deadlineMinutes: num(v["deadline-minutes"], "deadline-minutes"),
      maxTasks: num(v["max-tasks"], "max-tasks"),
    };
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 2;
  }
  if (!v.fake && !process.env.ANTHROPIC_API_KEY) {
    process.stderr.write("ANTHROPIC_API_KEY is not set. Use --fake for a $0 dry run.\n");
    return 2;
  }
  // --fake keeps the real $0 baseline (Godot on the untouched kit), so a dry run proves the kit passes the gates.
  const deps = v.fake
    ? { ...fakeDeps(), baseline: liveBaseline({ allowUnisolated: v["allow-unisolated"] }) }
    : liveDeps({ quick: !v["full-build"], allowUnisolated: v["allow-unisolated"] });
  const s = await studioNew(opts, deps);
  process.stdout.write(renderSummary(s));
  return s.status === "failed" ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("bin/studio.mjs")) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
