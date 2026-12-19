/**
 * The Recipe tab (T-29): how a game was made, frozen at publish time.
 *
 * Built from an allow-list only: GameSoul.md, style-bible.md, plan.json
 * (lanes, tasks, who owns each lane), plan-history/, prompts/, style frames,
 * assets.json (provider, model, license and prompt per asset), the version
 * history and playtest scores. Nothing else in .buildparty/ is ever read
 * (buddy chat, memory, tokens, run logs), and every string that goes out is
 * scrubbed of email addresses and anything shaped like a key or token.
 */
import { isRecipe, type GameStore } from "../../gamestore/src/index.ts";

export interface RecipeLane {
  name: string;
  focus?: string;
  /** Display name of the friend who directs the lane ("Director (AI)" when unowned). */
  owner: string;
  tasks: { title: string; acceptance: string[] }[];
}

export interface RecipeAsset {
  file: string;
  kind?: string;
  provider?: string;
  model?: string;
  license?: string;
  prompt?: string;
}

export interface Recipe {
  version: string;
  gameSoul?: string;
  styleBible?: string;
  lanes: RecipeLane[];
  planRevision?: number;
  /** plan-history/ files: earlier plan revisions, oldest first. */
  planHistory: { name: string; text: string }[];
  /** The game's versions (tags) up to the published one. */
  versions: { version: string; date: string; message: string }[];
  /** Playtest rounds: average fun (1 to 5) and how many friends answered. Notes themselves stay private. */
  playtests: { version: number; fun?: number; answers: number }[];
  /** Style frame file names (served next to the build). */
  styleFrames: string[];
  assets: RecipeAsset[];
  /** Key prompts: prompts/ files plus each generated asset's prompt. */
  prompts: { name: string; text: string }[];
  /** T-38: the engine the game is built with (plan.json, else GameSoul.md; godot for older games). */
  engine: GameEngine;
}

/** T-38: engines a game can be built with (server/engines ENGINE_IDS). */
export type GameEngine = "godot" | "roblox";

/** T-38: "- **Engine:** roblox" in GameSoul.md (or plan.json's engine); godot when neither says. */
export function engineOf(gameSoul: string | undefined, plan?: { engine?: unknown }): GameEngine {
  if (plan?.engine === "roblox" || plan?.engine === "godot") return plan.engine;
  return /^- \*\*Engine:\*\* roblox\s*$/m.test(gameSoul ?? "") ? "roblox" : "godot";
}

/** One playtest version as T-16 stores it (data/playtests/<slug>.json). */
export interface PlaytestVersion {
  n: number;
  tag?: string;
  notes: { fun?: number }[];
}

const HIDDEN = "[hidden]";
const PATTERNS: RegExp[] = [
  // Email addresses.
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  // Provider keys and tokens.
  /\bsk-ant-[A-Za-z0-9_-]{6,}/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bfal[_-]?key[_-]?[A-Za-z0-9:_-]{16,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
/** High-confidence secrets (provider keys, private keys): a publish with one of these in a file is refused. */
const KEY_PATTERNS = PATTERNS.slice(1);

/** The first key-shaped string in a text, if any (not emails: license files carry those). */
export function findKey(text: string): string | undefined {
  for (const p of KEY_PATTERNS) {
    const m = new RegExp(p.source, p.flags.replace("g", "")).exec(text);
    if (m) return m[0];
  }
  return undefined;
}

/** True when the bytes look like text (no NUL in the first 8 KB). */
export function isText(b: Buffer): boolean {
  return !b.subarray(0, 8192).includes(0);
}

/** A recipe file for a download by someone outside the party: text scrubbed, images as they are. */
export function scrubFile(body: Buffer): Buffer {
  return isText(body) ? Buffer.from(scrub(body.toString("utf8"))) : body;
}

/** "api_key = abc", "token: abc", "password=abc": keep the label, hide the value. */
const LABELLED = /\b((?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|secret|token|password|passwd|bearer|authorization))(\s*[:=]\s*|\s+)("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi;
/** Long random-looking strings (party tokens are 43 base64url characters); plain hex (commit ids) and words stay. */
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g;

function looksRandom(s: string): boolean {
  if (/^[0-9a-f]+$/i.test(s)) return false;
  return /[0-9]/.test(s) && /[A-Za-z]/.test(s);
}

/** Hides email addresses, keys and tokens in a piece of text. */
export function scrub(text: string): string {
  let out = text;
  for (const p of PATTERNS) out = out.replace(p, HIDDEN);
  out = out.replace(LABELLED, (_m, label: string, sep: string, value: string) => (value === HIDDEN ? `${label}${sep}${value}` : `${label}${sep}${HIDDEN}`));
  out = out.replace(LONG_TOKEN, (m) => (looksRandom(m) ? HIDDEN : m));
  return out;
}

/** Scrubs every string in a JSON value (keys too). */
export function scrubDeep<T>(v: T): T {
  if (typeof v === "string") return scrub(v) as T;
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[scrub(k)] = scrubDeep(x);
    return out as T;
  }
  return v;
}

const MAX_TEXT = 20_000;
const clip = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n)}\n...` : s);

export interface RecipeSource {
  store: GameStore;
  gameId: string;
  version: string;
  /** Member id to display name, from the parties that made the game. */
  names?: (memberId: string) => string | undefined;
  playtests?: PlaytestVersion[];
}

/** The recipe of a game at a version: allow-listed, then scrubbed. */
export function buildRecipe(s: RecipeSource): Recipe {
  const files = s.store.files(s.gameId, s.version).filter((f) => isRecipe(f));
  const text = (path: string): string | undefined => {
    if (!files.includes(path)) return undefined;
    return clip(s.store.read(s.gameId, path, s.version).toString("utf8"));
  };
  const json = (path: string): any => {
    const t = text(path);
    if (t === undefined) return undefined;
    try {
      return JSON.parse(t);
    } catch {
      return undefined;
    }
  };

  const plan = json(".buildparty/plan.json") as
    | { engine?: unknown; revision?: number; lanes?: { id: string; name: string; focus?: string; ownerId?: string }[]; tasks?: { title?: string; laneId?: string; acceptance?: string[] }[] }
    | undefined;
  const who = (id: string | undefined) => (!id || id === "director" ? "Director (AI)" : (s.names?.(id) ?? "A friend"));
  const lanes: RecipeLane[] = [];
  if (plan && Array.isArray(plan.lanes)) {
    for (const l of plan.lanes.slice(0, 12)) {
      lanes.push({
        name: String(l.name ?? "Lane").slice(0, 120),
        focus: l.focus ? String(l.focus).slice(0, 300) : undefined,
        owner: who(l.ownerId),
        tasks: (plan.tasks ?? [])
          .filter((t) => t.laneId === l.id)
          .slice(0, 40)
          .map((t) => ({ title: String(t.title ?? "").slice(0, 200), acceptance: (t.acceptance ?? []).slice(0, 10).map((a) => String(a).slice(0, 300)) })),
      });
    }
  } else if (plan && Array.isArray(plan.tasks)) {
    lanes.push({ name: "Build", owner: who(undefined), tasks: plan.tasks.slice(0, 40).map((t) => ({ title: String(t.title ?? "").slice(0, 200), acceptance: (t.acceptance ?? []).slice(0, 10).map(String) })) });
  }

  const under = (dir: string) => files.filter((f) => f.startsWith(dir) && f.length > dir.length).sort();
  const planHistory = under(".buildparty/plan-history/")
    .slice(0, 20)
    .map((f) => ({ name: f.slice(".buildparty/plan-history/".length), text: text(f) ?? "" }));
  const promptFiles = under(".buildparty/prompts/")
    .filter((f) => /\.(md|txt|json)$/i.test(f))
    .slice(0, 30)
    .map((f) => ({ name: f.slice(".buildparty/prompts/".length), text: text(f) ?? "" }));

  const manifest = json(".buildparty/assets.json") as { assets?: Record<string, unknown>[] } | undefined;
  const assets: RecipeAsset[] = (manifest?.assets ?? []).slice(0, 200).map((a) => ({
    file: String(a.file ?? ""),
    kind: a.kind === undefined ? undefined : String(a.kind),
    provider: a.provider === undefined ? undefined : String(a.provider),
    model: a.model === undefined ? undefined : String(a.model),
    license: a.license === undefined ? undefined : String(a.license),
    prompt: a.prompt === undefined ? undefined : String(a.prompt).slice(0, 1000),
  }));
  const prompts = [...promptFiles, ...assets.filter((a) => a.prompt).slice(0, 30).map((a) => ({ name: a.file, text: a.prompt! }))];

  const styleFrames = under(".buildparty/style-frames/")
    .map((f) => f.slice(".buildparty/style-frames/".length))
    .filter((f) => /^[A-Za-z0-9._-]+\.png$/.test(f) && !f.startsWith("."));

  // Versions up to (and including) the published one.
  const all = s.store.listVersions(s.gameId);
  const upto = all.findIndex((v) => v.version === s.version);
  const versions = (upto >= 0 ? all.slice(0, upto + 1) : all).map((v) => ({ version: v.version, date: v.date, message: v.message.slice(0, 200) }));

  const playtests = (s.playtests ?? []).map((v) => {
    const scores = v.notes.map((n) => n.fun).filter((f): f is number => typeof f === "number");
    const fun = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : undefined;
    return { version: v.n, fun, answers: v.notes.length };
  });

  return scrubDeep({
    version: s.version,
    gameSoul: text(".buildparty/GameSoul.md"),
    styleBible: text(".buildparty/style-bible.md"),
    lanes,
    planRevision: typeof plan?.revision === "number" ? plan.revision : undefined,
    planHistory,
    versions,
    playtests,
    styleFrames,
    assets,
    prompts,
    engine: engineOf(text(".buildparty/GameSoul.md"), plan),
  });
}

/** "- **Genre:** Platformer" in GameSoul.md, when present. */
export function genreOf(gameSoul: string | undefined): string | undefined {
  const m = /\*\*Genre:\*\*\s*([^\n]+)/.exec(gameSoul ?? "");
  const g = m?.[1]?.trim().replace(/[.*_`]+$/g, "").trim();
  return g ? g.slice(0, 40) : undefined;
}

/** "**Pitch:** ..." in GameSoul.md, when present. */
export function pitchOf(gameSoul: string | undefined): string | undefined {
  const m = /\*\*Pitch:\*\*\s*([^\n]+)/.exec(gameSoul ?? "");
  return m?.[1]?.trim().slice(0, 160) || undefined;
}

/** The "# Name" heading of GameSoul.md. */
export function nameOf(gameSoul: string | undefined): string | undefined {
  const m = /^#\s+(.+)$/m.exec(gameSoul ?? "");
  return m?.[1]?.trim().slice(0, 80) || undefined;
}

/** UI-6: fewer fun ratings than this and a game shows no "% loved" (one friend's 5 is not 100% loved). */
export const LOVED_MIN_RATINGS = 5;

/** UI-6: percent of fun ratings that are 4 or 5, with the number of ratings; `loved` only from LOVED_MIN_RATINGS up. */
export function lovedScore(playtests: PlaytestVersion[] | undefined): { loved?: number; ratings: number } {
  const s = (playtests ?? []).flatMap((v) => v.notes.map((n) => n.fun)).filter((f): f is number => typeof f === "number");
  if (s.length < LOVED_MIN_RATINGS) return { ratings: s.length };
  return { loved: Math.round((s.filter((f) => f >= 4).length / s.length) * 100), ratings: s.length };
}

/** Average fun over every playtest answer, one decimal. */
export function funScore(playtests: PlaytestVersion[] | undefined): number | undefined {
  const s = (playtests ?? []).flatMap((v) => v.notes.map((n) => n.fun)).filter((f): f is number => typeof f === "number");
  return s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : undefined;
}
