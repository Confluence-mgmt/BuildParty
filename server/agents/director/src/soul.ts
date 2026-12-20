// The group's GameSoul.md, written with T-06's writer (server/flow), not a fork.
// The Director turns the winning card plus accepted add-ons into the answers
// the solo question flow would have collected, then calls the flow's
// buildOutputs (draft, IP scrub, optional Opus polish, schema check) and
// writeOutputs. Guardrails: at most 3 mechanics, the T-06 IP guard, and a
// scope check against the kit list (trimCreep parks what won't fit; the genre
// must map to a kit in KITS).
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { AUDIO, TONES, VIBES, type FlowState, type StepId, type AnswerValue } from "../../../flow/src/engine.ts";
import { findCreep, findIp, oneLine, trimCreep } from "../../../flow/src/guard.ts";
import { DEFAULT_GENRE, detectGenre, genreById, kitFor, type Genre } from "../../../flow/src/kits.ts";
import type { FlowModel } from "../../../flow/src/model.ts";
import { buildOutputs, writeOutputs } from "../../../flow/src/outputs.ts";
import { validateGameDir } from "../../../flow/src/schema.ts";
import { nearestStyle } from "../../../flow/src/style.ts";
import type { FlowOutputs } from "../../../flow/src/types.ts";
import type { Card } from "./types.ts";
import { foldInHeuristic, type PitchIn } from "./merge.ts";
import { clip } from "./text.ts";

const pitchIn = (c: Card): PitchIn => ({ id: c.id, author: c.authorId, title: c.title, oneLine: c.oneLine });

export const MAX_MECHANICS = 3;

/** In a party, "with friends" is not scope creep to apologise for: it is the live world (M3). */
const PARTY_LATER: Record<string, string> = {
  "Multiplayer (comes with the party layer in M2)": "Play it together online (the live world, M3)",
};

export interface SoulInput {
  /** The winning card (pitch or merged). */
  winner: Card;
  /** Cards the winner merges or the leader accepted: used for genre and mechanics. */
  addOns: Card[];
  /** Leader mode: the leader's base pitch (the merged winner's first parent). */
  base?: Card;
  /** T-96: every friend's own pitch card (the genre majority counts these, not only the winner's parents). */
  friends?: Card[];
  /** Inspire mode: the vibe the group picked. */
  vibeId?: string;
  /** Folder that holds game folders (the repo's games/ in production). */
  gamesRoot: string;
  /** T-06 brief model (Opus) to polish the brief; undefined keeps the flow's own draft. */
  briefModel?: FlowModel;
  /** T-30: write into this existing game folder (a remix) instead of a new slug from the title. */
  slug?: string;
  /** T-30: the original's genre line and mechanics, kept unless the group's changes replace them. */
  remix?: { genre?: string; mechanics: string[] };
}

export interface SoulOutput {
  slug: string;
  gameDir: string;
  files: string[];
  outputs: FlowOutputs;
  state: FlowState;
}

const TONE_WORDS: [RegExp, string][] = [
  [/\b(cozy|cosy|calm|relax(ing|ed)?|chill|gentle|peaceful|wholesome|soft)\b/, "calm"],
  [/\b(dark|tense|scary|horror|moody|creepy|grim|dread)\b/, "tense"],
  [/\b(silly|chaos|chaotic|goofy|wacky|funny|absurd|party|pvp|versus|raids?)\b/, "chaotic"],
  [/\b(bright|playful|cheerful|cute|happy|bouncy)\b/, "playful"],
];

/** Tone id (TONES) a text leans to, or undefined. */
export function toneOfText(text: string): string | undefined {
  const t = text.toLowerCase();
  return TONE_WORDS.find(([re]) => re.test(t))?.[1];
}

/** A folder name under games/ (T-06's flow server pattern: ^[a-z0-9][a-z0-9-]{0,40}$), unique in gamesRoot. */
export function slugFor(title: string, gamesRoot: string): string {
  let base = oneLine(title)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 34)
    .replace(/-+$/, "");
  if (!base || findIp(base.replace(/-/g, " "))) base = "party-game";
  let slug = base;
  // T-28: a game store repo (<slug>.git) keeps the slug taken even when its folder is gone.
  for (let n = 2; existsSync(join(gamesRoot, slug)) || existsSync(join(gamesRoot, `${slug}.git`)); n++) slug = `${base}-${n}`;
  return slug;
}

/**
 * T-32a: slugFor plus an atomic claim of the folder (an exclusive mkdir, then
 * the next free name on a clash), so two parties naming the same game at the
 * same moment never write into one folder. Returns the claimed slug.
 */
export function reserveSlug(title: string, gamesRoot: string): string {
  mkdirSync(gamesRoot, { recursive: true });
  for (let i = 0; i < 1000; i++) {
    const slug = slugFor(title, gamesRoot);
    try {
      mkdirSync(join(gamesRoot, slug));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw e;
    }
    // A game store repo made for this name in between keeps the name taken.
    if (existsSync(join(gamesRoot, `${slug}.git`))) continue;
    return slug;
  }
  throw new Error(`no free game folder for ${title}`);
}

/** T-96 review: one text per friend (a friend with two cards still has one say in the genre count). */
function perFriend(cards: Card[]): string[] {
  const by = new Map<string, string[]>();
  for (const c of cards) by.set(c.authorId, [...(by.get(c.authorId) ?? []), `${c.title}. ${c.oneLine}`]);
  return [...by.values()].map((t) => t.join(" "));
}

function genreFor(texts: string[], vibeId?: string, friends: string[] = []): Genre {
  // T-96 (strict run 5): when most of the friends' own cards name one genre, it wins over the merged
  // card's wording (live models turned three platformer pitches into "a candy factory puzzle").
  const counts = new Map<string, number>();
  for (const f of friends) {
    const g = detectGenre(f);
    if (g) counts.set(g.id, (counts.get(g.id) ?? 0) + 1);
  }
  const [top, n = 0] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (top && n >= 2 && n > friends.length / 2) return genreById(top)!;
  for (const t of texts) {
    const g = detectGenre(t);
    if (g) return g;
  }
  const vibe = VIBES.find((v) => v.id === vibeId);
  return (vibe && genreById(vibe.genre)) || genreById(DEFAULT_GENRE)!;
}

/**
 * Which add-ons become mechanics and which are parked in Later: scope creep,
 * then anything past the third mechanic. The Director's own cards and named-IP
 * ideas are neither. Parked comes in Later order (creep first, then overflow).
 */
export function splitAddOns(addOns: Card[]): { kept: Card[]; parked: Card[] } {
  const kept: Card[] = [];
  const creep: Card[] = [];
  const overflow: Card[] = [];
  const seen = new Set<string>();
  for (const c of addOns) {
    if (c.kind !== "idea" || c.authorId === "director") continue;
    const text = oneLine(c.oneLine);
    if (findIp(text)) continue;
    if (findCreep(text, { party: true }).length) {
      creep.push(c);
      continue;
    }
    const line = clip(text, 160);
    if (text.length < 3 || seen.has(line)) continue;
    seen.add(line);
    (kept.length < MAX_MECHANICS ? kept : overflow).push(c);
  }
  return { kept, parked: [...creep, ...overflow] };
}

/** Up to 3 mechanics: add-ons first (scope-checked, no IP), then the genre's own. */
export function mechanicsFor(addOns: Card[], genre: Genre, base: string[] = []): { mechanics: string[]; later: string[] } {
  const { kept, parked } = splitAddOns(addOns);
  const out = kept.map((c) => clip(oneLine(c.oneLine), 160));
  // T-30: a remix keeps the original's mechanics after the group's changes (the changes win a slot first).
  for (const m of base.map((b) => clip(oneLine(b), 160)).filter((b) => b.length >= 3 && !findIp(b))) if (out.length < MAX_MECHANICS && !out.includes(m)) out.push(m);
  for (const m of genre.mechanics) if (out.length < MAX_MECHANICS && !out.includes(m)) out.push(m);
  // Anything past the third mechanic is parked, never dropped silently.
  return { mechanics: out, later: parked.map((c) => clip(oneLine(c.oneLine), 160)) };
}

/** Word stems (first 5 letters of words with 5 or more) in a text. */
function stems(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z]{5,}/g) ?? []).map((w) => w.slice(0, 5)));
}

/** Generic words that never mark an add-on on their own (by their 5-letter stem). */
const PLAIN = stems(
  "about after along around before being below between could every first other place player players right since small their there these thing things those three through under until where which while would world level levels little bigger better faster quick quickly moment",
);

/** The words that name a parked card: its title's own words, else its line's (stems, minus shared and plain ones). */
function markers(c: Card, common: Set<string>): string[] {
  const own = (t: string) => [...stems(t)].filter((w) => !common.has(w) && !PLAIN.has(w));
  const title = own(c.title);
  return title.length ? title : own(c.oneLine);
}

/**
 * T-15b: does the pitch promise a parked add-on? True when it uses a word that
 * names a parked card (its title, or its line when the title has none) and
 * that neither the base pitch nor the folded-in cards use.
 */
export function promisesParked(pitch: string, parked: Card[], others: string[]): boolean {
  if (!parked.length) return false;
  const common = stems(others.join(" "));
  const said = stems(pitch);
  return parked.some((c) => markers(c, common).some((w) => said.has(w)));
}

/** The answers the solo flow would have collected, built from the group's cards. */
export function flowStateFor(input: SoulInput, slug: string): FlowState {
  const { winner, addOns, vibeId } = input;
  const winnerText = `${winner.title}. ${winner.oneLine}`;
  const parentTexts = addOns.map((c) => `${c.title}. ${c.oneLine}`);
  const later: string[] = [];

  // T-15b: the pitch must not promise an add-on that is parked in Later (a
  // fourth mechanic, or scope creep). Rebuild it from the base and the kept ones.
  let pitch = oneLine(winner.oneLine);
  // Folded = every add-on that is not parked: kept ideas, accepted pitches and fix cards.
  const { parked: parkedCards } = splitAddOns(addOns);
  const folded = addOns.filter((c) => !parkedCards.includes(c));
  const others = [input.base?.oneLine ?? "", ...folded.map((c) => `${c.title} ${c.oneLine}`)];
  if (promisesParked(pitch, parkedCards, others)) {
    pitch = input.base
      ? foldInHeuristic(pitchIn(input.base), folded.map(pitchIn)).oneLine
      : `${clip(winner.title, 120)}: a small game for one sitting.`;
  }

  // IP guard (T-06): a named commercial game becomes an original take.
  const ip = findIp(winnerText);
  if (ip) pitch = ip.take;

  // T-30: a remix keeps the original's genre (its folder already holds the original's code and kit).
  const genre = input.remix?.genre ? genreFor([input.remix.genre, winnerText, ...parentTexts], vibeId) : genreFor([winnerText, ...parentTexts], vibeId, perFriend(input.friends?.length ? input.friends : addOns));
  // The kit must be one we have (KITS); kitFor falls back to the default genre's kit.
  // A party gets the genre's shared-world kit first (T-19): that kit plays online
  // from the first build, so online play is not parked.
  const kit = kitFor(genre.id, { party: true });
  const shared = kit.policy === "multiplayer";

  // Scope check: cut what won't fit one sitting; park it in Later.
  // Inside a party co-op and multiplayer are expected (T-15): the pitch keeps them.
  // With a solo kit, online play is noted as the next step because the first build plays solo.
  const trimmed = trimCreep(pitch, { party: true });
  for (const c of trimmed.cut) if (!(shared && PARTY_LATER[c])) later.push(PARTY_LATER[c] ?? c);
  if (!shared && findCreep(pitch).some((c) => PARTY_LATER[c.later])) later.push(PARTY_LATER["Multiplayer (comes with the party layer in M2)"]);
  if (trimmed.kept.length >= 8) pitch = trimmed.kept;
  else if (trimmed.cut.length) pitch = `${clip(winner.title, 120)}: a small game for one sitting.`;
  pitch = clip(pitch, 300);
  if (pitch.length < 8) pitch = `${pitch} A small game for one sitting.`;

  const { mechanics, later: parked } = mechanicsFor(addOns, genre, input.remix?.mechanics);
  later.push(...parked);

  const vibe = VIBES.find((v) => v.id === vibeId);
  const tone = (vibe?.tone ?? toneOfText(winnerText) ?? toneOfText(parentTexts.join(" ")) ?? genre.tone) as string;
  const toneId = TONES.some((t) => t.id === tone) ? tone : genre.tone;
  const audio = AUDIO.find((a) => a.tone === toneId) ?? AUDIO[0];
  const styleHint = `${winnerText} ${toneId === "calm" ? "soft" : toneId === "tense" ? "moody" : ""}`;
  const art = nearestStyle(styleHint, kit.dim);

  const answers: Partial<Record<StepId, AnswerValue>> = {
    pitch,
    genre: genre.id,
    coreLoop: genre.coreLoop,
    mechanics,
    tone: toneId,
    scope: "one-sitting",
    kit: kit.slug,
    controls: "kit",
    artStyle: art.id,
    audioMood: audio.id,
    players: shared ? "online" : "solo",
    target: "web",
  };
  if (vibe) answers.vibe = vibe.id;
  return {
    version: 1,
    game: `games/${slug}`,
    current: null,
    answers,
    stuck: false,
    later: [...new Set(later.filter((l) => l && !findIp(l)))],
    redirects: [],
    history: [],
    party: true,
  };
}

/** Build and write GameSoul.md (plus T-06's style bible and plan) for the winner. Throws if invalid. */
export async function writeGameSoul(input: SoulInput): Promise<SoulOutput> {
  if (input.slug !== undefined && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(input.slug)) throw new Error(`bad game folder ${input.slug}`);
  const slug = input.slug ?? reserveSlug(input.winner.title, input.gamesRoot);
  const gameDir = join(input.gamesRoot, slug);
  try {
    const state = flowStateFor(input, slug);
    const outputs = await buildOutputs(state, input.briefModel);
    const files = writeOutputs(gameDir, outputs);
    const problems = validateGameDir(gameDir);
    if (problems.length) {
      throw new Error(`GameSoul output is invalid: ${problems.map((p) => `${p.file}: ${p.errors.join("; ")}`).join(" | ")}`);
    }
    return { slug, gameDir, files, outputs, state };
  } catch (e) {
    // T-32a: give back the folder this call reserved, so a failed brief does not keep the name.
    if (input.slug === undefined) rmSync(gameDir, { recursive: true, force: true });
    throw e;
  }
}
