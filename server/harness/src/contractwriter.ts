// T-95: the plan's checkable contract (server/gates/src/contract.ts), written
// by the lead model from the request alone: it reads the unchanged game and
// measures it with a `measure` tool (scenarios replayed on the base, never on
// the change), then returns the contract. The worker never sees it; the gate
// replays it on the change (GatePipeline, GateInput.contract).
//
// Research items 5 and 7 (docs/research/reliability-best-practices.md):
// code decides, from a contract written before the work.
import { createSdkMcpServer, query, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { ContractSchema, parseContract, type Contract } from "../../gates/src/contract.ts";
import { DemoSchema, type Demo } from "../../gates/src/demo.ts";
import { loadAgent } from "./agents.ts";
import { guardHooks, lastJsonObject, MODELS, OUTPUT_TOOL, sdkJsonSchema, type QueryFn } from "./claude.ts";
import { makeWorkerGuard } from "./guard.ts";
import type { CheckRunner, Usage } from "./types.ts";
import type { EngineAdapter } from "../../engines/types.ts";
import { scenarioOutcome } from "../../gates/src/contract.ts";
import { join } from "node:path";

export const MEASURE_SERVER = "bpc";
export const MEASURE_TOOL = `mcp__${MEASURE_SERVER}__measure`;
/** Measure calls one contract may make (each is a real Godot run of the base game). */
export const MAX_MEASURES = 8;

/** What one measured scenario returns to the model. */
export interface Measured {
  ok: boolean;
  results: { label: string; ok: boolean; detail: string }[];
  errors: string[];
  /** Set when the run itself broke (crash, bad setup), with the reason. */
  broken?: string;
}

/** Runs one scenario on the unchanged game (a scratch copy; the caller owns the engine). */
export type MeasureFn = (scenario: Demo, n: number) => Promise<Measured>;

export interface ContractWriterInput {
  /** The unchanged game (read only). */
  gameDir: string;
  task: string;
  acceptance?: string[];
  kitCard?: string;
  measure: MeasureFn;
  log?: (l: string) => void;
}

export interface ContractWriterOutput {
  contract?: Contract;
  /** Why there is no contract (invalid output, budget, session error). */
  error?: string;
  usage: Usage;
  measures: number;
}

/** The measure tool's result text (also what the dry tests check). */
export async function measureCall(measure: MeasureFn, raw: unknown, n: number): Promise<{ text: string; counted: boolean }> {
  if (n > MAX_MEASURES) return { text: JSON.stringify({ ok: false, error: `only ${MAX_MEASURES} measure runs per contract; write the contract now` }), counted: false };
  const d = DemoSchema.safeParse(raw);
  if (!d.success) {
    const why = d.error.issues.slice(0, 4).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`).join("; ");
    return { text: JSON.stringify({ ok: false, error: `not a valid scenario: ${why}` }), counted: false };
  }
  try {
    const m = await measure(d.data, n);
    return { text: JSON.stringify({ ...m, runsLeft: MAX_MEASURES - n }, null, 1), counted: true };
  } catch (err) {
    return { text: JSON.stringify({ ok: false, error: `measure failed: ${(err as Error).message.slice(0, 300)}` }), counted: true };
  }
}

function measureServer(measure: MeasureFn, counter: { n: number }, log: (l: string) => void): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: MEASURE_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "measure",
        `Run one scenario (the contract's scenario format) on the UNCHANGED game, headless, and return each check's measured value (detail), whether it holds there (ok), and any error lines. At most ${MAX_MEASURES} runs. Use it to read the current numbers and to confirm your checks FAIL on the unchanged game.`,
        { scenario: z.record(z.string(), z.unknown()).describe("A scenario: {version: 1, duration_ms, inputs, expect, setup?, title?}.") },
        async (a) => {
          const r = await measureCall(measure, a.scenario, counter.n + 1);
          if (r.counted) counter.n++;
          log(`[contract-writer] measure ${counter.n}: ${r.text.replace(/\s+/g, " ").slice(0, 300)}`);
          return { content: [{ type: "text" as const, text: r.text }] };
        },
      ),
    ],
  });
}

/** The prompt: request, acceptance lines, kit card. Never the reference, the flaws or the worker's output. */
export function contractPrompt(input: Pick<ContractWriterInput, "task" | "acceptance" | "kitCard">): string {
  return [
    `Request: ${input.task}`,
    input.acceptance?.length ? `Acceptance lines from the plan:\n- ${input.acceptance.join("\n- ")}` : "",
    input.kitCard ?? "",
    "The unchanged game is your current directory. Read it, measure it, then return the contract.",
  ].filter(Boolean).join("\n\n");
}

/** The contract from the structured output, else the last JSON object in the reply; validated by ContractSchema. */
export function contractFrom(structured: unknown, text: string | undefined): { contract?: Contract; error?: string } {
  const shaped = (v: unknown) => !!v && typeof v === "object" && Array.isArray((v as { scenarios?: unknown }).scenarios) && "promise" in v;
  const raw = structured ?? lastJsonObject(text ?? "", shaped);
  if (raw === undefined || raw === null) return { error: "no contract in the reply" };
  const p = parseContract(raw);
  return p.ok ? { contract: p.contract } : { error: `invalid contract: ${p.error}` };
}

export class ClaudeContractWriter {
  constructor(private maxTurns = 30, private maxUsd = 0.5, private q: QueryFn = query) {}

  async write(input: ContractWriterInput): Promise<ContractWriterOutput> {
    const log = input.log ?? (() => {});
    const profile = loadAgent("contract-writer");
    const guard = makeWorkerGuard(input.gameDir, []);
    const counter = { n: 0 };
    const allowed = (tool: string, toolInput: Record<string, unknown>) =>
      tool === OUTPUT_TOOL || tool === MEASURE_TOOL
        ? ({ allow: true } as const)
        : ["Read", "Glob", "Grep"].includes(tool)
          ? guard(tool, toolInput)
          : ({ allow: false, reason: `the contract writer cannot use ${tool}` } as const);
    let result;
    try {
      const it = this.q({
        prompt: contractPrompt(input),
        options: {
          settingSources: [],
          persistSession: false,
          model: profile.model || MODELS.lead,
          cwd: input.gameDir,
          systemPrompt: profile.prompt,
          tools: ["Read", "Glob", "Grep"],
          mcpServers: { [MEASURE_SERVER]: measureServer(input.measure, counter, log) },
          allowedTools: [MEASURE_TOOL],
          permissionMode: "default",
          canUseTool: async (tool, toolInput) => {
            const d = allowed(tool, toolInput);
            if (!d.allow) log(`[guard] DENY ${tool}: ${d.reason}`);
            return d.allow ? { behavior: "allow" } : { behavior: "deny", message: d.reason };
          },
          hooks: guardHooks(allowed, log),
          maxTurns: this.maxTurns,
          maxBudgetUsd: this.maxUsd,
          outputFormat: { type: "json_schema", schema: sdkJsonSchema(ContractSchema) },
        },
      });
      for await (const m of it) if (m.type === "result") result = m;
    } catch (err) {
      // The SDK reports no cost for a session that died partway: count its cap, so a task budget never under-counts.
      return { error: `session failed: ${(err as Error).message.slice(0, 300)}`, usage: { costUsd: this.maxUsd, turns: 0 }, measures: counter.n };
    }
    if (!result) return { error: "session ended without a result", usage: { costUsd: this.maxUsd, turns: 0 }, measures: counter.n };
    const usage: Usage = { costUsd: result.total_cost_usd ?? 0, turns: result.num_turns ?? 0 };
    if (result.subtype !== "success") return { error: `contract writer stopped: ${result.subtype}`, usage, measures: counter.n };
    return { ...contractFrom(result.structured_output, result.result), usage, measures: counter.n };
  }
}

/**
 * T-95: the harness's plan-time contract step (HarnessDeps.contracts) for a
 * real engine: build the unchanged copy once with the engine's checks, then
 * measure scenarios on it with the engine's playtester, and ask the writer.
 * Any failure gives no contract (today's gates), never a failed task.
 */
export function engineContracts(engine: EngineAdapter, checks: CheckRunner, writer: Pick<ClaudeContractWriter, "write"> = new ClaudeContractWriter()) {
  return async (i: { baseDir: string; task: string; acceptance: string[]; kitCard?: string; scratch: string; log: (l: string) => void }) => {
    if (!engine.playtester) return { usage: { costUsd: 0, turns: 0 }, error: `${engine.label} has no headless playtest` };
    const build = await checks.run(i.baseDir, join(i.scratch, "build"));
    if (!build.ok) return { usage: { costUsd: 0, turns: 0 }, error: "the unchanged game did not build" };
    const pt = engine.playtester(checks);
    if (!pt.demo) return { usage: { costUsd: 0, turns: 0 }, error: `${engine.label} cannot replay scenarios` };
    const measure: MeasureFn = async (scenario, n) => {
      const out = join(i.scratch, `measure-${n}`);
      const r = await pt.demo!(i.baseDir, out, scenario, join(out, "scenario.json"));
      const o = scenarioOutcome(r);
      return {
        ok: o.ok,
        results: r.demo.results.map((x) => ({ label: x.label, ok: x.ok, detail: x.detail })),
        errors: r.errors.slice(0, 5).map((e) => e.slice(0, 200)),
        ...(o.broken ? { broken: o.broken.slice(0, 300) } : {}),
      };
    };
    const w = await writer.write({ gameDir: i.baseDir, task: i.task, acceptance: i.acceptance, ...(i.kitCard ? { kitCard: i.kitCard } : {}), measure, log: i.log });
    return { ...(w.contract ? { contract: w.contract } : {}), usage: w.usage, ...(w.error ? { error: w.error } : {}) };
  };
}
