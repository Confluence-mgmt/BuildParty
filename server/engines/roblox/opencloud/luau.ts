// T-37: run a Roblox game's specs inside a real place, with Roblox Open
// Cloud's Luau Execution API (create.roblox.com/docs/cloud/reference/
// features/luau-execution, read Dec 2026). OFF until its keys exist
// (ROBLOX_API_KEY, ROBLOX_UNIVERSE_ID, ROBLOX_TEST_PLACE_ID: a private test
// place, never the group's live one).
//
//   1. Save the built .rbxl as a new version of the test place (not
//      published: universe-places:write).
//   2. POST /cloud/v2/universes/{u}/places/{p}/versions/{v}/luau-execution-session-tasks
//      with the bundled spec runner (bundle.ts) and a timeout.
//   3. Poll GET /cloud/v2/{task path} until COMPLETE, FAILED or CANCELLED
//      (scope universe.place.luau-execution-session:write).
//   4. COMPLETE: output.results[0] is the runner's report. FAILED: the
//      error, plus the task's logs (best effort).
// Limits from the docs: scripts up to 4 MB and 5 minutes, at most 10
// unfinished tasks per place, 5 task creations a minute per key owner
// (the client retries 429 with backoff).
import { OpenCloudClient, OpenCloudError, type HttpFetch } from "./client.ts";
import type { CheckResult } from "../../types.ts";
import { bundleSpecs } from "./bundle.ts";
import { keysFor, offReason, TEST_PLACE_ID, type Env } from "./config.ts";
import { uploadPlace } from "./publish.ts";

export interface InPlaceTest {
  name: string;
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export type LuauRunResult =
  | { status: "skipped"; reason: string; missing: string[] }
  | { status: "passed" | "failed"; version: number; passed: number; failed: number; skipped: number; tests: InPlaceTest[]; logs: string[] }
  | { status: "error"; reason: string; logs: string[] };

export interface LuauRunOptions {
  env?: Env;
  fetch?: HttpFetch;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  /** Script timeout sent to Roblox, seconds (at most 300). Default 120. */
  scriptSeconds?: number;
  /** Give up waiting after this long (upload plus run). Default 10 min. */
  timeoutMs?: number;
}

interface Task {
  path?: string;
  state?: "STATE_UNSPECIFIED" | "QUEUED" | "PROCESSING" | "CANCELLED" | "COMPLETE" | "FAILED";
  error?: { code?: string; message?: string };
  output?: { results?: unknown[] };
}

const TASK_PATH = /^universes\/\d+\/places\/\d+(\/versions\/\d+)?\/luau-execution-sessions\/[\w-]+\/tasks\/[\w-]+$/;

/**
 * Run gameDir's specs inside the test place, using placeFile (the game built by RobloxAdapter.export). Off without keys.
 * `checked` is the engine check of this same game copy, unchanged since: it must include a passing `roblox-test` step, where Lune
 * loaded every spec alone through the real Luau parser. Only then is each spec known to be a well-formed chunk that
 * cannot close its wrapper function in the bundle (the bundle's own balance check is a scanner, not a parser).
 */
export async function runSpecsInPlace(gameDir: string, placeFile: string, checked: CheckResult, o: LuauRunOptions = {}): Promise<LuauRunResult> {
  const k = keysFor(TEST_PLACE_ID, o.env);
  if (!k.on) return { status: "skipped", reason: offReason("Roblox in-place tests", k), missing: [...k.missing, ...k.invalid] };
  if (!checked.ok || !checked.steps.some((s) => s.name === "roblox-test" && s.ok)) {
    return { status: "error", reason: "in-place tests run only after the game's checks passed, including the Lune test step", logs: [] };
  }
  const { script, nonce, specs } = bundleSpecs(gameDir);
  const client = new OpenCloudClient({ apiKey: k.keys.apiKey, fetch: o.fetch, sleep: o.sleep });
  const deadline = Date.now() + (o.timeoutMs ?? 10 * 60_000);
  let logs: string[] = [];
  try {
    const version = await uploadPlace(client, k.keys, placeFile, false, { pollMs: o.pollMs, timeoutMs: o.timeoutMs });
    const seconds = Math.max(1, Math.min(300, Math.round(o.scriptSeconds ?? 120)));
    let task = await client.request<Task>(
      "POST",
      `/cloud/v2/universes/${k.keys.universeId}/places/${k.keys.placeId}/versions/${version}/luau-execution-session-tasks`,
      { script, timeout: `${seconds}s` },
    );
    const path = task.path;
    if (!path || !TASK_PATH.test(path)) throw new OpenCloudError("unexpected Luau Execution answer (no task path)");
    while (task.state !== "COMPLETE" && task.state !== "FAILED" && task.state !== "CANCELLED") {
      if (Date.now() > deadline) throw new OpenCloudError(`the in-place test run did not finish in time (task ${path})`);
      await client.sleep(o.pollMs ?? 2000);
      task = await client.request<Task>("GET", `/cloud/v2/${path}`);
    }
    if (task.state !== "COMPLETE") {
      logs = await taskLogs(client, path);
      return { status: "error", reason: `the in-place test run ${task.state === "CANCELLED" ? "was cancelled" : `failed: ${task.error?.code ?? ""} ${task.error?.message ?? ""}`.trim()}`, logs };
    }
    const report = parseReport(task.output?.results?.[0], { nonce, specs: specs.length });
    if (!report) return { status: "error", reason: "the in-place test run returned no report from BuildParty's runner (missing, malformed, or not signed with this run's nonce)", logs: await taskLogs(client, path) };
    return { status: report.failed > 0 ? "failed" : "passed", version, ...report, logs };
  } catch (e) {
    return { status: "error", reason: (e as Error).message, logs };
  }
}

/**
 * The runner's report, checked field by field (it comes back from a script that holds game code).
 * With expect, it must carry this run's nonce and spec count: a spec that returns early with a
 * forged table cannot know the nonce.
 */
export function parseReport(v: unknown, expect?: { nonce: string; specs: number }): { passed: number; failed: number; skipped: number; tests: InPlaceTest[] } | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (expect && (r.nonce !== expect.nonce || r.specs !== expect.specs)) return undefined;
  const n = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : undefined);
  const passed = n(r.passed), failed = n(r.failed), skipped = n(r.skipped) ?? 0;
  if (passed === undefined || failed === undefined) return undefined;
  const tests = (Array.isArray(r.tests) ? r.tests : []).slice(0, 500).flatMap((t): InPlaceTest[] => {
    if (!t || typeof t !== "object" || typeof (t as InPlaceTest).name !== "string") return [];
    const x = t as InPlaceTest;
    return [{ name: x.name.slice(0, 300), ok: x.ok === true, ...(x.skipped === true ? { skipped: true } : {}), ...(typeof x.error === "string" ? { error: x.error.slice(0, 300) } : {}) }];
  });
  return { passed, failed, skipped, tests };
}

async function taskLogs(client: OpenCloudClient, path: string): Promise<string[]> {
  try {
    const r = await client.request<{ luauExecutionSessionTaskLogs?: { messages?: unknown[] }[] }>("GET", `/cloud/v2/${path}/logs?maxPageSize=200`);
    return (r.luauExecutionSessionTaskLogs ?? []).flatMap((l) => (l.messages ?? []).filter((m): m is string => typeof m === "string")).slice(0, 200);
  } catch {
    return [];
  }
}
