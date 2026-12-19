// T-54b: the worker's self-check tools as Agent SDK in-process MCP tools
// (createSdkMcpServer), and the Stop hook that refuses a finish until the
// worker's own check is clean and its demo passes (Claude Code's Stop hook
// "decision: block", the documented way to make an agent keep working).
// The tools themselves are src/selfcheck.ts; this file only adapts them.
import { readFileSync, statSync } from "node:fs";
import { createSdkMcpServer, tool, type HookCallbackMatcher, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { SelfCheck } from "./selfcheck.ts";

export const TOOL_SERVER = "bp";
/** The tools' names as the model sees them (mcp__<server>__<tool>); the worker guard allows exactly these. */
export const SELF_CHECK_TOOLS = [`mcp__${TOOL_SERVER}__check`, `mcp__${TOOL_SERVER}__run_demo`, `mcp__${TOOL_SERVER}__screenshot`] as const;
/** Refused finishes per attempt before the harness takes over (it then records the attempt as self_check_failed). */
export const MAX_FINISH_REFUSALS = 3;
/** Images one tool result carries at most, and their size cap. */
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 1_500_000;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** A tool result: the JSON shape as text, then the frames as images (paths dropped: the worker cannot read the tool folder). */
export function toolResult(shape: Record<string, unknown>, images: string[] = []): { content: Content[]; isError?: boolean } {
  const content: Content[] = [{ type: "text", text: JSON.stringify(shape, null, 1) }];
  for (const p of images.slice(0, MAX_IMAGES)) {
    try {
      if (statSync(p).size > MAX_IMAGE_BYTES) continue;
      content.push({ type: "image", data: readFileSync(p).toString("base64"), mimeType: "image/png" });
    } catch {
      /* a frame that went away is just not shown */
    }
  }
  return { content };
}

const Input = z.object({
  t_ms: z.number().int().min(0).max(30_000),
  action: z.string().regex(/^[A-Za-z0-9_./ -]{1,64}$/),
  pressed: z.boolean(),
});

/** The shapes the tools return to the model (also what the dry tests check). */
export async function callTool(sc: SelfCheck, name: "check" | "run_demo" | "screenshot", args: Record<string, unknown> = {}) {
  if (name === "check") {
    const r = await sc.check();
    return toolResult({ ok: r.ok, errors: r.errors, steps: r.steps, calls: r.calls });
  }
  if (name === "run_demo") {
    const r = await sc.runDemo(args.on === "base" ? "base" : "copy");
    const { frames, ...rest } = r;
    return toolResult({ ...rest, frames: frames.length }, frames);
  }
  const inputs = z.array(Input).max(100).safeParse(args.inputs ?? []);
  if (!inputs.success) return toolResult({ ok: false, error: `inputs: ${inputs.error.issues[0]?.message}` });
  const r = await sc.screenshot(Number(args.t_ms ?? 0), inputs.data);
  const { path, ...rest } = r;
  return toolResult(rest, path ? [path] : []);
}

export function selfCheckServer(sc: SelfCheck): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: TOOL_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "check",
        "Import and load the whole game headless (the build gate's quick check): returns ok and the error lines (parse errors, missing resources, broken scenes). Run it after every edit batch; you cannot finish until it is clean on your latest files.",
        {},
        async () => callTool(sc, "check"),
      ),
      tool(
        "run_demo",
        "Replay your input demo (.buildparty/demos/<task id>.json) exactly as the playtest gate does: each expectation's measured value against the expected one, pass or fail, and the marked frames as images. on: \"base\" replays it on the game before your change; it must FAIL there (else it proves nothing). You cannot finish until it passes on your latest files.",
        { on: z.enum(["copy", "base"]).optional() },
        async (a) => callTool(sc, "run_demo", a),
      ),
      tool(
        "screenshot",
        "One frame of the running game at t_ms of play time (after any start menu), optionally after timed inputs (actions from the input map). Returns the image and likelyBlank (almost one colour: nothing rendered).",
        { t_ms: z.number().int().min(0).max(29_900), inputs: z.array(Input).max(100).optional() },
        async (a) => callTool(sc, "screenshot", a),
      ),
    ],
  });
}

/**
 * The Stop hook: while the self-check says no, the finish goes back to the
 * worker with the reason, at most MAX_FINISH_REFUSALS times (and not once the
 * tool calls are used up, since nothing could change); after that the harness
 * decides (self_check_failed, a repair round).
 */
export function finishGuard(sc: SelfCheck, log: (l: string) => void = () => {}, max = MAX_FINISH_REFUSALS): { hooks: HookCallbackMatcher[]; refusals: () => number } {
  let refused = 0;
  const hooks: HookCallbackMatcher[] = [
    {
      hooks: [
        async (h) => {
          if (h.hook_event_name !== "Stop") return {};
          const why = sc.finishBlock();
          if (!why || refused >= max || sc.exhausted) return {};
          refused++;
          log(`[harness] finish refused (${refused}/${max}): ${why.split("\n")[0]}`);
          return { decision: "block", reason: `You cannot finish yet. ${why}` };
        },
      ],
    },
  ];
  return { hooks, refusals: () => refused };
}
