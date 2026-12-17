// The group's GameSoul.md, written with T-06's writer (server/flow), not a fork.
// The Director turns the winning card plus accepted add-ons into the answers
// the solo question flow would have collected, then calls the flow's
// buildOutputs (draft, IP scrub, optional Opus polish, schema check) and
// writeOutputs. Guardrails: at most 3 mechanics, the T-06 IP guard, and a
// scope check against the kit list (trimCreep parks what won't fit; the genre
// must map to a kit in KITS).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AUDIO, TONES, VIBES, type FlowState, type StepId, type AnswerValue } from "../../../flow/src/engine.ts";
import { findCreep, findIp, oneLine, trimCreep } from "../../../flow/src/guard.ts";
import { DEFAULT_GENRE, detectGenre, genreById, kitBySlug, kitFor, type Genre } from "../../../flow/src/kits.ts";
import type { FlowModel } from "../../../flow/src/model.ts";
import { buildOutputs, writeOutputs } from "../../../flow/src/outputs.ts";
import { validateGameDir } from "../../../flow/src/schema.ts";
import { nearestStyle } from "../../../flow/src/style.ts";
import type { FlowOutputs } from "../../../flow/src/types.ts";
import type { Card } from "./types.ts";
import { clip } from "./text.ts";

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
  /** Inspire mode: the vibe the group picked. */
  vibeId?: string;
  /** Folder that holds game folders (the repo's games/ in production). */
  gamesRoot: string;
  /** T-06 brief model (Opus) to polish the brief; undefined keeps the flow's own draft. */
  briefModel?: FlowModel;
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
  for (let n = 2; existsSync(join(gamesRoot, slug)); n++) slug = `${base}-${n}`;
  return slug;
}

function genreFor(texts: string[], vibeId?: string): Genre {
  for (const t of texts) {
    const g = detectGenre(t);
    if (g) return g;
  }
  const vibe = VIBES.find((v) => v.id === vibeId);
  return (vibe && genreById(vibe.genre)) || genreById(DEFAULT_GENRE)!;
}

/** Up to 3 mechanics: add-ons first (scope-checked, no IP), then the genre's own. */
export function mechanicsFor(addOns: Card[], genre: Genre): { mechanics: string[]; later: string[] } {
  const out: string[] = [];
  const later: string[] = [];
  for (const c of addOns) {
    if (c.kind !== "idea" || c.authorId === "director") continue;
    const text = oneLine(c.oneLine);
    if (findIp(text)) continue;
    if (findCreep(text, { party: true }).length) {
      later.push(clip(text, 160));
      continue;
    }
    if (text.length >= 3 && !out.includes(text)) out.push(clip(text, 160));
  }
  for (const m of genre.mechanics) if (out.length < MAX_MECHANICS && !out.includes(m)) out.push(m);
  // Anything past the third mechanic is parked, never dropped silently.
  later.push(...out.slice(MAX_MECHANICS));
  return { mechanics: out.slice(0, MAX_MECHANICS), later };
}

/** The answers the solo flow would have collected, built from the group's cards. */
export function flowStateFor(input: SoulInput, slug: string): FlowState {
  const { winner, addOns, vibeId } = input;
  const winnerText = `${winner.title}. ${winner.oneLine}`;
  const parentTexts = addOns.map((c) => `${c.title}. ${c.oneLine}`);
  const later: string[] = [];

  // IP guard (T-06): a named commercial game becomes an original take.
  let pitch = oneLine(winner.oneLine);
  const ip = findIp(winnerText);
  if (ip) pitch = ip.take;

  const genre = genreFor([winnerText, ...parentTexts], vibeId);
  // The kit must be one we have (KITS); kitFor falls back to the default genre's kit.
  // A party gets the genre's shared-world kit first (T-19): that kit plays online
  // from the first build, so online play is not parked.
  const kit = kitFor(genre.id, { party: true }) ?? kitBySlug(genre.kit) ?? kitFor(DEFAULT_GENRE);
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

  const { mechanics, later: parked } = mechanicsFor(addOns, genre);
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
  const slug = slugFor(input.winner.title, input.gamesRoot);
  const state = flowStateFor(input, slug);
  const outputs = await buildOutputs(state, input.briefModel);
  const gameDir = join(input.gamesRoot, slug);
  const files = writeOutputs(gameDir, outputs);
  const problems = validateGameDir(gameDir);
  if (problems.length) {
    throw new Error(`GameSoul output is invalid: ${problems.map((p) => `${p.file}: ${p.errors.join("; ")}`).join(" | ")}`);
  }
  return { slug, gameDir, files, outputs, state };
}
