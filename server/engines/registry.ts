// Which adapter a game uses (T-34). A game says its engine in
// .buildparty/plan.json ("engine") and GameSoul.md ("- **Engine:** godot");
// a game made before T-34 has neither and is a Godot game.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { godotEngine, type GodotAdapterOptions } from "./godot/adapter.ts";
import { robloxEngine } from "./roblox/adapter.ts";
import { DEFAULT_ENGINE, ENGINE_IDS, type EngineAdapter, type EngineId } from "./types.ts";

export interface EngineOptions {
  /** Godot: the binary (default GODOT, then BP_GODOT). */
  godot?: GodotAdapterOptions["godot"];
  /** Roblox: the tools folder (default BP_ROBLOX_BIN, then tools/roblox/install.sh's cache). */
  robloxBin?: string;
  repoRoot?: string;
}

const ADAPTERS: Partial<Record<EngineId, (o: EngineOptions) => EngineAdapter>> = {
  godot: (o) => godotEngine(o),
  roblox: (o) => robloxEngine({ bin: o.robloxBin, repoRoot: o.repoRoot }),
};

export function isEngineId(v: unknown): v is EngineId {
  return typeof v === "string" && (ENGINE_IDS as readonly string[]).includes(v);
}

/** The engines this build of BuildParty has an adapter for. */
export function registeredEngines(): EngineId[] {
  return ENGINE_IDS.filter((id) => ADAPTERS[id]);
}

/** The adapter for an engine. Throws for an engine with no adapter yet. */
export function getEngine(id: EngineId = DEFAULT_ENGINE, o: EngineOptions = {}): EngineAdapter {
  const make = ADAPTERS[id];
  if (!make) throw new Error(`no engine adapter for ${id} yet (registered: ${registeredEngines().join(", ")})`);
  return make(o);
}

/** A plan's or GameSoul's engine: the field when present and known, else Godot (files from before T-34). */
export function engineOf(doc: { engine?: unknown } | undefined | null): EngineId {
  const e = doc?.engine;
  if (e === undefined || e === null || e === "") return DEFAULT_ENGINE;
  if (!isEngineId(e)) throw new Error(`unknown engine ${JSON.stringify(e)} (known: ${ENGINE_IDS.join(", ")})`);
  return e;
}

const SOUL_ENGINE = /^- \*\*Engine:\*\* ([a-z0-9-]+)\s*$/m;

/** The engine of the game in gameDir, from .buildparty/plan.json, then GameSoul.md; Godot when neither says. */
export function gameEngine(gameDir: string): EngineId {
  const plan = join(gameDir, ".buildparty/plan.json");
  if (existsSync(plan)) {
    let p: { engine?: unknown } | undefined;
    try {
      p = JSON.parse(readFileSync(plan, "utf8")) as { engine?: unknown };
    } catch {
      /* an unreadable plan says nothing about the engine */
    }
    // An unknown engine is an error, never a silent Godot.
    if (p && typeof p === "object" && "engine" in p) return engineOf(p);
  }
  for (const f of [".buildparty/GameSoul.md", "GameSoul.md"]) {
    const p = join(gameDir, f);
    if (!existsSync(p)) continue;
    const m = SOUL_ENGINE.exec(readFileSync(p, "utf8"));
    if (m) return engineOf({ engine: m[1] });
  }
  return DEFAULT_ENGINE;
}

/** The adapter for the game in gameDir. */
export function engineFor(gameDir: string, o: EngineOptions = {}): EngineAdapter {
  return getEngine(gameEngine(gameDir), o);
}
