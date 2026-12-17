// The Director's built-in judgment, used when no model is set, when the spend
// cap is reached, or when a model answer fails validation: cluster pitches by
// genre, name overlaps and conflicts in one line each, merge into 2 or 3
// cards, and offer pitches for a vibe. Deterministic, so CI can replay it.
import { VIBES } from "../../../flow/src/engine.ts";
import { detectGenre, genreById, type Genre } from "../../../flow/src/kits.ts";
import { toneOfText } from "./soul.ts";
import { cardSafe, clip, LINE_MAX, lowerFirst, names, TITLE_MAX } from "./text.ts";

export interface PitchIn {
  id: string;
  author: string;
  title: string;
  oneLine: string;
}

export interface Note {
  kind: "overlap" | "conflict";
  text: string;
  cardIds: string[];
}

export interface MergedOut {
  title: string;
  oneLine: string;
  parentIds: string[];
}

export interface MergePlan {
  notes: Note[];
  merged: MergedOut[];
}

export interface PitchOut {
  title: string;
  oneLine: string;
}

export const MAX_MERGED = 3;
export const MAX_NOTES = 4;

const TONE_WORD: Record<string, string> = { calm: "cozy", tense: "tense", chaotic: "chaos", playful: "playful" };

function textOf(p: PitchIn): string {
  return `${p.title}. ${p.oneLine}`;
}

function genreOf(p: PitchIn): Genre | undefined {
  return detectGenre(textOf(p));
}

/** What a pitch "wants" in two words or so: its tone word, else its genre. */
export function wantOf(p: PitchIn): string {
  const t = textOf(p).toLowerCase();
  if (/\bpvp|versus|raids?\b/.test(t)) return "PvP";
  const tone = toneOfText(t);
  if (tone) return TONE_WORD[tone];
  const g = genreOf(p);
  return g ? lowerFirst(g.label.split(" (")[0]) : lowerFirst(clip(p.title, 40));
}

/** Pitches grouped by detected genre, biggest group first, then board order. */
export function cluster(pitches: PitchIn[]): PitchIn[][] {
  const groups = new Map<string, PitchIn[]>();
  for (const p of pitches) {
    const key = genreOf(p)?.id ?? `own:${p.id}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

/** One line per overlap (same genre or want) or conflict (different wants), at most MAX_NOTES. */
export function notesFor(pitches: PitchIn[]): Note[] {
  const notes: Note[] = [];
  for (const group of cluster(pitches)) {
    if (group.length < 2) continue;
    const g = genreOf(group[0]);
    const what = g ? lowerFirst(g.label.split(" (")[0]) : wantOf(group[0]);
    notes.push({
      kind: "overlap",
      text: clip(`${names(group.map((p) => p.author))} both want ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}: that is the shared base.`, LINE_MAX),
      cardIds: group.map((p) => p.id),
    });
  }
  for (let i = 0; i < pitches.length; i++) {
    for (let j = i + 1; j < pitches.length; j++) {
      const a = pitches[i];
      const b = pitches[j];
      const wa = wantOf(a);
      const wb = wantOf(b);
      if (wa === wb) continue;
      notes.push({
        kind: "conflict",
        text: clip(`${a.author} wants ${wa}, ${b.author} wants ${wb}: ${wa} base with ${wb} moments?`, LINE_MAX),
        cardIds: [a.id, b.id],
      });
    }
  }
  return notes.slice(0, MAX_NOTES);
}

/**
 * 2 or 3 merged cards, each built on a different base pitch (the first of
 * each genre cluster, then the rest in board order) with every other pitch
 * folded in, so each card has every pitch as a parent.
 */
export function mergeHeuristic(pitches: PitchIn[]): MergePlan {
  if (pitches.length < 2) return { notes: [], merged: [] };
  const clusters = cluster(pitches);
  const bases: PitchIn[] = [];
  for (const c of clusters) if (bases.length < MAX_MERGED) bases.push(c[0]);
  for (const p of pitches) if (bases.length < MAX_MERGED && !bases.includes(p)) bases.push(p);
  const merged = bases.map((base) => {
    const others = pitches.filter((p) => p !== base);
    const extra = others.map((o) => `${lowerFirst(clip(o.title, 60))} (${o.author})`);
    return {
      title: clip(`${base.title} plus ${others.length === 1 ? clip(others[0].title, 60) : "friends"}`, TITLE_MAX),
      oneLine: clip(`${base.oneLine.replace(/[.!]?$/, ".")} Folds in ${names(extra)}.`, LINE_MAX),
      parentIds: [base.id, ...others.map((o) => o.id)],
    };
  });
  return { notes: notesFor(pitches), merged };
}

/**
 * Checks a model's merge plan against the Board rules and guardrails. Returns
 * null (use the heuristic) unless there are 2 or 3 valid merged cards.
 */
export function validatePlan(plan: unknown, pitchIds: string[]): MergePlan | null {
  if (!plan || typeof plan !== "object") return null;
  const p = plan as { notes?: unknown; merged?: unknown };
  const ids = new Set(pitchIds);
  const merged: MergedOut[] = [];
  for (const m of Array.isArray(p.merged) ? p.merged : []) {
    const title = cardSafe(m?.title, TITLE_MAX);
    const line = cardSafe(m?.oneLine, LINE_MAX);
    const parents: unknown[] = Array.isArray(m?.parentIds) ? m.parentIds : [];
    const parentIds = [...new Set(parents.filter((x): x is string => typeof x === "string" && ids.has(x)))];
    if (!title || !line || parentIds.length < 2 || parentIds.length !== parents.length) continue;
    if (merged.some((x) => x.title === title)) continue;
    merged.push({ title, oneLine: line, parentIds });
  }
  if (merged.length < 2) return null;
  const notes: Note[] = [];
  for (const n of Array.isArray(p.notes) ? p.notes : []) {
    const text = cardSafe(n?.text, LINE_MAX);
    if (!text) continue;
    const cardIds: string[] = (Array.isArray(n?.cardIds) ? n.cardIds : []).filter((x: unknown): x is string => typeof x === "string" && ids.has(x));
    notes.push({ kind: n?.kind === "overlap" ? "overlap" : "conflict", text, cardIds });
  }
  return { notes: notes.slice(0, MAX_NOTES), merged: merged.slice(0, MAX_MERGED) };
}

// ------------------------------------------------------------------ inspire

/** The 4 vibe chips are T-06's stuck-player vibes (server/flow), not a copy. */
export const VIBE_CHIPS = VIBES.map((v) => ({ id: v.id, title: v.label.split(":")[0], oneLine: v.label }));

const MORE_PITCHES: Record<string, PitchOut[]> = {
  cozy: [
    { title: "Lantern Keepers", oneLine: "Wander a foggy little marsh relighting lanterns so lost fireflies can find their way home." },
    { title: "Tide Pool Friends", oneLine: "Explore a calm beach at low tide, finding shy sea creatures and the shells they lost." },
  ],
  skill: [
    { title: "Rooftop Courier", oneLine: "Dash and wall-jump across rooftops to deliver parcels before the clock runs out." },
    { title: "Gravity Flip", oneLine: "A tiny robot flips gravity to cross short spike-filled rooms, retrying in a blink." },
  ],
  story: [
    { title: "The Last Ferry", oneLine: "Talk with odd passengers on a night ferry; who you help decides where it docks." },
    { title: "Lighthouse Letters", oneLine: "Deliver letters around a tiny island and learn each villager's secret along the way." },
  ],
  silly: [
    { title: "Kitchen Chaos", oneLine: "Hold out in a kitchen as angry utensils swarm you, grabbing silly power-ups as you go." },
    { title: "Goose Rush", oneLine: "Survive five minutes in a park as an ever-growing flock of honking geese chases you." },
  ],
};

/** Three pitch cards for a vibe: T-06's own pitch for it plus two more. */
export function inspirePitches(vibeId: string): PitchOut[] {
  const vibe = VIBES.find((v) => v.id === vibeId) ?? VIBES[0];
  const genre = genreById(vibe.genre);
  const first = { title: clip(`${genre ? genre.label.split(" (")[0] : "Small"} pick`, TITLE_MAX), oneLine: vibe.pitch };
  return [first, ...(MORE_PITCHES[vibe.id] ?? MORE_PITCHES.skill)];
}

/** A model's 3 pitches, checked; null falls back to inspirePitches. */
export function validatePitches(list: unknown): PitchOut[] | null {
  if (!Array.isArray(list)) return null;
  const out: PitchOut[] = [];
  for (const p of list) {
    const title = cardSafe(p?.title, TITLE_MAX);
    const line = cardSafe(p?.oneLine, LINE_MAX);
    if (title && line && line.length >= 8 && !out.some((o) => o.title === title)) out.push({ title, oneLine: line });
  }
  return out.length >= 3 ? out.slice(0, 3) : null;
}

/** The leader's base plus accepted suggestions, as one merged card. */
export function foldInHeuristic(base: PitchIn, accepted: PitchIn[]): PitchOut {
  if (!accepted.length) return { title: clip(`${base.title}, the group cut`, TITLE_MAX), oneLine: clip(base.oneLine, LINE_MAX) };
  const extra = accepted.map((a) => lowerFirst(clip(a.oneLine.replace(/[.!]$/, ""), 80)));
  return {
    title: clip(`${base.title}, the group cut`, TITLE_MAX),
    oneLine: clip(`${base.oneLine.replace(/[.!]?$/, ".")} With ${names(extra)}.`, LINE_MAX),
  };
}

/**
 * T-32b solo mode: two built-in counter-pitches for a party of one, so the
 * Director can play the "other friends". Each keeps the friend's genre (so it
 * fits the same kit) and changes one thing: who you play, or the goal.
 */
export function counterPitches(base: PitchIn): PitchOut[] {
  const line = base.oneLine.replace(/[.!?]+$/, "").trim();
  // "A cozy game where you grow mushrooms" -> "grow mushrooms": what the player does.
  const act = /\bwhere you (.+)$/i.exec(line)?.[1] ?? /\byou (.+)$/i.exec(line)?.[1];
  const short = clip(base.title, 60);
  const flip = act
    ? `Flip it: you play the other side, out to stop a rival who tries to ${clip(act, 140)}.`
    : `Flip it: you play the other side of "${short}", out to stop a rival before they win.`;
  const race = act
    ? `Race it: ${clip(act, 140)} in one small map with 3 minutes on the clock, and beat your best score each run.`
    : `Race it: "${short}" in one small map with 3 minutes on the clock, and beat your best score each run.`;
  return [
    { title: clip(`${short}: the other side`, TITLE_MAX), oneLine: clip(flip, LINE_MAX) },
    { title: clip(`${short}: against the clock`, TITLE_MAX), oneLine: clip(race, LINE_MAX) },
  ];
}

/** A model's 2 counter-pitches, checked (original, not the friend's own words); null falls back to counterPitches. */
export function validateCounters(list: unknown, base: PitchIn): PitchOut[] | null {
  if (!Array.isArray(list)) return null;
  const out: PitchOut[] = [];
  for (const p of list) {
    const title = cardSafe(p?.title, TITLE_MAX);
    const line = cardSafe(p?.oneLine, LINE_MAX);
    if (!title || !line || line.length < 8) continue;
    if (title.toLowerCase() === base.title.toLowerCase() || line.toLowerCase() === base.oneLine.toLowerCase()) continue;
    if (!out.some((o) => o.title === title)) out.push({ title, oneLine: line });
  }
  return out.length >= 2 ? out.slice(0, 2) : null;
}
