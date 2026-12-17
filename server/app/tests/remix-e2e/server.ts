/**
 * T-33 remix e2e: the party server exactly as `npm start` wires it
 * (src/boot.ts: the real agents with fake models, accounts, the game store,
 * gallery, publish safety, remix, the local game host with real Godot, hot
 * reload and the merge queue), with two test-only swaps, as in T-26:
 *
 * - the lane agent: a scripted harness (no model) that makes the change an
 *   asked task names ("make jumps higher") in its worker copy, so the merge
 *   queue, the Godot parse check and the live patch run for real; plan tasks
 *   pass without edits;
 * - the builder: the production web build (src/webbuild.ts: the kit,
 *   exported with real Godot), plus the WorldProbe autoload from the T-26
 *   fixtures so the browsers can read what each game runs. The probe ships
 *   inside the published build, its remix and the export, like any game file.
 *
 * BP_REMIX_LIVE=1 (`make remix-live`, manual, Mike-funded, under $10): the
 * asked change goes to the real harness with a Claude worker (at most $1.50,
 * 2 attempts) and publishing runs the real Haiku safety checks
 * (SAFETY_MODELS=live, set by the spec); the party chat stays scripted.
 *
 * BP_E2E_DIR: where the probe's files and `harness.jsonl` (one line per
 * lane-agent run) go.
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessCall, HarnessOutcome } from "../../../agents/producer/src/adapter.ts";
import { cliHarnessRunner } from "../../../agents/producer/src/adapter.ts";
import type { PlayBuilder } from "../../src/agents.ts";
import { startApp } from "../../src/boot.ts";
import { WebPlayBuilder } from "../../src/webbuild.ts";

const DIR = process.env.BP_E2E_DIR;
if (!DIR) throw new Error("BP_E2E_DIR is not set");
if (!process.env.GODOT) throw new Error("GODOT is not set (scripts/ci/install-godot.sh --templates)");
mkdirSync(DIR, { recursive: true });
const PROBE = fileURLToPath(new URL("../world-e2e/fixtures/world_probe.gd", import.meta.url));

function edit(dir: string, file: string, fn: (s: string) => string): string {
  const f = join(dir, file);
  const before = readFileSync(f, "utf8");
  const after = fn(before);
  if (after === before) throw new Error(`the edit of ${file} changed nothing`);
  writeFileSync(f, after);
  return file;
}

/** `const NAME := <number>` times `k`. */
const scale = (name: string, k: number) => (s: string) =>
  s.replace(new RegExp(`^(const ${name} := )(-?[\\d.]+)`, "m"), (_m, a: string, n: string) => `${a}${(Number(n) * k).toFixed(1)}`);

const record = (line: object) => appendFileSync(join(DIR!, "harness.jsonl"), JSON.stringify(line) + "\n");

/** The scripted lane agent: asked changes (Board task ids "t-...") edit the game; plan tasks pass as they are. */
async function laneAgent(call: HarnessCall): Promise<HarnessOutcome> {
  const t0 = Date.now();
  const files: string[] = [];
  try {
    if (call.taskId.startsWith("t-") && /\bjump/i.test(call.task)) files.push(edit(call.gameDir, "scripts/player.gd", scale("JUMP_VELOCITY", 1.25)));
  } catch (e) {
    record({ taskId: call.taskId, laneId: call.laneId, task: call.task, error: (e as Error).message });
    return { status: "failed", error: (e as Error).message };
  }
  await new Promise((r) => setTimeout(r, call.taskId.startsWith("t-") ? 3000 : 500));
  record({ taskId: call.taskId, laneId: call.laneId, task: call.task, files, start: t0, end: Date.now() });
  return { status: "passed", attempts: [{ gates: [{ gate: "build", ok: true }, { gate: "playtest", ok: true }, { gate: "reviewer", ok: true }] }] };
}

/** The production web build, plus the probe autoload (after Reload) in a fresh kit copy. */
class ProbedWebBuilder implements PlayBuilder {
  private inner = new WebPlayBuilder({ godot: process.env.GODOT!, log: (l) => console.log(`[remix-e2e] ${l}`) });
  async prepare(gameDir: string, opts?: { kit?: string }): Promise<void> {
    const fresh = !existsSync(join(gameDir, "project.godot"));
    await this.inner.prepare(gameDir, opts);
    // A remix starts from the original's files: it has the probe already.
    if (!fresh) return;
    mkdirSync(join(gameDir, "addons/bp_probe"), { recursive: true });
    cpSync(PROBE, join(gameDir, "addons/bp_probe/world_probe.gd"));
    const pg = join(gameDir, "project.godot");
    const s = readFileSync(pg, "utf8");
    if (!/^Reload=/m.test(s)) throw new Error(`${gameDir} has no Reload autoload: kit ${opts?.kit ?? "?"} is not a hot-reload kit`);
    writeFileSync(pg, s.replace(/^(Reload=.*)$/m, '$1\nWorldProbe="*res://addons/bp_probe/world_probe.gd"'));
    appendFileSync(join(DIR!, "kits.txt"), `${opts?.kit ?? ""}\n`);
  }
  publish(input: Parameters<PlayBuilder["publish"]>[0]) {
    return this.inner.publish(input);
  }
}

/** The live variant: a real Claude worker for the asked change, logged like the scripted one. */
function liveAgent(): (call: HarnessCall) => Promise<HarnessOutcome> {
  const real = cliHarnessRunner({ fake: false, extraArgs: ["--attempts", "2", "--task-usd", "1.5"] });
  return async (call) => {
    if (!call.taskId.startsWith("t-")) return laneAgent(call);
    const t0 = Date.now();
    const r = await real(call);
    const files = (r.attempts?.at(-1) as { changedFiles?: string[] } | undefined)?.changedFiles ?? [];
    record({ taskId: call.taskId, laneId: call.laneId, task: call.task, files, status: r.status, usd: r.cost?.usd, start: t0, end: Date.now() });
    return r;
  };
}

const live = process.env.BP_REMIX_LIVE === "1";
if (live && !process.env.ANTHROPIC_API_KEY) throw new Error("BP_REMIX_LIVE=1 needs ANTHROPIC_API_KEY");
const app = await startApp({ harness: live ? liveAgent() : laneAgent, builder: new ProbedWebBuilder() });
console.log(`[remix-e2e] party server up on ${app.port}`);
