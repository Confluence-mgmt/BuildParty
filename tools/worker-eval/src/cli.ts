// worker-eval <command>
//   list                                   the task set
//   prepare --task <id> --out <dir> [--reference]   a task's start game (or its reference)
//   make-diff --from <dir> --to <dir> [--write <file>]
//   verify --task <id> --game <dir> [--out <dir>]   run one hidden verifier
//   validate [--tasks a,b] [--jobs n]      every verifier: passes on reference, fails on base (dry)
//   run [--tasks a,b] [--model m] [--effort e] [--label l]   the sweep (real models, costs money)
//   rejudge --run <dir>                    re-judge stored evidence with the current reviewer prompt
//   replay --run <dir> [--repeat n] [--judge stored|pass|fail] [--reviewer code-first|classic] [--tasks a,b] [--jobs n] [--out dir]
//                                          T-93: re-run the current gates on a sweep's stored attempts, $0
//   wrong-set --out <dir> [--tasks a,b] [--jobs n]   T-92: the stored right and wrong attempts, labelled by
//                                          the verifiers, as a sweep folder `replay` can re-gate ($0)
//   wrong-set-score --run <set dir> --replay <replay dir> [--bar]   T-92: precision / recall and catches per flaw;
//                                          --bar (T-95) fails unless recall 100% and precision >= 95%
//   contract-check [--tasks a,b] [--jobs n]  T-95: each contract.json fails on the base game, passes on the reference
//   contract-write --out <dir> [--tasks a,b] [--max-usd 5]  T-95: the lead model writes blind contracts (paid)
//   wrong-set --contracts-dir <dir>         T-95: export the set with those contracts instead of the tasks' own
//   wrong-set --attempts reference,held-     T-95: only the attempts whose slug starts with one of these
//   set-judge --run <set dir> --replay <replay dir> [--max-usd 5]   T-95: the real reviewers on a
//                                          `replay --reviewer classic --record` of the set (paid)
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { prepareBase, prepareReference } from "./bases.ts";
import { makeDiff } from "./diff.ts";
import { BUILD_DIR } from "./paths.ts";
import { loadBases, loadTasks } from "./tasks.ts";
import { validateSuite } from "./validate.ts";
import { verify } from "./verify.ts";

const USAGE = `usage: worker-eval list | prepare | make-diff | verify | validate | run | rejudge | replay | wrong-set | wrong-set-score | set-judge | contract-check | contract-write  (see src/cli.ts)\n`;

const list = (v: string | undefined) => (v ? v.split(/[,\s]+/).filter(Boolean) : undefined);

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      task: { type: "string" }, tasks: { type: "string" }, out: { type: "string" }, game: { type: "string" },
      reference: { type: "boolean" }, from: { type: "string" }, to: { type: "string" }, write: { type: "string" },
      model: { type: "string" }, effort: { type: "string" }, label: { type: "string" }, run: { type: "string" },
      "max-usd": { type: "string" }, jobs: { type: "string" }, "contracts-dir": { type: "string" }, attempts: { type: "string" },
      repeat: { type: "string" }, judge: { type: "string" }, reviewer: { type: "string" }, replay: { type: "string" },
      record: { type: "boolean" }, summary: { type: "string" }, bar: { type: "boolean" }, "no-contracts": { type: "boolean" },
    },
  });
  switch (cmd) {
    case "list": {
      for (const t of loadTasks()) console.log(`${t.id.padEnd(28)} ${t.base.padEnd(12)} ${t.kind.padEnd(9)} ${t.request}`);
      return 0;
    }
    case "prepare": {
      const [t] = loadTasks([values.task ?? ""]);
      const dest = resolve(values.out ?? join(BUILD_DIR, "prepare", t.id));
      (values.reference ? prepareReference : prepareBase)(t, loadBases(), dest);
      console.log(dest);
      return 0;
    }
    case "make-diff": {
      const d = makeDiff(values.from!, values.to!);
      if (values.write) writeFileSync(values.write, d);
      else process.stdout.write(d);
      return 0;
    }
    case "verify": {
      const [t] = loadTasks([values.task ?? ""]);
      const r = await verify(t, resolve(values.game!), resolve(values.out ?? join(BUILD_DIR, "verify", t.id)));
      console.log(JSON.stringify(r, null, 2));
      return r.pass ? 0 : 1;
    }
    case "validate": {
      const tasks = loadTasks(list(values.tasks));
      const jobs = Number(values.jobs ?? process.env.BP_EVAL_JOBS ?? Math.max(1, Math.floor(availableParallelism() / 2)));
      const t0 = Date.now();
      const res = await validateSuite(tasks, loadBases(), resolve(values.out ?? join(BUILD_DIR, "validate")), undefined, jobs);
      console.log(`Validated ${res.length} tasks in ${Math.round((Date.now() - t0) / 1000)} s with ${jobs} at a time.`);
      const bad = res.filter((r) => !r.ok);
      console.log(`${res.length - bad.length} of ${res.length} verifiers pass on their reference and fail on the base.`);
      return bad.length ? 1 : 0;
    }
    case "run": {
      const { runSweep } = await import("./run.ts");
      // Number("$15") is NaN: runSweep refuses it instead of running with no cap.
      return runSweep({ tasks: list(values.tasks), model: values.model, effort: values.effort, label: values.label, out: values.out ? resolve(values.out) : undefined, maxUsd: values["max-usd"] === undefined ? undefined : Number(values["max-usd"]) });
    }
    case "rejudge": {
      const { rejudgeRun } = await import("./rejudge.ts");
      return rejudgeRun(resolve(values.run!));
    }
    case "replay": {
      const { replayRun } = await import("./replay.ts");
      const judge = values.judge ?? "stored";
      const reviewer = values.reviewer ?? "code-first";
      if (!values.run || !["stored", "pass", "fail"].includes(judge) || !["code-first", "classic"].includes(reviewer)) {
        process.stderr.write("usage: worker-eval replay --run <sweep dir> [--repeat n] [--judge stored|pass|fail] [--reviewer code-first|classic] [--tasks a,b] [--jobs n] [--out dir]\n");
        return 2;
      }
      return replayRun({
        run: resolve(values.run), out: values.out ? resolve(values.out) : undefined, tasks: list(values.tasks),
        repeat: Number(values.repeat ?? 1) || 1, jobs: Number(values.jobs ?? 1) || 1,
        judge: judge as "stored" | "pass" | "fail", reviewer: reviewer as "code-first" | "classic", record: values.record === true,
      });
    }
    case "wrong-set": {
      const { exportSet } = await import("./wrongset.ts");
      return exportSet({
        out: resolve(values.out ?? join(BUILD_DIR, "wrong-set")), tasks: list(values.tasks), contracts: !values["no-contracts"], ...(values["contracts-dir"] ? { contractsDir: resolve(values["contracts-dir"]) } : {}),
        ...(values.attempts ? { attempts: list(values.attempts) } : {}),
        jobs: Number(values.jobs ?? process.env.BP_EVAL_JOBS ?? Math.max(1, Math.floor(availableParallelism() / 2))),
      });
    }
    case "contract-write": {
      const { contractWriteRun } = await import("./blind.ts");
      if (!values.out) {
        process.stderr.write("usage: worker-eval contract-write --out <dir> [--tasks a,b] [--max-usd 5] [--jobs 2]\n");
        return 2;
      }
      const { usdCap } = await import("./run.ts");
      return contractWriteRun({ out: resolve(values.out), tasks: list(values.tasks), capUsd: usdCap(values["max-usd"]) ?? 5, jobs: Number(values.jobs ?? 2) || 2 });
    }
    case "contract-check": {
      const { contractCheckRun } = await import("./contracts.ts");
      return contractCheckRun({ tasks: list(values.tasks), jobs: Number(values.jobs ?? 1) || 1 });
    }
    case "set-judge": {
      const { setJudgeRun } = await import("./setjudge.ts");
      if (!values.run || !values.replay) {
        process.stderr.write("usage: worker-eval set-judge --run <set dir> --replay <replay dir> [--max-usd 5] [--summary file]\n");
        return 2;
      }
      const { usdCap } = await import("./run.ts");
      return setJudgeRun({ run: resolve(values.run), replay: resolve(values.replay), capUsd: usdCap(values["max-usd"]) ?? 5, ...(values.summary ? { summary: resolve(values.summary) } : {}) });
    }
    case "wrong-set-score": {
      const { scoreSetRun } = await import("./wrongset.ts");
      if (!values.run || !values.replay) {
        process.stderr.write("usage: worker-eval wrong-set-score --run <set dir> --replay <replay dir> [--bar]\n");
        return 2;
      }
      return scoreSetRun({ run: resolve(values.run), replay: resolve(values.replay), bar: values.bar === true });
    }
    default:
      process.stderr.write(USAGE);
      return 2;
  }
}
