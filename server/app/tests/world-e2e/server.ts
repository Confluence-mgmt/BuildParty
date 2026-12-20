/**
 * T-26 world e2e: the party server exactly as `npm start` wires it
 * (src/boot.ts: the real agents with fake models, the game store, the local
 * game host with real Godot, LiveWorlds hot reload, the merge queue, world
 * saves), with two test-only swaps:
 *
 * - the lane agent: a scripted harness (no model) that makes the change a
 *   task asks for in its worker copy, as a real worker would, so the merge
 *   queue, the Godot parse check, the live patch and the clients' reloads
 *   all run for real;
 * - the builder: the real kit copy, plus the WorldProbe autoload
 *   (fixtures/world_probe.gd) that reports what each world and client runs.
 *
 * BP_WORLD_LIVE=1 (`make live-world-live`, manual, Mike-funded): the asked
 * changes (requests and call-outs) go to the party's real worker path (T-47:
 * src/workers.ts, the harness with gates and the mutant check), at most $2
 * each; plan tasks stay scripted (no spend) unless BP_WORLD_REAL_BUILD=1 (T-94
 * party runs: the first version is built by real workers too, at most $0.75 a task).
 *
 * Settings come from the environment (the Playwright test sets them).
 * BP_E2E_DIR: where the probe's files and the harness log go. Writes
 * `<BP_E2E_DIR>/harness.jsonl` (one line per lane-agent run).
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessCall, HarnessOutcome } from "../../../agents/producer/src/adapter.ts";
import { DryPlayBuilder, type PlayBuilder } from "../../src/agents.ts";
import { startApp } from "../../src/boot.ts";
import { realHarnessRunner } from "../../src/workers.ts";

const DIR = process.env.BP_E2E_DIR;
if (!DIR) throw new Error("BP_E2E_DIR is not set");
mkdirSync(DIR, { recursive: true });
const PROBE = fileURLToPath(new URL("./fixtures/world_probe.gd", import.meta.url));

/** The lane that owns the critters (the test writes it once Cy has claimed a lane). */
const critterLane = () => {
  const f = join(DIR, "critter-lane.txt");
  return existsSync(f) ? readFileSync(f, "utf8").trim() : "";
};
const touchedCritter = new Set<string>();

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

/**
 * The scripted lane agent: reads the task like a worker and changes the
 * game. Plan tasks of the critter lane add a note to the critter's kit
 * script (so the lane holds that file, as real work would).
 */
async function laneAgent(call: HarnessCall): Promise<HarnessOutcome> {
  const t0 = Date.now();
  const text = call.task.toLowerCase();
  const files: string[] = [];
  try {
    // Requests and call-outs (Board task ids "t-..."); plan tasks never retune the game here.
    const asked = call.taskId.startsWith("t-");
    // T-94 party runs (dry, any kit): every asked change is a note in the kit's world script, so a patch still goes live.
    // T-96 strict dry runs: a hero-speed request really edits the hero (the bar's pass path, $0); the rest stay notes.
    if (asked && process.env.BP_PARTY_SET === "strict" && /\b(run|move)s? faster\b/.test(text) && existsSync(join(call.gameDir, "scripts/player.gd")) && /^const SPEED := /m.test(readFileSync(join(call.gameDir, "scripts/player.gd"), "utf8"))) files.push(edit(call.gameDir, "scripts/player.gd", scale("SPEED", 1.3)));
    // T-96: a background-colour request edits project.godot, so it takes the restart path (a new base) as it did live in strict run 9.
    else if (asked && process.env.BP_PARTY_SET === "strict" && /\bbackground\b/.test(text)) files.push(edit(call.gameDir, "project.godot", (s) => s.replace(/^\[rendering\]$/m, "[rendering]\n\nenvironment/defaults/default_clear_color=Color(1, 0.55, 0.1, 1)")));
    else if (asked && process.env.BP_PARTY_RUN) files.push(edit(call.gameDir, "kit/world.gd", (s) => `${s.trimEnd()}\n\n# ${call.taskId}: ${call.task.replace(/\s+/g, " ").slice(0, 120)}\n`));
    else if (asked && /\bjump/.test(text)) files.push(edit(call.gameDir, "scripts/player.gd", scale("JUMP_VELOCITY", 1.25)));
    else if (asked && /critter|enemy|slime/.test(text)) files.push(edit(call.gameDir, "scripts/critter.gd", scale("SPEED", 0.5)));
    else if (asked && /\b(run|faster|speed)\b/.test(text)) files.push(edit(call.gameDir, "scripts/player.gd", scale("SPEED", 1.3)));
    else if (call.laneId === critterLane() && !touchedCritter.has(call.laneId)) {
      touchedCritter.add(call.laneId);
      files.push(edit(call.gameDir, "kit/critter.gd", (s) => `${s.trimEnd()}\n\n# ${call.taskId}: the ${call.laneId} lane looks after the critters.\n`));
    }
  } catch (e) {
    appendFileSync(join(DIR!, "harness.jsonl"), JSON.stringify({ taskId: call.taskId, laneId: call.laneId, task: call.task, error: (e as Error).message }) + "\n");
    return { status: "failed", error: (e as Error).message };
  }
  // A worker takes a while (a real one takes minutes). Asked changes take 8 s, so two lanes'
  // runs that start a second or two apart overlap: a lane copies the live game only between
  // live steps (T-23's copyLive), and a live patch takes about 9 s.
  await new Promise((r) => setTimeout(r, call.taskId.startsWith("t-") ? 8000 : 1500));
  appendFileSync(join(DIR!, "harness.jsonl"), JSON.stringify({ taskId: call.taskId, laneId: call.laneId, task: call.task, files, start: t0, end: Date.now() }) + "\n");
  // T-94 (dry): a party run's scripted worker reports what a real one costs, so the party's usage meter runs as live.
  const cost = process.env.BP_PARTY_RUN ? { cost: { usd: 0.4 } } : {};
  return { status: "passed", attempts: [{ gates: [{ gate: "build", ok: true }, { gate: "playtest", ok: true }, { gate: "reviewer", ok: true }] }], ...cost };
}

/** The kit, as production copies it, plus the probe autoload (after Reload). */
class ProbedBuilder implements PlayBuilder {
  private inner = new DryPlayBuilder();
  async prepare(gameDir: string, opts?: { kit?: string }): Promise<void> {
    const fresh = !existsSync(join(gameDir, "project.godot"));
    await this.inner.prepare(gameDir, opts);
    if (!fresh) return;
    mkdirSync(join(gameDir, "addons/bp_probe"), { recursive: true });
    cpSync(PROBE, join(gameDir, "addons/bp_probe/world_probe.gd"));
    const pg = join(gameDir, "project.godot");
    const s = readFileSync(pg, "utf8");
    if (!/^Reload=/m.test(s)) throw new Error(`${gameDir} has no Reload autoload: kit ${opts?.kit ?? "?"} is not a hot-reload kit`);
    writeFileSync(pg, s.replace(/^(Reload=.*)$/m, '$1\nWorldProbe="*res://addons/bp_probe/world_probe.gd"'));
    writeFileSync(join(DIR!, "kit.txt"), `${opts?.kit ?? ""}\n`);
  }
  publish(input: Parameters<PlayBuilder["publish"]>[0]) {
    return this.inner.publish(input);
  }
}

/** T-96: the harness log's "[contract] written/none" lines (proof the plan contracts ran for this task). */
function contractLines(r: HarnessOutcome): string[] | undefined {
  const dir = (r as { artifacts?: { dir?: string } }).artifacts?.dir;
  const f = dir ? join(dir, "harness.log") : "";
  if (!f || !existsSync(f)) return undefined;
  return readFileSync(f, "utf8").split("\n").filter((l) => /\[contract\]/.test(l)).map((l) => l.slice(0, 240)).slice(0, 6);
}

/** The live variant: real Claude workers for the asked changes, logged like the scripted ones. */
function liveAgent(): (call: HarnessCall) => Promise<HarnessOutcome> {
  // T-47: the party's own real path (src/workers.ts): a fixed-environment worker child, the
  // T-05 harness with the engine adapter's gates and the mutant check, at most $2 and 3 attempts each (the product default is 5).
  const realAsked = realHarnessRunner({
    partyId: "world-e2e-live", attemptsRoot: join(DIR!, "attempts"), caps: { attempts: 3, taskUsd: 2 },
    // The live job has 60 minutes for four changes: a change that can't land in 12 is reported, not waited on.
    wallMs: 12 * 60_000,
    log: (l) => console.log(l),
  });
  // T-94: with BP_WORLD_REAL_BUILD the plan's tasks (the first version) go to real workers too, at most $1.20
  // and 3 attempts each (run 8: "Core loop" ran out of its 2 attempts on reviewer notes a third round could fix).
  const realBuild = process.env.BP_WORLD_REAL_BUILD === "1";
  const planReal = realBuild
    ? realHarnessRunner({ partyId: "world-e2e-live", attemptsRoot: join(DIR!, "attempts"), caps: { attempts: 3, taskUsd: 1.2 }, wallMs: 12 * 60_000, log: (l) => console.log(l) })
    : undefined;
  return async (call) => {
    const asked = call.taskId.startsWith("t-");
    if (!asked && !planReal) return laneAgent(call);
    const real = asked ? realAsked : planReal!;
    const t0 = Date.now();
    const r = await real(call);
    const files = (r.attempts?.at(-1) as { changedFiles?: string[] } | undefined)?.changedFiles ?? [];
    const gates = r.attempts?.at(-1)?.gates?.map((g) => `${g.gate}:${g.skipped ? "skip" : g.ok ? "pass" : "fail"}`).join(" ");
    // T-96: the reviewer's own verdict (and any contract replay) in the job log, not only pass/fail.
    const verdicts = (r.attempts?.at(-1)?.gates as { gate: string; reason?: string }[] | undefined)?.filter((g) => /reviewer|contract/.test(g.gate) || /contract/i.test(g.reason ?? "")).map((g) => `${g.gate}: ${(g.reason ?? "").slice(0, 240)}`);
    const line = JSON.stringify({
      taskId: call.taskId, laneId: call.laneId, task: call.task, files, status: r.status, workers: r.workers, failedGate: r.failedGate, gates,
      attempts: r.attempts?.length, usd: r.cost?.usd, verdicts, contracts: contractLines(r), why: r.status === "passed" ? undefined : (r.failureReport ?? r.error)?.slice(0, 600), start: t0, end: Date.now(),
    });
    appendFileSync(join(DIR!, "harness.jsonl"), line + "\n");
    // Also on stdout: the live spec echoes these to the job log (the artifact can be hard to reach).
    console.log(`[world-e2e harness] ${line}`);
    return r;
  };
}

const live = process.env.BP_WORLD_LIVE === "1";
if (live && !process.env.ANTHROPIC_API_KEY) throw new Error("BP_WORLD_LIVE=1 needs ANTHROPIC_API_KEY");
const app = await startApp({ harness: live ? liveAgent() : laneAgent, builder: new ProbedBuilder() });
console.log(`[world-e2e] party server up on ${app.port}`);
