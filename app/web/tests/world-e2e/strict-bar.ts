/**
 * T-96: the stricter party-run bar (coordinator audit, Dec 19). "Pass" used to
 * mean "something passed the AI gates and shipped"; now each request must
 * change what it asked for (measured in the live world, not judged), the game
 * must keep the friends' pitch, and the buddy must word its own ask-back.
 * Pure functions; the world e2e feeds them probe measurements.
 */

/** What the probe measured at one moment (server world, plus one client's screen for colours). */
export interface Measure {
  /** Ana's hero: top speed while her input is held (px/s or m/s). */
  heroSpeed: number;
  /** Her hero's top upward speed after a jump (0 where there is no jump). */
  heroJump: number;
  /** Mean speed of the moving non-hero bodies (critters, enemies). */
  othersSpeed: number;
  /** Her hero's on-screen size: largest sprite dimension times its scale. */
  heroSize: number;
  /** Nodes in the world by name/script token ("coin": 9). */
  census: Record<string, number>;
  /** Share of the screen in each hue bucket (saturated pixels only). */
  hues: Record<string, number>;
}

export type Expect =
  | { hero: "faster" | "slower" | "higher-jump" | "bigger" }
  | { others: "faster" | "slower" }
  /** A regex (case-insensitive) over census tokens: more matching nodes than before. */
  | { adds: string }
  | { colour: Hue };

export type Hue = "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "purple" | "pink";

/** How much a measured value must move [guess, picked so a real change clears it and noise does not]. */
export const MIN_CHANGE = { speed: 0.15, jump: 0.1, size: 0.3, hueShare: 0.1 };

export function effectOk(e: Expect, before: Measure, after: Measure): { ok: boolean; saw: string } {
  const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);
  if ("hero" in e) {
    const [k, need] = e.hero === "higher-jump" ? (["heroJump", MIN_CHANGE.jump] as const) : e.hero === "bigger" ? (["heroSize", MIN_CHANGE.size] as const) : (["heroSpeed", MIN_CHANGE.speed] as const);
    const r = ratio(after[k], before[k]);
    const ok = before[k] > 0 && (e.hero === "slower" ? r <= 1 - need : r >= 1 + need);
    return { ok, saw: `${k} ${before[k].toFixed(1)} -> ${after[k].toFixed(1)}` };
  }
  if ("others" in e) {
    const r = ratio(after.othersSpeed, before.othersSpeed);
    const ok = before.othersSpeed > 0 && (e.others === "slower" ? r <= 1 - MIN_CHANGE.speed : r >= 1 + MIN_CHANGE.speed);
    return { ok, saw: `othersSpeed ${before.othersSpeed.toFixed(1)} -> ${after.othersSpeed.toFixed(1)}` };
  }
  if ("adds" in e) {
    const re = new RegExp(e.adds, "i");
    const count = (m: Measure) => Object.entries(m.census).reduce((a, [k, n]) => a + (re.test(k) ? n : 0), 0);
    return { ok: count(after) > count(before), saw: `/${e.adds}/ nodes ${count(before)} -> ${count(after)}` };
  }
  const b = before.hues[e.colour] ?? 0;
  const a = after.hues[e.colour] ?? 0;
  const top = (m: Measure) => Object.entries(m.hues).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(", ") || "no colour read";
  return { ok: a - b >= MIN_CHANGE.hueShare, saw: `${e.colour} share ${b.toFixed(2)} -> ${a.toFixed(2)} (screen before: ${top(before)}; after: ${top(after)})` };
}

const BUCKETS: [Hue, number][] = [["red", 15], ["orange", 40], ["yellow", 65], ["green", 170], ["cyan", 200], ["blue", 255], ["purple", 320], ["pink", 345], ["red", 360]];

/** Share of the pixels in each hue bucket; greys and near-black pixels count in no bucket. */
export function hueShare(px: [number, number, number][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [r, g, b] of px) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const v = max / 255;
    const s = max ? (max - min) / max : 0;
    // T-96 strict run 4: a "dark blue" ground read as no colour at v < 0.15; only near-black is out now.
    if (s < 0.35 || v < 0.06) continue;
    const d = max - min;
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    const name = BUCKETS.find(([, top]) => h < top)![0];
    out[name] = (out[name] ?? 0) + 1;
  }
  for (const k of Object.keys(out)) out[k] = out[k]! / (px.length || 1);
  return out;
}

const STOP = new Set(["with", "where", "that", "this", "from", "your", "their", "together", "game", "games", "friends", "around", "over", "into", "keeps", "while", "each", "other"]);
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((w) => w.replace(/(ing|es|s)$/, "")).filter((w) => w.length >= 4 && !STOP.has(w)));

/**
 * The game must be the friends' game: its name and pitch share at least two
 * content words with what they pitched (a canned title such as the fake
 * Director's "Moonlit Garden Run Plus Friends" shares none).
 */
export function pitchKept(soul: { name: string; pitch: string }, pitches: string[]): { ok: boolean; shared: string[]; canned?: string } {
  const theirs = new Set(pitches.flatMap((p) => [...words(p)]));
  const shared = [...words(`${soul.name} ${soul.pitch}`)].filter((w) => theirs.has(w));
  const canned = CANNED_TITLES.find((t) => soul.name.toLowerCase().includes(t.toLowerCase()));
  return { ok: shared.length >= 2 && !canned, shared, ...(canned ? { canned } : {}) };
}

/**
 * Titles that come from a scripted model, never from the friends: the fake
 * buddy's pitch card (server/agents/buddy/src/fake.ts) names every game
 * "Moonlit Garden Run"; the merged card adds "Plus Friends".
 */
export const CANNED_TITLES = ["Moonlit Garden Run"];

/** The call-out router's built-in ask-back (src/callouts: no model wording). */
export function builtInAskBack(text: string): boolean {
  // The chat line may carry the buddy's name before it.
  return /(^|\s)Send ".*" to the studio\?$/.test(text.trim());
}
