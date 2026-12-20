// T-53: specialist worker profiles. The lead's plan may name a role per task;
// loading a role loads its profile (agents/<role>/AGENT.md, which extends the
// generic gameplay-programmer prompt) and its extra tools. The research
// (RS-1/RS-2) found that checking work beats adding roles, so profiles stay
// OFF until a live A/B shows one beats the generic worker: BP_ROLES=1 turns
// them on, and with it off the lead and worker prompts are byte-identical to
// before T-53.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { AGENTS_DIR, loadAgent, parseFrontMatter, SPECIALIST_ROLES, type AgentProfile, type SpecialistRole } from "./agents.ts";
import type { Plan } from "./types.ts";

export const GENERIC_ROLE = "gameplay-programmer" as const;
export type WorkerRole = typeof GENERIC_ROLE | SpecialistRole;

/** Env var that turns role profiles on (default off until the live A/B, docs/features/roles.md). */
export const ROLES_FLAG = "BP_ROLES";

export function rolesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ROLES_FLAG] === "1";
}

export function isSpecialist(role: unknown): role is SpecialistRole {
  return typeof role === "string" && (SPECIALIST_ROLES as readonly string[]).includes(role);
}

/**
 * The role a plan's worker runs as: the plan's role when profiles are on and
 * it names a known specialist, else the generic worker (with why, for the log).
 */
export function resolveRole(plan: Pick<Plan, "role">, env: NodeJS.ProcessEnv = process.env): { role: WorkerRole; why: string } {
  if (!plan.role || plan.role === GENERIC_ROLE) return { role: GENERIC_ROLE, why: "plan names no specialist" };
  if (!rolesEnabled(env)) return { role: GENERIC_ROLE, why: `${ROLES_FLAG} is off (plan named ${plan.role})` };
  if (!isSpecialist(plan.role)) return { role: GENERIC_ROLE, why: `unknown role ${JSON.stringify(plan.role)}` };
  return { role: plan.role, why: "plan" };
}

// ---- extra tools -----------------------------------------------------------

/** The asset tools' MCP server (T-52's search, get, import), and their names as the model sees them. */
export const ASSET_SERVER = "assets";
export const ASSET_TOOLS = [`mcp__${ASSET_SERVER}__search`, `mcp__${ASSET_SERVER}__get`, `mcp__${ASSET_SERVER}__import`, `mcp__${ASSET_SERVER}__recolour`] as const;

/** Tool groups a profile can ask for in its front matter (`tools: [assets]`). */
export const TOOL_GROUPS: Record<string, readonly string[]> = { assets: ASSET_TOOLS };

/** The part of T-52's AssetTools the worker uses (server/assets/tools/index.ts). */
export interface WorkerAssetTools {
  search(query: string, filters?: Record<string, unknown>): Promise<unknown>;
  get(id: string): unknown;
  import(id: string, gameDir: string): Promise<{ written: string[] } & Record<string, unknown>>;
  /** UI-8: a recoloured copy of an imported asset (deterministic, no model). */
  recolour?(id: string, gameDir: string, swaps: { from: string; to: string }[]): Promise<{ written: string[] } & Record<string, unknown>>;
}

/**
 * Opens the real catalog lazily: server/assets has its own dependencies
 * (sharp), so the harness only loads it when an asset tool is first called.
 */
export async function openWorkerAssetTools(): Promise<WorkerAssetTools> {
  // A variable specifier keeps the harness typecheck from pulling in
  // server/assets (whose node_modules the harness-test job does not install).
  const spec = new URL("../../assets/tools/index.ts", import.meta.url).href;
  const m = (await import(spec)) as { openAssetTools: (store?: undefined, o?: { model: null }) => Promise<WorkerAssetTools> };
  // Keyword search only (model: null): a Haiku re-rank here would spend
  // outside the harness result's cost, which is how worker spend is metered.
  return m.openAssetTools(undefined, { model: null });
}

const text = (v: unknown, isError = false) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 1) }], ...(isError ? { isError: true } : {}) });

/**
 * The asset tools for one worker copy. Import writes into `copyDir` only
 * (under assets/library/, with the licence record and credit line); the
 * strictest game use applies, so private-only assets are refused.
 */
export function assetServer(copyDir: string, open: () => Promise<WorkerAssetTools> = openWorkerAssetTools): McpSdkServerConfigWithInstance {
  let tools: Promise<WorkerAssetTools> | undefined;
  const get = () => (tools ??= open());
  const guarded = async (f: (t: WorkerAssetTools) => Promise<unknown> | unknown) => {
    try {
      return text(await f(await get()));
    } catch (e) {
      return text({ ok: false, error: (e as Error).message }, true);
    }
  };
  return createSdkMcpServer({
    name: ASSET_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "search",
        "Search the free asset library (Kenney, Quaternius, Poly Haven, ambientCG: CC0 first) for sprites, 3D models, textures, sounds, music and fonts. Use before making or drawing anything. Returns ids, licence class (A remixable, B needs credit), formats and previews.",
        {
          query: z.string().min(1).max(200),
          kind: z.enum(["2d", "3d", "audio", "font", "texture"]).optional(),
          style: z.array(z.string().max(40)).max(8).optional(),
          format: z.array(z.string().max(10)).max(8).optional(),
          limit: z.number().int().min(1).max(50).optional(),
        },
        async (a) => guarded((t) => t.search(a.query, { ...(a.kind ? { kind: a.kind } : {}), ...(a.style ? { style: a.style } : {}), ...(a.format ? { format: a.format } : {}), ...(a.limit ? { limit: a.limit } : {}) })),
      ),
      tool(
        "get",
        "Full card of one library asset: files, formats, licence (SPDX), author, credit line, size or poly count, sprite sheet frames.",
        { id: z.string().min(1).max(200) },
        async (a) => guarded((t) => t.get(a.id) ?? { ok: false, error: `no asset ${a.id}` }),
      ),
      tool(
        "import",
        "Copy a library asset into this game under assets/library/<source>/<pack>/ with Godot import settings and its licence and credit recorded. Returns res:// paths to use in scenes and scripts. Private-only assets are refused.",
        { id: z.string().min(1).max(200) },
        async (a) =>
          guarded(async (t) => {
            const r = await t.import(a.id, copyDir);
            // Absolute paths mean nothing to the worker: give res:// ones.
            return { ...r, written: r.written.map((p) => (p.startsWith(copyDir) ? `res://${p.slice(copyDir.length).replace(/^\/+/, "")}` : p)) };
          }),
      ),
      // UI-8: the party's "change these things" palette remap, done the same way every time.
      tool(
        "recolour",
        "Recolour a library asset you imported: PNG sprites get a palette remap (pixels near each 'from' colour shift to its 'to' colour, shading kept), GLB/glTF models get new material base colours. Writes a copy next to the original with its licence; use the res:// path it returns.",
        { id: z.string().min(1).max(200), swaps: z.array(z.object({ from: z.string().regex(/^#?[0-9a-fA-F]{6}$/), to: z.string().regex(/^#?[0-9a-fA-F]{6}$/) })).min(1).max(6) },
        async (a) =>
          guarded(async (t) => {
            if (!t.recolour) return { ok: false, error: "recolour is not available here" };
            const r = await t.recolour(a.id, copyDir, a.swaps);
            return { ...r, written: r.written.map((p) => (p.startsWith(copyDir) ? `res://${p.slice(copyDir.length).replace(/^\/+/, "")}` : p)) };
          }),
      ),
    ],
  });
}

export interface RoleSetup {
  role: WorkerRole;
  why: string;
  profile: AgentProfile;
  /** MCP tool names this role adds (beyond the self-check tools). */
  tools: string[];
  /** MCP servers those tools come from. */
  servers: Record<string, McpSdkServerConfigWithInstance>;
}

/** What a worker loads for a plan: profile, extra tools and their servers. */
export function roleSetup(
  plan: Pick<Plan, "role">,
  copyDir: string,
  o: { env?: NodeJS.ProcessEnv; assets?: () => Promise<WorkerAssetTools>; dirs?: Parameters<typeof loadAgent>[1] } = {},
): RoleSetup {
  const { role, why } = resolveRole(plan, o.env);
  const profile = loadAgent(role, o.dirs);
  const tools: string[] = [];
  const servers: Record<string, McpSdkServerConfigWithInstance> = {};
  for (const g of profile.tools) {
    const names = TOOL_GROUPS[g];
    if (!names) throw new Error(`${role}: unknown tool group ${g}`);
    tools.push(...names);
    if (g === "assets") servers[ASSET_SERVER] = assetServer(copyDir, o.assets);
  }
  return { role, why, profile, tools, servers };
}

// ---- the lead's role step ----------------------------------------------------

/** One line per specialist from its front matter (`when:`), for the lead's prompt. */
export function roleChoices(dir = AGENTS_DIR): { role: SpecialistRole; when: string }[] {
  return SPECIALIST_ROLES.map((role) => {
    const f = join(dir, role, "AGENT.md");
    const when = existsSync(f) ? parseFrontMatter(readFileSync(f, "utf8")).meta.when : undefined;
    return { role, when: typeof when === "string" ? when : "" };
  });
}

/**
 * The lead's role-assignment block (only with BP_ROLES=1). It also carries the
 * Game Designer folded into the lead (T-53: no separate designer worker).
 */
export function leadRoleBlock(env: NodeJS.ProcessEnv = process.env): string {
  if (!rolesEnabled(env)) return "";
  const lines = roleChoices().map((c) => `- \`${c.role}\`: ${c.when}`);
  return [
    "Role: also return `role`, the worker profile that fits this task best:",
    `- \`${GENERIC_ROLE}\`: anything else (mechanics, tuning, UI, bug fixes). The default: pick a specialist only when the task is clearly theirs.`,
    ...lines,
    "",
    "Design sense (you are also the game designer): name the player's goal the change serves, keep the core loop readable, and prefer one clear change over several small ones.",
  ].join("\n");
}
