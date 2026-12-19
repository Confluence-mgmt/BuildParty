// The three files the flow writes into <game>/.buildparty/: GameSoul.md (the
// brief), style-bible.md and plan.json (ordered tasks for the T-05 harness).
// The markdown files are the source of truth: parseGameSoul/parseStyleBible
// read them back into objects that are checked against ../schema/.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { AUDIO, genreOf, isRoblox, kitOf, SCOPES, TARGETS, TONES, type FlowState } from "./engine.ts";
import { kitBySlug, kitFolder, robloxKitBySlug, type Kit, type KitPolicy } from "./kits.ts";
import { cap, findCreep, findIp, oneLine, type ScopeContext } from "./guard.ts";
import type { BriefRewrite, FlowModel } from "./model.ts";
import { validate } from "./schema.ts";
import { nearestStyle, styleById } from "./style.ts";
import { DEFAULT_ENGINE, type BuildPlan, type FlowOutputs, type GameSoul, type PlanTask, type StyleBible } from "./types.ts";

export const OUTPUT_DIR = ".buildparty";

export function titleFromGame(game: string): string {
  const t = basename(game).split(/[-_\s]+/).filter(Boolean).map(cap).join(" ");
  return t && !findIp(t) ? t : "Untitled Game";
}

const pick = (options: { id: string; label: string }[], v: unknown) => options.find((o) => o.id === v)?.label ?? String(v);

export function draftGameSoul(st: FlowState): GameSoul {
  const a = st.answers;
  const g = genreOf(st);
  const kit = kitOf(st);
  const roblox = isRoblox(st);
  // T-38: a Roblox kit is a many-player Roblox server from the first build.
  const online = roblox || (a.players === "online" && kit.policy === "multiplayer");
  const scope = SCOPES.find((s) => s.id === a.scope) ?? SCOPES[0];
  const artId = String(a.artStyle);
  return {
    engine: roblox ? "roblox" : DEFAULT_ENGINE,
    name: titleFromGame(st.game),
    pitch: oneLine(String(a.pitch)),
    genre: g.id === a.genre ? g.label : oneLine(String(a.genre ?? g.label)),
    coreLoop: oneLine(String(a.coreLoop)),
    mechanics: (a.mechanics as string[]).map(oneLine),
    tone: pick(TONES, a.tone),
    artDirection: styleById(artId)?.label ?? oneLine(artId),
    audioMood: pick(AUDIO, a.audioMood),
    scope: { size: scope.id === "tiny" ? "tiny" : "one-sitting", playMinutes: scope.minutes, summary: scope.summary || SCOPES[0].summary },
    winCondition: g.winCondition,
    notThis: roblox
      ? "Not a long game: one place, one sitting; friends play together in one Roblox server."
      : online
      ? "Not a long game: one shared level, one sitting; friends drop in and out."
      : "Not a long or online game: one player, one level, one sitting.",
    kit: { slug: kit.slug, label: kit.label },
    camera: kit.camera,
    controls: a.controls === "kit" || !a.controls ? kit.controls : oneLine(String(a.controls)),
    // A multiplayer kit (T-19) holds up to 6 friends, the party cap.
    playerCount: online ? { min: 1, max: 6 } : { min: 1, max: 1 },
    platforms: [...(TARGETS.find((t) => t.id === a.target) ?? TARGETS[0]).platforms],
    later: [...st.later],
  };
}

export function draftStyleBible(st: FlowState, soul: GameSoul): StyleBible {
  const kit = kitOf(st);
  const preset = styleById(String(st.answers.artStyle)) ?? nearestStyle(soul.artDirection, kit.dim);
  return {
    name: soul.name,
    look: soul.artDirection,
    palette: preset.palette.map((p) => ({ ...p })),
    shapes: [...preset.shapes],
    references: [...preset.references],
    do: [...preset.do],
    dont: [...preset.dont],
    audioMood: soul.audioMood,
  };
}

/**
 * Last line of the IP guard: answers are checked as they come in, but text can
 * still end up naming IP after trimming or editing. Any such field falls back
 * to the genre's own default.
 */
export function scrubIp(soul: GameSoul, st: FlowState): GameSoul {
  const g = genreOf(st);
  const s = structuredClone(soul);
  if (findIp(s.name)) s.name = "Untitled Game";
  if (findIp(s.pitch)) s.pitch = `A ${g.label.split(" (")[0].toLowerCase()} game with a hero and world of your own.`;
  if (findIp(s.coreLoop)) s.coreLoop = g.coreLoop;
  if (s.mechanics.some((m) => findIp(m))) s.mechanics = [...g.mechanics];
  for (const k of ["tone", "artDirection", "audioMood", "controls", "genre"] as const) if (findIp(s[k])) s[k] = k === "genre" ? g.label : draftDefault(k, st);
  s.later = s.later.filter((l) => !findIp(l));
  return s;
}

function draftDefault(k: "tone" | "artDirection" | "audioMood" | "controls", st: FlowState): string {
  const kit = kitOf(st);
  if (k === "controls") return kit.controls;
  if (k === "tone") return TONES[0].label;
  if (k === "audioMood") return AUDIO[0].label;
  return nearestStyle("", kit.dim).label;
}

// ---------------------------------------------------------------- model merge

const SOUL_TEXT: { key: keyof GameSoul; min: number; max: number; scope?: boolean }[] = [
  { key: "name", min: 1, max: 80 },
  { key: "pitch", min: 8, max: 300, scope: true },
  { key: "coreLoop", min: 8, max: 300, scope: true },
  { key: "tone", min: 3, max: 120, scope: true },
  { key: "winCondition", min: 5, max: 200, scope: true },
  { key: "notThis", min: 5, max: 200 },
];

const okText = (v: unknown, min: number, max: number, scope = false, ctx?: ScopeContext): v is string =>
  typeof v === "string" && oneLine(v).length >= min && oneLine(v).length <= max && !findIp(v) && !(scope && findCreep(v, ctx).length);

/**
 * Take what Opus rewrote, field by field, only where it still obeys the
 * guardrails: no IP, no scope creep, at most 3 mechanics, schema lengths.
 * Kit, scope, players, platforms and Later always come from the flow.
 */
export function mergeBrief(soul: GameSoul, style: StyleBible, r: BriefRewrite | null, ctx?: ScopeContext): { soul: GameSoul; style: StyleBible } {
  if (!r) return { soul, style };
  const s: GameSoul = structuredClone(soul);
  const gs = r.gameSoul ?? {};
  for (const f of SOUL_TEXT) {
    const v = gs[f.key];
    if (okText(v, f.min, f.max, f.scope, ctx)) (s as unknown as Record<string, unknown>)[f.key] = oneLine(v);
  }
  const m = gs.mechanics;
  if (Array.isArray(m) && m.length >= 1 && m.length <= 3 && m.every((x) => okText(x, 3, 160, true, ctx))) s.mechanics = m.map(oneLine);
  const b: StyleBible = structuredClone(style);
  b.name = s.name;
  const st = r.style ?? {};
  const list = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const kept = v.filter((x) => okText(x, 3, 160)).map(oneLine).slice(0, 6);
    return kept.length ? kept : undefined;
  };
  b.shapes = list(st.shapes) ?? b.shapes;
  b.references = list(st.references) ?? b.references;
  b.do = list(st.do) ?? b.do;
  b.dont = list(st.dont) ?? b.dont;
  if (Array.isArray(st.palette)) {
    const pal = st.palette
      .filter((p) => p && typeof p.hex === "string" && /^#[0-9a-f]{6}$/i.test(p.hex) && okText(p.role, 2, 60))
      .map((p) => ({ hex: p.hex.toUpperCase(), role: oneLine(p.role) }));
    if (pal.length >= 3 && pal.length <= 8) b.palette = pal;
  }
  return { soul: s, style: b };
}

// ---------------------------------------------------------------- plan

export function buildPlan(game: string, soul: GameSoul, style: StyleBible, policy: KitPolicy): BuildPlan {
  if (soul.engine === "roblox") return robloxPlan(game, soul, style);
  const slug = soul.kit.slug;
  const folder = kitFolder(kitBySlug(slug) ?? { slug, policy } as Kit);
  const copy = `cp -r ${folder ?? `vendor/summer/templates/${slug}`}/. ${game}/`;
  const setup = policy === "on-demand" ? `scripts/vendor/sync.sh fetch summer-template-${slug} && ${copy}` : copy;
  const tasks: PlanTask[] = [];
  // Acceptance criteria are only things the reviewer can see in a screenshot
  // (the playtest's or the task's input demo) or the playtester measures: it
  // never sees the full log, tests or code. Mechanic tasks are marked so the
  // gates require their demo; the rest never need one.
  const add = (title: string, task: string, acceptance: string[], dependsOn: string[], mechanic: boolean) => {
    const id = `P-${String(tasks.length + 1).padStart(2, "0")}`;
    tasks.push({ id, title, task: oneLine(task).slice(0, 600), acceptance, dependsOn, mechanic });
    return id;
  };
  const phone = soul.platforms.includes("mobile-web") ? " Add on-screen touch buttons for every control, sized for a phone." : "";
  const start = add(
    "Make the kit yours",
    policy === "multiplayer"
      ? `Turn the shared-world starter kit (${soul.kit.label}) into "${soul.name}": show the title "${soul.name}" in the HUD and keep it multiplayer (read KIT.md first: the server runs gameplay, players only send input, every new thing gets a bp_id and a place in WorldState). Camera: ${soul.camera}. Controls: ${soul.controls}. Read .buildparty/GameSoul.md first.`
      : `Turn the starter kit (${soul.kit.label}) into "${soul.name}": show the title "${soul.name}" on the first screen, set window/stretch/mode="canvas_items" so it fills a phone screen, and start the player in one level. Camera: ${soul.camera}. Controls: ${soul.controls}.${phone} Read .buildparty/GameSoul.md first.`,
    [`The first screen shows the title "${soul.name}"`, "The player character is visible in the level"],
    [],
    false,
  );
  const loop = add(
    "Core loop",
    `Make the core loop playable from start to finish: ${soul.coreLoop} Pitch: ${soul.pitch}`,
    [`The input demo's screenshots show one round of the core loop: ${soul.coreLoop}`, "The level shows a visible goal or objective"],
    [start],
    true,
  );
  const mech = soul.mechanics.map((m, i) =>
    add(`Mechanic ${i + 1}`, `Add this mechanic and make it matter in the core loop: ${m}`, [`The input demo's screenshots show this mechanic working: ${m}`], [loop], true),
  );
  const art = add(
    "Art pass",
    `Apply the style bible (.buildparty/style-bible.md): ${style.look}. Palette: ${style.palette.map((p) => `${p.hex} ${p.role}`).join(", ")}. Replace the kit's placeholder look on the main screen.`,
    ["The main screen is mostly in the style bible palette colours", `The look broadly reads as: ${style.look}`],
    [loop],
    false,
  );
  const audio = add(
    "Audio",
    `Add a looping music track in this mood: ${soul.audioMood}. Add one short sound for each mechanic.`,
    ["The game plays to the end of the playtest with no audio errors and no other errors", "The screenshots show the game running normally"],
    [loop],
    false,
  );
  add(
    "Win screen and length",
    `Add the win condition and an end screen: ${soul.winCondition} Show a win screen with a restart prompt. Tune the level so it takes about ${soul.scope.playMinutes} minutes. The input demo may spawn the player near the goal (demos run 30 s at most).`,
    ["The input demo reaches the goal and its last screenshot shows a win screen with a restart prompt"],
    [...mech, art, audio],
    true,
  );
  return { version: 1, engine: soul.engine ?? DEFAULT_ENGINE, game, gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md", kit: { slug, policy, setup }, tasks };
}

/**
 * T-38: a Roblox game's plan. There is no headless Roblox, so there are no
 * screenshots or input demos: every check is a named Lune spec the build gate
 * runs (tools/roblox/check.sh), and the reviewer judges the code and the spec
 * results (T-37's non-visual gates). Tasks follow the Roblox lanes: gameplay,
 * world, UI and data (the Producer's ROBLOX_LANES).
 */
export function robloxPlan(game: string, soul: GameSoul, style: StyleBible): BuildPlan {
  const slug = soul.kit.slug;
  const kit = robloxKitBySlug(slug);
  if (!kit) throw new Error(`no Roblox kit ${slug}`);
  const tasks: PlanTask[] = [];
  const add = (title: string, task: string, acceptance: string[], dependsOn: string[]) => {
    const id = `P-${String(tasks.length + 1).padStart(2, "0")}`;
    tasks.push({ id, title, task: oneLine(task).slice(0, 600), acceptance, dependsOn, mechanic: false });
    return id;
  };
  const rules = "Read KIT.md first (\"Where to add features\"): every rule goes in a pure module or Game.luau with a Lune spec in tests/, never only in a server script; keep Save.luau, MemoryStore.luau and Sessions.luau unchanged unless the task says so.";
  const start = add(
    "Make the kit yours",
    `Turn the Roblox starter kit (${soul.kit.label}) into "${soul.name}": put the title "${soul.name}" in the kit's shared config module and show it in the HUD. ${rules} Read .buildparty/GameSoul.md first.`,
    [`test: "Title.spec.luau" checks the game's title is "${soul.name}"`, "test: \"Save.spec.luau\" and every other kit spec still pass"],
    [],
  );
  const loop = add(
    "Core loop",
    `Make the core loop work from start to finish in the game's modules: ${soul.coreLoop} Pitch: ${soul.pitch} ${rules}`,
    [`test: "CoreLoop.spec.luau" plays one round of the core loop through the game's modules: ${soul.coreLoop}`],
    [start],
  );
  const mech = soul.mechanics.map((m, i) =>
    add(`Mechanic ${i + 1}`, `Add this mechanic and make it matter in the core loop: ${m} ${rules}`, [`test: "Mechanic${i + 1}.spec.luau" shows this mechanic working: ${m}`], [loop]),
  );
  const world = add(
    "World layout",
    `Shape the place for the core loop and the look: ${style.look}. Palette: ${style.palette.map((p) => `${p.hex} ${p.role}`).join(", ")}. Build new parts in the kit's layout module named in KIT.md, each with a stable name and a unique BPId attribute.`,
    ["test: \"BPIds.spec.luau\" checks every key part has a unique BPId attribute"],
    [loop],
  );
  add(
    "HUD and win screen",
    `Add the win condition and the end of a round: ${soul.winCondition} Show it in a client UI module (title, goal, a win message with a play-again prompt), with the logic in a pure module.`,
    [`test: "Win.spec.luau" checks the win condition ends the round: ${soul.winCondition}`],
    [...mech, world],
  );
  add(
    "Save progress",
    `Save each player's progress for this game through Save.luau (DataStore behind the kit's MemoryStore fake in specs): add the new fields with a data version bump and a migration from the kit's version.`,
    ["test: \"Save.spec.luau\" round-trips the new progress fields and migrates data saved by the kit's version"],
    [loop],
  );
  return {
    version: 1, engine: "roblox", game, gameSoul: ".buildparty/GameSoul.md", styleBible: ".buildparty/style-bible.md",
    kit: { slug, policy: "vendored", setup: `cp -r ${kitFolder(kit)}/. ${game}/` }, tasks,
  };
}

// ---------------------------------------------------------------- render and parse

export function renderGameSoul(s: GameSoul): string {
  const later = s.later.length ? s.later.map((l) => `- ${l}`).join("\n") : "- Nothing parked yet.";
  return `# ${s.name}

**Pitch:** ${s.pitch}

**Core loop (30s):** ${s.coreLoop}

## Mechanics (three at most)

${s.mechanics.map((m, i) => `${i + 1}. ${m}`).join("\n")}

## Feel

- **Tone:** ${s.tone}
- **Art direction:** ${s.artDirection}
- **Audio mood:** ${s.audioMood}

## Build

- **Engine:** ${s.engine ?? DEFAULT_ENGINE}
- **Genre:** ${s.genre}
- **Kit:** \`${s.kit.slug}\`: ${s.kit.label}
- **Camera:** ${s.camera}
- **Controls:** ${s.controls}
- **Players:** ${s.playerCount.min === s.playerCount.max ? s.playerCount.min : `${s.playerCount.min} to ${s.playerCount.max}`}
- **Platforms:** ${s.platforms.join(", ")}
- **Scope:** ${s.scope.size}, ${s.scope.playMinutes} minutes: ${s.scope.summary}
- **Win condition:** ${s.winCondition}
- **Not this:** ${s.notThis}

## Later

${later}

Written by the BuildParty question flow. Look and sound: [style-bible.md](style-bible.md). Build tasks: [plan.json](plan.json).
`;
}

export function renderStyleBible(b: StyleBible): string {
  const ul = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
  return `# Style bible: ${b.name}

**Look in one phrase:** ${b.look}

## Palette

${b.palette.map((p) => `- \`${p.hex}\` ${p.role}`).join("\n")}

## Shapes

${ul(b.shapes)}

## References

${ul(b.references)}

## Do

${ul(b.do)}

## Don't

${ul(b.dont)}

## Audio

- **Mood:** ${b.audioMood}
`;
}

function field(md: string, label: string, bullet = false): string {
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^${bullet ? "- " : ""}\\*\\*${esc}:\\*\\* (.*)$`, "m").exec(md);
  return m ? m[1].trim() : "";
}

function section(md: string, heading: string): string[] {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => l.trim().toLowerCase().startsWith(`## ${heading.toLowerCase()}`));
  if (start < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith("## ") || l.startsWith("# ")) break;
    const m = /^(?:- |\d+\. )(.*)$/.exec(l.trim());
    if (m) out.push(m[1].trim());
  }
  return out;
}

/** Read GameSoul.md back into fields. Missing fields come back empty so the schema reports them. */
export function parseGameSoul(md: string): GameSoul {
  const title = /^# (.+)$/m.exec(md)?.[1].trim() ?? "";
  const kitLine = field(md, "Kit", true);
  const kit = /^`([^`]+)`: (.*)$/.exec(kitLine);
  const players = /^(\d+)(?: to (\d+))?$/.exec(field(md, "Players", true));
  const scope = /^([a-z-]+), (\d+) minutes: (.*)$/.exec(field(md, "Scope", true));
  const later = section(md, "Later").filter((l) => l !== "Nothing parked yet.");
  return {
    // T-34: a GameSoul.md from before the engine line is a Godot game.
    // An unknown value stays as written, so the schema check names it.
    engine: (field(md, "Engine", true) || DEFAULT_ENGINE) as GameSoul["engine"],
    name: title,
    pitch: field(md, "Pitch"),
    genre: field(md, "Genre", true),
    coreLoop: field(md, "Core loop (30s)"),
    mechanics: section(md, "Mechanics"),
    tone: field(md, "Tone", true),
    artDirection: field(md, "Art direction", true),
    audioMood: field(md, "Audio mood", true),
    scope: scope
      ? { size: scope[1] as GameSoul["scope"]["size"], playMinutes: Number(scope[2]), summary: scope[3] }
      : ({} as GameSoul["scope"]),
    winCondition: field(md, "Win condition", true),
    notThis: field(md, "Not this", true),
    kit: kit ? { slug: kit[1], label: kit[2] } : ({} as GameSoul["kit"]),
    camera: field(md, "Camera", true),
    controls: field(md, "Controls", true),
    playerCount: (players ? { min: Number(players[1]), max: Number(players[2] ?? players[1]) } : {}) as GameSoul["playerCount"],
    platforms: field(md, "Platforms", true).split(",").map((p) => p.trim()).filter(Boolean) as GameSoul["platforms"],
    later,
  };
}

export function parseStyleBible(md: string): StyleBible {
  return {
    name: /^# Style bible: (.+)$/m.exec(md)?.[1].trim() ?? "",
    look: field(md, "Look in one phrase"),
    palette: section(md, "Palette").map((l) => {
      const m = /^`(#[0-9A-Fa-f]{6})` (.*)$/.exec(l);
      return m ? { hex: m[1], role: m[2] } : { hex: l, role: "" };
    }),
    shapes: section(md, "Shapes"),
    references: section(md, "References"),
    do: section(md, "Do"),
    dont: section(md, "Don't"),
    audioMood: field(md, "Mood", true),
  };
}

// ---------------------------------------------------------------- build + write

export async function buildOutputs(st: FlowState, model?: FlowModel): Promise<FlowOutputs> {
  const soul0 = scrubIp(draftGameSoul(st), st);
  const style0 = draftStyleBible(st, soul0);
  let rewrite: BriefRewrite | null = null;
  if (model) {
    try {
      rewrite = await model.writeBrief({ gameSoul: soul0, styleBible: style0, answers: st.answers });
    } catch (e) {
      process.stderr.write(`[flow] brief model failed, using the flow's own brief: ${(e as Error).message}\n`);
    }
  }
  let { soul, style } = mergeBrief(soul0, style0, rewrite, st);
  // Belt and braces: anything that fails the schema after the merge falls back to the draft.
  if (validate("gamesoul", soul).length) soul = soul0;
  if (validate("style-bible", style).length) style = { ...style0, name: soul.name };
  const kit = kitOf(st);
  const plan = buildPlan(st.game, soul, style, kit.policy);
  const files = {
    "GameSoul.md": renderGameSoul(soul),
    "style-bible.md": renderStyleBible(style),
    "plan.json": JSON.stringify(plan, null, 2) + "\n",
  };
  for (const [name, errs] of [
    ["GameSoul.md", validate("gamesoul", parseGameSoul(files["GameSoul.md"]))],
    ["style-bible.md", validate("style-bible", parseStyleBible(files["style-bible.md"]))],
    ["plan.json", validate("plan", plan)],
  ] as const) {
    if (errs.length) throw new Error(`flow produced an invalid ${name}: ${errs.join("; ")}`);
  }
  return { gameSoul: soul, styleBible: style, plan, files };
}

/** Write the three files into <gameDir>/.buildparty/. Returns their paths. */
export function writeOutputs(gameDir: string, out: FlowOutputs): string[] {
  const dir = join(gameDir, OUTPUT_DIR);
  mkdirSync(dir, { recursive: true });
  return Object.entries(out.files).map(([name, text]) => {
    const p = join(dir, name);
    writeFileSync(p, text);
    return p;
  });
}
