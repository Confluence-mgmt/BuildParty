/**
 * T-47: the real worker child. The party server (src/workers.ts childExec)
 * starts it with only a worker's environment (workerEnv: no app secrets),
 * writes one RealTask as JSON on stdin and reads the harness result as JSON
 * on stdout. Exit 0 passed, 1 not passed, 3 refused (worker tool processes
 * can't be isolated here, or copies outside the supervisor's roots).
 */
import { runRealTask } from "./realtask.ts";
import type { RealTask } from "./workers.ts";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const task = JSON.parse(input) as RealTask;
const r = await runRealTask(task);
process.stdout.write(`${JSON.stringify(r)}\n`);
process.exitCode = r.refused ? 3 : r.status === "passed" ? 0 : 1;
