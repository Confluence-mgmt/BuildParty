// UI-8 / AL-4: real style frames. For each style option the Art Director
// offers, pick 3 free library packs that fit it (style tags first, then any
// pack of the game's dimension), import a few of their assets into a scratch
// Godot project and render a kitbash scene in the option's palette
// (sandboxed Godot under a private Xvfb, kitbash.gd). A keyless run gives 3
// real frames at $0. Only an option no pack fits goes to the fallback (the
// T-25 router: a generated image when a key exists, else its placeholder).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { StyleFrame, StyleFrameContext, StyleFrameProvider, StyleOption } from "../../agents/producer/src/art-director.ts";
import type { Catalog } from "../catalog/catalog.ts";
import type { AssetCard } from "../catalog/types.ts";
import { importAsset } from "../tools/import.ts";
import { pinModelImports } from "../../sandbox/src/world-models.ts";
import { godotEnv } from "../../sandbox/src/godot-env.ts";
import { runGodot } from "../../sandbox/src/run.ts";
import { defaultBaseUrl } from "./style-frames.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const KITBASH_GD = join(HERE, "kitbash.gd");
export const WITH_DISPLAY = resolve(HERE, "../../../scripts/ci/with-display.sh");
export const FRAME_DIR = ".buildparty/style-frames";

/** Style tags each T-06 preset looks for in the library, best first. */
export const PRESET_TAGS: Record<string, string[]> = {
  pixel: ["pixel-art", "pixel", "retro"],
  flat: ["flat", "vector", "cartoon"],
  ink: ["hand-drawn", "ink", "sketch"],
  lowpoly: ["low-poly", "toy", "stylized"],
  retro: ["retro", "low-poly", "dungeon"],
  clay: ["stylized", "cartoon", "characters", "low-poly"],
};

/** Packs per frame and assets per pack (AL-4: three packs that fit the option). */
export const PACKS_PER_FRAME = 3;
export const ASSETS_PER_PACK = 2;

export interface KitbashPick {
  optionId: string;
  /** "<source>/<pack>" of each pack used. */
  packs: string[];
  cards: AssetCard[];
  /** How the packs were chosen: their style tags fit, or only the dimension did. */
  fit: "style" | "dimension" | "none";
}

const packKey = (c: AssetCard) => `${c.source}/${c.pack}`;
const usable = (c: AssetCard, dim: "2d" | "3d") =>
  (c.licenceClass === "A" || c.licenceClass === "B") &&
  (dim === "3d" ? c.kind === "3d" && c.formats.some((f) => f === "glb" || f === "gltf") : c.kind === "2d" && c.formats.includes("png"));

/**
 * The packs for each option. Packs whose style tags match the option's
 * preset rank first, then the rest of the dimension's packs; each option
 * starts from a different pack where the library allows, so the frames
 * differ in more than colour. Pure: same catalog, same picks.
 */
export function pickPacks(catalog: Pick<Catalog, "filter">, options: StyleOption[], dim: "2d" | "3d"): KitbashPick[] {
  const pool = catalog.filter({ licence: ["A", "B"] }).filter((c) => usable(c, dim));
  const byPack = new Map<string, AssetCard[]>();
  for (const c of pool) byPack.set(packKey(c), [...(byPack.get(packKey(c)) ?? []), c]);
  for (const cards of byPack.values()) cards.sort((a, b) => a.id.localeCompare(b.id));
  const packs = [...byPack.keys()].sort();
  const used = new Map<string, number>();
  return options.map((opt) => {
    const want = PRESET_TAGS[opt.basedOn] ?? [];
    const score = (p: string) => {
      const tags = new Set(byPack.get(p)!.flatMap((c) => [...c.styleTags, ...c.tags]));
      return want.reduce((s, t, i) => s + (tags.has(t) ? want.length - i : 0), 0);
    };
    const ranked = [...packs].sort((a, b) => score(b) - score(a) || (used.get(a) ?? 0) - (used.get(b) ?? 0) || a.localeCompare(b));
    const chosen = ranked.slice(0, PACKS_PER_FRAME);
    for (const p of chosen.slice(0, 1)) used.set(p, (used.get(p) ?? 0) + 1);
    const cards = chosen.flatMap((p) => byPack.get(p)!.slice(0, ASSETS_PER_PACK));
    const fit = chosen.length === 0 ? "none" : chosen.some((p) => score(p) > 0) ? "style" : "dimension";
    return { optionId: opt.id, packs: chosen, cards, fit };
  });
}

/** The option's palette as the scene's colours: background, ground, light, accent. */
export function scenePalette(opt: StyleOption): Record<"bg" | "ground" | "light" | "accent", string> {
  const p = opt.palette.map((c) => ({ hex: c.hex, role: c.role.toLowerCase() }));
  const find = (re: RegExp, i: number) => (p.find((c) => re.test(c.role)) ?? p[Math.min(i, p.length - 1)])!.hex;
  return {
    bg: find(/sky|background|bg|backdrop|shadow|night/, 0),
    ground: find(/ground|floor|grass|terrain|base|earth/, 1),
    light: find(/light|highlight|sun|glow/, 2),
    accent: find(/accent|hero|player|pop|danger|enemy/, 3),
  };
}

export interface KitbashOptions {
  catalog: Catalog;
  gameDir: string;
  /** Godot binary (default GODOT or BP_GODOT). */
  godot?: string;
  /** For options no pack fits (the router: generated with a key, else a placeholder). */
  fallback?: StyleFrameProvider;
  urlFor?: (file: string) => string;
  /** Wall-clock cap for the import plus the render, ms. */
  timeoutMs?: number;
  log?: (line: string) => void;
  tmpRoot?: string;
}

/** What one kitbash run made (for logs and tests). */
export interface KitbashRun {
  picks: KitbashPick[];
  rendered: string[];
  fallback: string[];
  costUsd: 0;
}

export class KitbashStyleFrames implements StyleFrameProvider {
  runs: KitbashRun[] = [];

  constructor(private o: KitbashOptions) {}

  async frames(options: StyleOption[], ctx?: StyleFrameContext): Promise<StyleFrame[]> {
    const dim = ctx?.dim === "2d" ? "2d" : "3d";
    const picks = pickPacks(this.o.catalog, options, dim);
    const real = picks.filter((p) => p.cards.length > 0);
    const out = new Map<string, StyleFrame>();
    const rendered: string[] = [];
    if (real.length) {
      const files = await this.render(options, real, dim);
      for (const p of real) {
        const file = files.get(p.optionId);
        if (!file) continue;
        const i = options.findIndex((o) => o.id === p.optionId);
        rendered.push(file);
        out.set(p.optionId, {
          optionId: p.optionId,
          url: (this.o.urlFor ?? ((f: string) => new URL(f, defaultBaseUrl(this.o.gameDir)).href))(file),
          alt: `Style ${String.fromCharCode(97 + i)}: ${options[i]!.label}, built from ${p.packs.map((k) => k.split("/")[1]).join(", ")}`,
          file,
          provider: "kitbash",
        });
      }
    }
    const missing = options.filter((o) => !out.has(o.id));
    const fallback: string[] = [];
    if (missing.length && this.o.fallback) {
      for (const f of await this.o.fallback.frames(missing, ctx)) {
        out.set(f.optionId, f);
        if (f.file) fallback.push(f.file);
      }
    }
    this.runs.push({ picks, rendered, fallback, costUsd: 0 });
    return options.map((o) => out.get(o.id)).filter((f): f is StyleFrame => !!f);
  }

  /** One scratch project, one import, one render run for every option. Returns option id to game-relative PNG. */
  private async render(options: StyleOption[], picks: KitbashPick[], dim: "2d" | "3d"): Promise<Map<string, string>> {
    const godot = this.o.godot ?? process.env.GODOT ?? process.env.BP_GODOT;
    const got = new Map<string, string>();
    if (!godot) {
      this.o.log?.("kitbash: no Godot binary (set GODOT), using the fallback frames");
      return got;
    }
    const scratch = mkdtempSync(join(this.o.tmpRoot ?? tmpdir(), "bp-kitbash-"));
    const genv = godotEnv({}, { templates: false, tmpRoot: this.o.tmpRoot });
    try {
      writeFileSync(
        join(scratch, "project.godot"),
        `config_version=5\n\n[application]\n\nconfig/name="bp-kitbash"\n\n[display]\n\nwindow/size/viewport_width=960\nwindow/size/viewport_height=540\n\n[rendering]\n\nrenderer/rendering_method="gl_compatibility"\n`,
      );
      copyFileSync(KITBASH_GD, join(scratch, "kitbash.gd"));
      const res = new Map<string, { res: string; card: AssetCard }>();
      for (const card of new Map(picks.flatMap((p) => p.cards.map((c) => [c.id, c] as const))).values()) {
        try {
          const r = await importAsset({ catalog: this.o.catalog, gameDir: scratch, id: card.id });
          res.set(card.id, { res: r.resPath, card });
        } catch (e) {
          this.o.log?.(`kitbash: skipped ${card.id}: ${(e as Error).message}`);
        }
      }
      const models = [...res.values()].filter((x) => x.card.kind === "3d").map((x) => x.res.replace(/^res:\/\//, ""));
      if (models.length) pinModelImports(scratch, models);
      const shots = join(scratch, "shots");
      mkdirSync(shots, { recursive: true });
      const jobs = picks.map((p) => {
        const opt = options.find((o) => o.id === p.optionId)!;
        return {
          id: p.optionId,
          out: join(shots, `style-${p.optionId}.png`),
          dim,
          pixel: opt.basedOn === "pixel",
          palette: scenePalette(opt),
          ambient: opt.basedOn === "retro" ? 0.25 : 0.6,
          sun: opt.basedOn === "retro" ? 0.7 : opt.basedOn === "clay" ? 0.9 : 1.2,
          items: p.cards
            .filter((c) => res.has(c.id))
            .map((c, i) => ({ res: res.get(c.id)!.res, tint: i === 0, tile: /tile|ground|floor|grass/i.test(c.name), hframes: c.sheet?.frames ?? 1 })),
        };
      });
      writeFileSync(join(scratch, "kitbash.json"), JSON.stringify(jobs));
      const timeoutMs = this.o.timeoutMs ?? 240_000;
      const run = async (cmd: string, args: string[], kind: "import" | "worker") => {
        const child = runGodot(kind, cmd, args, {
          env: genv.env,
          cwd: scratch,
          ...(kind === "worker" ? { write: [scratch, genv.env.HOME!], read: [dirname(resolve(godot)), dirname(WITH_DISPLAY)] } : {}),
          limits: { timeoutMs },
          log: this.o.log,
        });
        let tail = "";
        const keep = (d: Buffer) => (tail = (tail + d.toString("utf8")).slice(-3000));
        child.stdout.on("data", keep);
        child.stderr.on("data", keep);
        await new Promise<void>((done) => {
          child.once("close", () => done());
          child.once("error", () => done());
        });
        return { code: child.exitCode, why: child.killedBy, tail };
      };
      const imp = await run(godot, ["--headless", "--path", scratch, "--import"], "import");
      if (imp.code !== 0) this.o.log?.(`kitbash: import exited ${imp.code}${imp.why ? ` (${imp.why})` : ""}: ${imp.tail.split("\n").slice(-6).join(" | ")}`);
      const godotArgs = ["--path", scratch, "--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy", "-s", "res://kitbash.gd"];
      const [cmd, args] = process.env.DISPLAY ? [godot, godotArgs] : ["bash", [WITH_DISPLAY, godot, ...godotArgs]];
      const r = await run(cmd, args, "worker");
      if (process.env.BP_KITBASH_DEBUG) this.o.log?.(`kitbash: import: ${imp.tail}\nrender: ${r.tail}`);
      if (r.code !== 0) this.o.log?.(`kitbash: render exited ${r.code}${r.why ? ` (${r.why})` : ""}: ${r.tail.split("\n").slice(-8).join(" | ")}`);
      for (const j of jobs) {
        if (!existsSync(j.out) || j.items.length === 0) continue;
        const rel = `${FRAME_DIR}/style-${j.id}.png`;
        const dest = join(this.o.gameDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, readFileSync(j.out));
        got.set(j.id, rel);
      }
    } finally {
      genv.dispose();
      rmSync(scratch, { recursive: true, force: true });
    }
    return got;
  }
}
