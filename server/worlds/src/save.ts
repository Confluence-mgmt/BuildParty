/**
 * The world save envelope written by the Godot side
 * (games/_shared/persist/persist.gd). The app server never changes a save's
 * state; it checks the envelope, indexes it and hands it back to the game.
 */
import { createHash } from "node:crypto";

export const FORMAT = "buildparty-world";
export const SCHEMA = 1;
export const REASONS = ["autosave", "last-leave", "stop", "request", "manual", "restore"] as const;
export type SaveReason = (typeof REASONS)[number];

export interface Envelope {
  format: typeof FORMAT;
  schema: number;
  state_version: number;
  game_version: string;
  reason: SaveReason;
  /** Unix seconds. */
  saved_at: number;
  /** JSON.from_native(state): Godot's typed JSON encoding. */
  state: unknown;
}

export type ParseResult = { ok: true; envelope: Envelope; stateHash: string } | { ok: false; error: string };

/** Checks a save file's text. Does not look inside `state` beyond hashing it. */
export function parseSave(text: string): ParseResult {
  let env: unknown;
  try {
    env = JSON.parse(text);
  } catch {
    return { ok: false, error: "not JSON" };
  }
  if (!env || typeof env !== "object" || Array.isArray(env)) return { ok: false, error: "not a JSON object" };
  const e = env as Record<string, unknown>;
  if (e.format !== FORMAT) return { ok: false, error: "not a BuildParty world save" };
  if (e.schema !== SCHEMA) return { ok: false, error: `unknown save schema ${String(e.schema)}` };
  if (!Number.isInteger(e.state_version) || (e.state_version as number) < 1) return { ok: false, error: "bad state_version" };
  if (typeof e.game_version !== "string") return { ok: false, error: "bad game_version" };
  if (typeof e.saved_at !== "number" || !Number.isFinite(e.saved_at)) return { ok: false, error: "bad saved_at" };
  if (!(REASONS as readonly unknown[]).includes(e.reason)) return { ok: false, error: "bad reason" };
  if (!("state" in e)) return { ok: false, error: "no state" };
  const stateHash = createHash("sha256").update(JSON.stringify(e.state)).digest("hex");
  return { ok: true, envelope: e as unknown as Envelope, stateHash };
}

/**
 * Decodes Godot's JSON.from_native encoding into plain JS (tests and tools):
 * "i:6" -> 6, "s:x" -> "x", "f:1.0" -> 1, Dictionary -> object (keys as
 * strings), Array -> array, other types -> {type, args}.
 */
export function decodeNative(v: unknown): unknown {
  if (typeof v === "string") {
    const tag = v.slice(0, 2);
    const rest = v.slice(2);
    if (tag === "s:" || tag === "n:" || tag === "p:") return rest;
    if (tag === "i:" || tag === "f:") return Number(rest);
    return v;
  }
  if (Array.isArray(v)) return v.map(decodeNative);
  if (v && typeof v === "object") {
    const o = v as { type?: string; args?: unknown[] };
    if (o.type === "Dictionary" && Array.isArray(o.args)) {
      const out: Record<string, unknown> = {};
      for (let i = 0; i + 1 < o.args.length; i += 2) out[String(decodeNative(o.args[i]))] = decodeNative(o.args[i + 1]);
      return out;
    }
    if (o.type === "Array" && Array.isArray(o.args)) return o.args.map(decodeNative);
    return { type: o.type, args: Array.isArray(o.args) ? o.args.map(decodeNative) : o.args };
  }
  return v;
}

/** Encodes plain JS into Godot's JSON.from_native form (ints stay ints when Number.isInteger). */
export function encodeNative(v: unknown): unknown {
  if (typeof v === "string") return `s:${v}`;
  if (typeof v === "number") return Number.isInteger(v) ? `i:${v}` : `f:${v}`;
  if (typeof v === "boolean" || v === null) return v;
  if (Array.isArray(v)) return v.map(encodeNative);
  if (v && typeof v === "object") {
    const args: unknown[] = [];
    for (const [k, val] of Object.entries(v)) args.push(`s:${k}`, encodeNative(val));
    return { type: "Dictionary", args };
  }
  throw new Error(`cannot encode ${typeof v}`);
}

/** A save envelope as text, for tests and seeding (the game writes real ones). */
export function makeSave(state: Record<string, unknown>, opts: { stateVersion?: number; gameVersion?: string; reason?: SaveReason; savedAt?: number } = {}): string {
  const env: Envelope = {
    format: FORMAT,
    schema: SCHEMA,
    state_version: opts.stateVersion ?? 1,
    game_version: opts.gameVersion ?? "",
    reason: opts.reason ?? "manual",
    saved_at: opts.savedAt ?? Math.floor(Date.now() / 1000),
    state: encodeNative(state),
  };
  return JSON.stringify(env);
}
