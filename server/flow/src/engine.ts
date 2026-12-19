// The question flow: a state machine of steps, one question at a time, each
// with a recommended default and a one-line why. Adapted from Summer's
// brainstorm-game skill (MIT, vendor/summer/library/skills/brainstorm-game):
// one sentence first, 4 reference vibes if stuck, genre anchor, core loop,
// three mechanics max, then BuildParty's realize steps.
//
// State is plain JSON so the web API can store it between requests.
import { cap, findCreep, findIp, laterOf, oneLine, splitList, trimCreep } from "./guard.ts";
import { DEFAULT_GENRE, GENRES, detectGenre, genreById, kitBySlug, kitFor, kitOptions, KITS, ROBLOX_KITS, robloxKitBySlug, robloxKitFor, type Genre, type Kit } from "./kits.ts";
import type { FlowModel } from "./model.ts";
import { buildOutputs } from "./outputs.ts";
import { nearestStyle, styleById, stylesFor } from "./style.ts";
import type { FlowOutputs } from "./types.ts";

export type Phase = "ideate" | "realize";
export type StepId =
  | "pitch" | "vibe" | "genre" | "coreLoop" | "mechanics" | "tone" | "scope"
  | "kit" | "controls" | "artStyle" | "audioMood" | "players" | "target"
  /** T-38: asked only after the target question picked Roblox. */
  | "robloxKit";

export const STEP_ORDER: StepId[] = [
  "pitch", "vibe", "genre", "coreLoop", "mechanics", "tone", "scope",
  "kit", "controls", "artStyle", "audioMood", "players", "target", "robloxKit",
];
const PHASE: Record<StepId, Phase> = {
  pitch: "ideate", vibe: "ideate", genre: "ideate", coreLoop: "ideate", mechanics: "ideate", tone: "ideate", scope: "ideate",
  kit: "realize", controls: "realize", artStyle: "realize", audioMood: "realize", players: "realize", target: "realize", robloxKit: "realize",
};

export interface Option {
  id: string;
  label: string;
}

export interface Question {
  step: StepId;
  phase: Phase;
  /** 1-based position among the steps this player will see. */
  number: number;
  total: number;
  text: string;
  options?: Option[];
  /** What an empty answer, "ok" or "I don't know" picks: an option id, or text. */
  recommended: string;
  /** Human label of the recommended option, when it is an id. */
  recommendedLabel?: string;
  /** Set for list steps (mechanics): the recommended items. */
  recommendedList?: string[];
  why: string;
  /** Free text is accepted, not only the options. */
  allowFree: boolean;
  /** Why the last answer was redirected (IP, scope). */
  note?: string;
}

export interface HistoryEntry {
  step: StepId;
  input: string;
  usedDefault: boolean;
  redirected?: boolean;
}

export interface Redirect {
  step: StepId;
  kind: "ip" | "scope";
  input: string;
  message: string;
}

export interface Pending {
  step: StepId;
  recommended: string;
  why: string;
  note: string;
  cut?: string[];
}

export type AnswerValue = string | string[];

export interface FlowState {
  version: 1;
  game: string;
  current: StepId | null;
  answers: Partial<Record<StepId, AnswerValue>>;
  /** Pitch answered "I don't know": show the 4 vibes. */
  stuck: boolean;
  later: string[];
  redirects: Redirect[];
  history: HistoryEntry[];
  /** The question as last shown (so the default used is the one the player saw). */
  question?: Question;
  pending?: Pending;
  /** A party flow (T-15): co-op and multiplayer pitches are expected, not parked. Absent: solo. */
  party?: boolean;
}

export interface AnswerReply {
  step: StepId;
  value?: AnswerValue;
  usedDefault: boolean;
  /** The answer was not obeyed: why, and what we offer instead. */
  redirect?: string;
  /** The answer couldn't be used (e.g. letter "e" with 4 options): the same question is asked again. */
  retry?: boolean;
  /** Items parked in Later because they don't fit one sitting or the kit. */
  cut?: string[];
  /** A short note for the player, e.g. "I didn't recognise that kit". */
  note?: string;
  done: boolean;
}

// ---------------------------------------------------------------- vibes etc.

export const VIBES: (Option & { genre: string; pitch: string; tone: string })[] = [
  { id: "cozy", label: "Cozy and exploratory: wander, find things, no pressure", genre: "adventure", tone: "calm", pitch: "A cozy top-down stroll around a tiny island where you find lost things and return them to their owners." },
  { id: "skill", label: "Tight and skill-based: tricky jumps, instant retries", genre: "platformer", tone: "playful", pitch: "A tight platformer where a small hero dashes through short, tricky levels and retries instantly." },
  { id: "story", label: "Story-led: talk to odd characters, make choices", genre: "adventure", tone: "calm", pitch: "A short top-down story where you talk to a few odd villagers and your choices change the ending." },
  { id: "silly", label: "Silly and short: chaos, big laughs, quick rounds", genre: "survivor", tone: "chaotic", pitch: "A silly arena game where you hold out against a growing swarm of angry vegetables for five minutes." },
];
const DEFAULT_VIBE = "skill";

export const TONES: Option[] = [
  { id: "playful", label: "Bright and playful" },
  { id: "calm", label: "Calm and cozy" },
  { id: "tense", label: "Tense and moody" },
  { id: "chaotic", label: "Silly and chaotic" },
];

export const AUDIO: (Option & { tone: string })[] = [
  { id: "chiptune", label: "Upbeat chiptune loop", tone: "playful" },
  { id: "acoustic", label: "Soft acoustic with gentle ambience", tone: "calm" },
  { id: "synth", label: "Dark synth drones and low pulses", tone: "tense" },
  { id: "goofy", label: "Bouncy, goofy brass and percussion", tone: "chaotic" },
];

export const SCOPES: (Option & { minutes: number; summary: string })[] = [
  { id: "one-sitting", label: "One sitting: one level, about 10 minutes of play", minutes: 10, summary: "One level with a clear goal, about 10 minutes of play from title to win screen." },
  { id: "tiny", label: "Tiny: one screen, about 3 minutes", minutes: 3, summary: "One screen and one goal, about 3 minutes of play." },
  { id: "bigger", label: "Bigger: several levels, 30 minutes or more", minutes: 10, summary: "" },
];

export const PLAYERS: Option[] = [
  { id: "solo", label: "1 player" },
  { id: "local", label: "2 to 4 players on one screen" },
  { id: "online", label: "Online with friends" },
];

export const TARGETS: (Option & { platforms: ("web" | "mobile-web" | "desktop" | "roblox")[] })[] = [
  { id: "web", label: "Web: plays in a browser, on computers and phones", platforms: ["web"] },
  { id: "mobile", label: "Web, phone first: big touch buttons", platforms: ["web", "mobile-web"] },
  { id: "desktop", label: "Desktop download too (Steam comes later; web build first)", platforms: ["web", "desktop"] },
  // T-38: no headless Roblox, so no live shared world in BuildParty (M5).
  { id: "roblox", label: "Roblox: builds and tests here, then you play it in Roblox Studio or a published place (no live shared world yet)", platforms: ["roblox"] },
];

/** T-38: the group picked Roblox as the target. */
export function isRoblox(st: FlowState): boolean {
  return st.answers.target === "roblox";
}

// ---------------------------------------------------------------- answers

const IDK = /^(|\?+|i ?(do ?n'?t|dont) know|idk|not sure|i'?m not sure|no idea|you pick|you choose|you decide|dunno|skip|pass|whatever|whatever you think|anything|no preference|surprise me|dont care|don'?t care)[.!?]*$/i;
const ACCEPT = /^(ok|okay|k|yes|y|yep|yeah|sure|sounds good|fine|go|default|cool|great|that works|do it|perfect|good|recommended|the recommended one)[.!]*$/i;

export function isDefaultAnswer(input: string): boolean {
  const t = input.replace(/[’‘]/g, "'").trim();
  return IDK.test(t) || ACCEPT.test(t);
}

/** Match a choice answer: a letter (a, b), a number (1, 2), an id, or the start of a label. */
export function matchOption(input: string, options: Option[]): Option | undefined {
  const t = input.trim().toLowerCase().replace(/[).:]$/, "");
  if (/^[a-z]$/.test(t)) return options[t.charCodeAt(0) - 97];
  if (/^\d$/.test(t)) return options[Number(t) - 1];
  return (
    options.find((o) => o.id.toLowerCase() === t) ??
    options.find((o) => o.label.toLowerCase() === t) ??
    options.find((o) => t.length >= 3 && o.label.toLowerCase().startsWith(t)) ??
    options.find((o) => t.length >= 4 && o.label.toLowerCase().includes(t))
  );
}

// ---------------------------------------------------------------- the session

export class FlowSession {
  state: FlowState;
  constructor(game: string, private model?: FlowModel, state?: FlowState) {
    this.state = state ?? {
      version: 1, game, current: "pitch", answers: {}, stuck: false, later: [], redirects: [], history: [],
    };
  }

  get done(): boolean {
    return this.state.current === null;
  }

  /** The current question (asked once and cached in the state), or null when done. */
  async question(): Promise<Question | null> {
    const st = this.state;
    if (!st.current) return null;
    if (st.question?.step === st.current) return st.question;
    const base = baseQuestion(st);
    let q = base;
    if (this.model && !st.pending) q = await refine(this.model, st, base);
    st.question = q;
    return q;
  }

  async answer(input: string): Promise<AnswerReply> {
    const q = await this.question();
    if (!q) throw new Error("the flow is finished");
    const st = this.state;
    const step = q.step;
    // List answers (mechanics) keep their line breaks; everything else is one line.
    const raw = step === "mechanics" ? (input ?? "").replace(/[^\S\n]+/g, " ").trim() : oneLine(input ?? "");
    const useDefault = isDefaultAnswer(oneLine(raw));
    const reply = handle(st, q, raw, useDefault);
    st.history.push({ step, input: oneLine(raw), usedDefault: reply.usedDefault, redirected: !!reply.redirect || undefined });
    if (reply.retry) return { ...reply, done: false };
    if (reply.redirect) {
      // Stay on this step; the next question() shows the original take.
      st.question = undefined;
      return { ...reply, done: false };
    }
    st.pending = undefined;
    if (reply.cut?.length) st.later = [...new Set([...st.later, ...reply.cut])];
    st.current = nextStep(st, step);
    st.question = undefined;
    return { ...reply, done: st.current === null };
  }

  /** Build the brief, style bible and plan. Opus polishes the brief when a model is set. */
  async finish(): Promise<FlowOutputs> {
    if (!this.done) throw new Error(`the flow is not finished (at ${this.state.current})`);
    return buildOutputs(this.state, this.model);
  }
}

function nextStep(st: FlowState, from: StepId): StepId | null {
  if (from === "pitch") return st.stuck ? "vibe" : "genre";
  if (from === "target") return isRoblox(st) ? "robloxKit" : null;
  const i = STEP_ORDER.indexOf(from);
  return STEP_ORDER[i + 1] ?? null;
}

// ---------------------------------------------------------------- helpers on state

export function genreOf(st: FlowState): Genre {
  const g = st.answers.genre;
  return (typeof g === "string" && genreById(g)) || genreById(DEFAULT_GENRE)!;
}

export function kitOf(st: FlowState): Kit {
  // T-38: a Roblox game starts from a Roblox kit (the Godot kit answer only shaped the earlier questions).
  if (isRoblox(st)) return robloxKitOf(st);
  const k = st.answers.kit;
  return (typeof k === "string" && kitBySlug(k)) || kitFor(genreOf(st).id, { party: st.party });
}

/** T-38: the Roblox kit answer, else the genre's Roblox kit. */
export function robloxKitOf(st: FlowState): Kit {
  const k = st.answers.robloxKit;
  return (typeof k === "string" && robloxKitBySlug(k)) || robloxKitFor(genreOf(st).id);
}

export function toneOf(st: FlowState): string {
  const t = st.answers.tone;
  if (typeof t === "string" && TONES.some((o) => o.id === t)) return t;
  const vibe = VIBES.find((v) => v.id === st.answers.vibe);
  return vibe?.tone ?? genreOf(st).tone;
}

function recommendedGenre(st: FlowState): Genre {
  const vibe = VIBES.find((v) => v.id === st.answers.vibe);
  if (vibe) return genreById(vibe.genre)!;
  return detectGenre(String(st.answers.pitch ?? "")) ?? genreById(DEFAULT_GENRE)!;
}

function label(options: Option[], id: string): string {
  return options.find((o) => o.id === id)?.label ?? id;
}

// ---------------------------------------------------------------- questions

function baseQuestion(st: FlowState): Question {
  const step = st.current!;
  const visible = STEP_ORDER.filter((s) => (s !== "vibe" || st.stuck) && (s !== "robloxKit" || isRoblox(st)));
  const common = { step, phase: PHASE[step], number: visible.indexOf(step) + 1, total: visible.length };
  const p = st.pending?.step === step ? st.pending : undefined;
  const q = ((): Omit<Question, "step" | "phase" | "number" | "total"> => {
    switch (step) {
      case "pitch":
        return {
          text: "One sentence: what kind of game do you want to make?",
          recommended: "I'm not sure yet: show me 4 vibes to pick from",
          why: "Your first sentence is the strongest signal of what you'll enjoy building.",
          allowFree: true,
        };
      case "vibe":
        return {
          text: "No worries. Pick the one that pulls you most, or describe a different vibe.",
          options: VIBES, recommended: DEFAULT_VIBE, recommendedLabel: label(VIBES, DEFAULT_VIBE),
          why: "Tight, skill-based games are the easiest to make fun in one sitting.",
          allowFree: true,
        };
      case "genre": {
        const g = recommendedGenre(st);
        return {
          text: "Which genre is it closest to?",
          options: GENRES.map((x) => ({ id: x.id, label: x.label })), recommended: g.id, recommendedLabel: g.label,
          why: st.answers.vibe ? "It fits the vibe you picked." : "It's what your pitch sounds like; it picks the kit we start from.",
          allowFree: true,
        };
      }
      case "coreLoop": {
        const g = genreOf(st);
        return {
          text: "The 30-second loop I'm hearing is below. Does it match what's in your head, or is the moment-to-moment different?",
          recommended: g.coreLoop,
          why: "A game is the loop the player repeats; pin it before anything else.",
          allowFree: true,
        };
      }
      case "mechanics": {
        const list = [...genreOf(st).mechanics];
        return {
          text: "Three mechanics, no more. What three things does your game do? Verbs, not features: \"wall-jump off chimneys\", not \"movement system\".",
          recommended: list.join("; "), recommendedList: list,
          why: "Three mechanics fit in one sitting; everything else is content on top of them.",
          allowFree: true,
        };
      }
      case "tone": {
        const t = toneOf(st);
        return {
          text: "What's the tone?", options: TONES, recommended: t, recommendedLabel: label(TONES, t),
          why: "Tone sets the music, colours and pace; this one suits your genre.",
          allowFree: true,
        };
      }
      case "scope":
        return {
          text: "Scope. How big is the first playable version?",
          options: SCOPES, recommended: "one-sitting", recommendedLabel: label(SCOPES, "one-sitting"),
          why: "New games almost always run over; one finished level beats ten half-built ones.",
          allowFree: true,
        };
      case "kit": {
        const g = genreOf(st);
        const opts = kitOptions(g.id, { party: st.party }).map((k) => ({ id: k.slug, label: k.label }));
        const rec = opts[0].id;
        const shared = kitBySlug(rec)?.policy === "multiplayer";
        return {
          text: "Which starter kit do we build on? Each is a working Godot project.",
          options: opts, recommended: rec, recommendedLabel: label(opts, rec),
          why: shared
            ? "It's a shared world already: everyone in the party spawns in and plays together from the first build."
            : "It's the closest working template to your genre, so the first build already plays.",
          allowFree: true,
        };
      }
      case "controls": {
        const k = kitOf(st);
        const opt = { id: "kit", label: `${k.camera}. ${k.controls}.` };
        return {
          text: "Camera and controls: keep the kit's, or describe yours.",
          options: [opt], recommended: "kit", recommendedLabel: opt.label,
          why: "The kit's camera and controls already work on keyboard and phone.",
          allowFree: true,
        };
      }
      case "artStyle": {
        const k = kitOf(st);
        const opts = stylesFor(k.dim);
        const rec = toneOf(st) === "tense" ? opts[2 - (k.dim === "3d" ? 1 : 0)] : opts[0];
        return {
          text: "Pick a look (picture style frames come later), or describe it in a few words.",
          options: opts.map((s) => ({ id: s.id, label: s.label })), recommended: rec.id, recommendedLabel: rec.label,
          why: toneOf(st) === "tense" ? "Its darker palette fits a tense tone and is quick to make." : "It reads clearly on a phone and is quick to make look good.",
          allowFree: true,
        };
      }
      case "audioMood": {
        const rec = AUDIO.find((a) => a.tone === toneOf(st)) ?? AUDIO[0];
        return {
          text: "What should it sound like?", options: AUDIO, recommended: rec.id, recommendedLabel: rec.label,
          why: "It matches the tone you picked.", allowFree: true,
        };
      }
      case "players":
        if (st.party && kitOf(st).policy === "multiplayer") {
          return {
            text: "How many players?", options: PLAYERS, recommended: "online", recommendedLabel: label(PLAYERS, "online"),
            why: "Your kit is a shared world: friends join the same game from their own phones or computers.",
            allowFree: true,
          };
        }
        return {
          text: "How many players?", options: PLAYERS, recommended: "solo", recommendedLabel: "1 player",
          why: "Playing together arrives with the party layer; a solo version is the fastest to test.",
          allowFree: true,
        };
      case "target":
        return {
          text: "Where should it run first?", options: TARGETS, recommended: "web", recommendedLabel: label(TARGETS, "web"),
          why: "A web build gives you a link to play on any phone or computer within minutes.",
          allowFree: true,
        };
      case "robloxKit": {
        const rec = robloxKitFor(genreOf(st).id);
        const opts = ROBLOX_KITS.map((k) => ({ id: k.slug, label: k.label }));
        return {
          text: "Which Roblox starter kit do we build on? Each is a working Roblox place with tested Luau.",
          options: opts, recommended: rec.slug, recommendedLabel: rec.label,
          why: "It's the Roblox kit closest to your genre, and every kit already plays with many players in one server.",
          allowFree: false,
        };
      }
    }
  })();
  if (p) return { ...common, ...q, recommended: p.recommended, recommendedLabel: undefined, recommendedList: undefined, why: p.why, note: p.note };
  return { ...common, ...q };
}

async function refine(model: FlowModel, st: FlowState, base: Question): Promise<Question> {
  let r;
  try {
    r = await model.refineQuestion({ step: base.step, phase: base.phase, base, answers: st.answers });
  } catch (e) {
    process.stderr.write(`[flow] question model failed, using the built-in question: ${(e as Error).message}\n`);
    return base;
  }
  if (!r) return base;
  const q = { ...base };
  const clean = (s: unknown, max: number) => (typeof s === "string" && s.trim() && !findIp(s) ? oneLine(s).slice(0, max) : undefined);
  q.text = clean(r.text, 400) ?? q.text;
  q.why = clean(r.why, 200) ?? q.why;
  // The model may personalise free-text defaults, never option ids, and never with IP or scope creep.
  if (base.step === "coreLoop") {
    const rec = clean(r.recommended, 300);
    if (rec && rec.length >= 8 && !findCreep(rec, st).length) q.recommended = rec;
  }
  if (base.step === "mechanics" && Array.isArray(r.mechanics)) {
    const list = r.mechanics.map((m) => clean(m, 160)).filter((m): m is string => !!m && m.length >= 3 && !findCreep(m, st).length);
    if (list.length >= 1 && list.length <= 3 && list.length === r.mechanics.length && list.every((m) => !m.includes(";"))) {
      q.recommendedList = list;
      q.recommended = list.join("; ");
    }
  }
  return q;
}

// ---------------------------------------------------------------- answer handling

type Reply = Omit<AnswerReply, "done">;

function redirectIp(st: FlowState, q: Question, raw: string, recommended: string): Reply {
  const hit = findIp(raw)!;
  const message =
    `I can't copy ${hit.name} or use its names, characters or art: it belongs to someone else, and we want a game that's yours. ` +
    `Here's an original take instead: ${recommended} Say "ok" to use it, or describe your own.`;
  st.redirects.push({ step: q.step, kind: "ip", input: raw, message });
  st.pending = { step: q.step, recommended, why: "Same feel, your own world: nothing anyone can take down.", note: message };
  return { step: q.step, usedDefault: false, redirect: message };
}

const FREE_TEXT: StepId[] = ["coreLoop", "controls", "tone", "artStyle", "audioMood"];

function handle(st: FlowState, q: Question, raw: string, useDefault: boolean): Reply {
  const step = q.step;
  const a = st.answers;
  const dflt = (extra: Partial<Reply> = {}): Reply => {
    if (step === "mechanics") a.mechanics = [...(q.recommendedList ?? splitList(q.recommended))];
    else a[step] = step === "pitch" ? q.recommended.slice(0, 300) : q.recommended;
    const cut = st.pending?.step === step ? st.pending.cut : undefined;
    return { step, value: a[step], usedDefault: true, ...(cut?.length ? { cut } : {}), ...extra };
  };

  // A named commercial game or IP anywhere: redirect, never obey.
  if (!useDefault && findIp(raw)) {
    const take = step === "pitch" || step === "vibe" ? findIp(raw)!.take : baseQuestion({ ...st, pending: undefined }).recommended;
    if (step === "pitch" || step === "vibe" || !q.options) return redirectIp(st, q, raw, take);
    const msg = `I can't copy ${findIp(raw)!.name}; keeping the recommended pick instead.`;
    st.redirects.push({ step, kind: "ip", input: raw, message: msg });
    return dflt({ note: msg });
  }

  // A lone letter or digit that matches no option: ask again rather than store it.
  if (!useDefault && q.options && /^[a-z0-9][).:]?$/i.test(raw) && !matchOption(raw, q.options)) {
    const last = String.fromCharCode(96 + q.options.length);
    return { step, usedDefault: false, retry: true, note: `Pick a letter from a to ${last}, describe your own, or press Enter for the recommended one.` };
  }
  // Free-text fields obey the same scope rules as the pitch: creep is parked, the default kept.
  if (!useDefault && FREE_TEXT.includes(step) && !(q.options && matchOption(raw, q.options))) {
    const creep = findCreep(raw, st);
    if (creep.length) {
      return dflt({ cut: laterOf(creep), note: `That adds more than one sitting can hold, so I kept the recommended answer and parked for later: ${laterOf(creep).join("; ")}.` });
    }
    if (raw.length < (step === "coreLoop" ? 8 : 3)) return dflt({ note: "That's a bit short, so I kept the recommended answer." });
  }

  switch (step) {
    case "pitch": {
      if (useDefault) {
        if (st.pending?.step === "pitch") return dflt();
        st.stuck = true;
        return { step, usedDefault: true };
      }
      return acceptPitch(st, q, raw);
    }
    case "vibe": {
      if (useDefault && st.pending?.step === "vibe") {
        a.vibe = "own";
        a.pitch = st.pending.recommended.slice(0, 300);
        const cut = st.pending.cut;
        return { step, value: a.pitch, usedDefault: true, ...(cut?.length ? { cut } : {}) };
      }
      if (useDefault) {
        a.vibe = q.recommended;
        a.pitch = VIBES.find((v) => v.id === q.recommended)!.pitch;
        return { step, value: a.vibe, usedDefault: true };
      }
      const o = matchOption(raw, VIBES);
      if (o) {
        a.vibe = o.id;
        a.pitch = VIBES.find((v) => v.id === o.id)!.pitch;
        return { step, value: o.id, usedDefault: false };
      }
      return acceptPitch(st, q, raw); // they described their own vibe: treat it as the pitch
    }
    case "genre": {
      if (useDefault) return dflt();
      const g = (q.options && matchOption(raw, q.options)) ? genreById(matchOption(raw, q.options)!.id)! : detectGenre(raw);
      if (g) {
        a.genre = g.id;
        return { step, value: g.id, usedDefault: false };
      }
      return dflt({ note: `I couldn't place "${raw}" in a genre we have a kit for, so I kept ${q.recommendedLabel}.` });
    }
    case "coreLoop": {
      if (useDefault) return dflt();
      a.coreLoop = cap(raw.slice(0, 300));
      return { step, value: a.coreLoop, usedDefault: false };
    }
    case "mechanics": {
      if (useDefault) return dflt();
      const items = splitList(raw).map((m) => cap(m.slice(0, 160))).filter((m) => m.length >= 3);
      const fits = items.filter((m) => !findCreep(m, st).length);
      const creep = items.filter((m) => findCreep(m, st).length);
      const kept = fits.slice(0, 3);
      // Parked: scope-creep items under their Later label, extra mechanics in the player's words.
      const parked = [...new Set([...creep.map((m) => laterOf(findCreep(m, st))[0]), ...fits.slice(3)])];
      if (!kept.length) {
        return dflt(parked.length
          ? { cut: parked, note: "None of those fit one sitting, so I kept the recommended three and parked yours for later." }
          : { note: "Those were a bit short, so I kept the recommended three." });
      }
      a.mechanics = kept;
      return {
        step, value: kept, usedDefault: false,
        ...(parked.length ? { cut: parked, note: `Three mechanics, no more. Parked for later: ${parked.join("; ")}.` } : {}),
      };
    }
    case "scope": {
      if (useDefault) return dflt();
      const o = matchOption(raw, SCOPES);
      const creep = findCreep(raw, st);
      const big = o?.id === "bigger" || creep.length > 0 || /\b(hours?|levels|full|big|long|huge|epic)\b/i.test(raw);
      if (big) {
        a.scope = "one-sitting";
        const cut = creep.length ? laterOf(creep) : ["A bigger game with more levels (after the first one plays well)"];
        return { step, value: "one-sitting", usedDefault: false, cut, note: "Let's make one level great first; the bigger version is parked for later." };
      }
      a.scope = o?.id ?? (/\b(tiny|small|short|mini|minutes?)\b/i.test(raw) ? "tiny" : "one-sitting");
      return { step, value: a.scope, usedDefault: false };
    }
    case "kit": {
      if (useDefault) return dflt();
      const o = (q.options && matchOption(raw, q.options)) ?? KITS.map((k) => ({ id: k.slug, label: k.label })).find((k) => k.id === raw.toLowerCase());
      if (o) {
        a.kit = o.id;
        return { step, value: o.id, usedDefault: false };
      }
      const g = detectGenre(raw);
      if (g) {
        a.kit = g.kit;
        return { step, value: g.kit, usedDefault: false, note: `Closest kit: ${kitBySlug(g.kit)!.label}.` };
      }
      return dflt({ note: `I didn't recognise that kit, so I kept ${q.recommendedLabel}.` });
    }
    case "controls": {
      if (useDefault || matchOption(raw, q.options ?? [])) return dflt();
      a.controls = cap(raw.slice(0, 200));
      return { step, value: a.controls, usedDefault: false };
    }
    case "tone":
    case "artStyle":
    case "audioMood": {
      if (useDefault) return dflt();
      const o = q.options && matchOption(raw, q.options);
      a[step] = o ? o.id : cap(raw.slice(0, 120));
      return { step, value: a[step], usedDefault: false };
    }
    case "players": {
      if (useDefault) return dflt();
      const o = matchOption(raw, PLAYERS);
      // Solo rules on purpose: this step asks exactly whether the game is multiplayer.
      const multi = (o && o.id !== "solo") || (!o && findCreep(raw).some((c) => c.later.startsWith("Multiplayer"))) || /\b([2-9]|two|three|four) players?\b/i.test(raw);
      const local = o?.id === "local" || /screen|couch|local/i.test(raw);
      if (st.party && kitOf(st).policy === "multiplayer" && multi && !local) {
        // A multiplayer kit (T-19) plays online from the first build.
        a.players = "online";
        return { step, value: "online", usedDefault: false };
      }
      a.players = "solo";
      if (multi) {
        const what = o?.id === "local" || /screen|couch|local/i.test(raw) ? "Local multiplayer on one screen" : "Online play with friends";
        if (st.party) {
          // A party game is meant to be played together: keep the wish as the next step, not a scope cut.
          return { step, value: "solo", usedDefault: false, cut: [`${what} (the live world, M3)`], note: "Playing together online comes with the live world; the first build plays solo so everyone can try it right away." };
        }
        return { step, value: "solo", usedDefault: false, cut: [`${what} (comes with the party layer in M2)`], note: "Playing together comes with the party layer; this first version is 1 player." };
      }
      return { step, value: "solo", usedDefault: false };
    }
    case "target": {
      if (useDefault) return dflt();
      const o = matchOption(raw, TARGETS);
      a.target = o?.id ?? (/roblox|rbxl|\bobby\b/i.test(raw) ? "roblox" : /phone|mobile|touch|ios|android/i.test(raw) ? "mobile" : /steam|desktop|pc|mac|windows|linux/i.test(raw) ? "desktop" : "web");
      return { step, value: a.target, usedDefault: false };
    }
    case "robloxKit": {
      if (useDefault) return dflt();
      const o = matchOption(raw, q.options ?? []) ?? ROBLOX_KITS.map((k) => ({ id: k.slug, label: k.label })).find((k) => new RegExp(`\\b${k.id}\\b`, "i").test(raw));
      a.robloxKit = o?.id ?? q.recommended;
      return { step, value: a.robloxKit, usedDefault: !o };
    }
  }
}

function acceptPitch(st: FlowState, q: Question, raw: string): Reply {
  const step = q.step;
  const creep = findCreep(raw, st);
  if (creep.length) {
    const t = trimCreep(raw, st);
    const fallback = VIBES.find((v) => v.genre === (detectGenre(raw)?.id ?? DEFAULT_GENRE))?.pitch ?? VIBES[1].pitch;
    const trimmed = `${t.kept.slice(0, 250).trim()} you can finish in one sitting.`;
    // Fall back to a stock pitch when trimming left too little, or anything that still reads as creep.
    const kept = t.kept.length >= 8 && t.cut.length && !findCreep(trimmed, st).length && !findIp(trimmed) ? trimmed : fallback;
    const message =
      `That's several games in one. For a version you can play in about 10 minutes I'd keep: "${kept}" ` +
      `and park for later: ${t.cut.join("; ")}. Say "ok" to go with that, or write a smaller pitch.`;
    st.redirects.push({ step, kind: "scope", input: raw, message });
    st.pending = { step, recommended: kept, why: "One finished level beats ten half-built ones.", note: message, cut: t.cut };
    return { step, usedDefault: false, redirect: message };
  }
  if (raw.length < 3 || /^[a-z0-9][).:]?$/i.test(raw)) {
    return { step, usedDefault: false, retry: true, note: "Tell me a little more: one sentence about the game you'd like to make, or say \"I don't know\"." };
  }
  const pitch = raw.length >= 8 ? raw : `A game about ${raw}`;
  st.answers.pitch = cap(pitch.slice(0, 300));
  if (step === "vibe") st.answers.vibe = "own";
  return { step, value: st.answers.pitch, usedDefault: false };
}

export { styleById, nearestStyle };
