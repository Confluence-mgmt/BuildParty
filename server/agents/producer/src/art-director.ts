// The Art Director: three text style options for the group to vote on, then
// the style bible for the winner. Sonnet writes the options when a model is
// set; without one (or past the spend cap) the options are T-06's presets for
// the kit's dimension. Every model option is re-checked (no named IP, palette
// shape, list sizes) and a bad one is replaced by an unused preset.
// Image style frames come from a StyleFrameProvider: server/assets (T-25)
// draws one per option (placeholder images without image keys).
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { findIp, oneLine } from "../../../flow/src/guard.ts";
import type { Dim } from "../../../flow/src/kits.ts";
import { validate } from "../../../flow/src/schema.ts";
import { stylesFor, type ArtStyle } from "../../../flow/src/style.ts";
import type { GameSoul, StyleBible } from "../../../flow/src/types.ts";
import { MODELS, SpendMeter, systemPrompt, type ParseClient } from "./model.ts";

export interface StyleOption {
  id: string;
  /** One line the group votes on. */
  label: string;
  /** The T-06 preset it builds on (palette and rules fall back to it). */
  basedOn: string;
  look: string;
  palette: { hex: string; role: string }[];
  shapes: string[];
  references: string[];
  do: string[];
  dont: string[];
}

export interface StyleRequest {
  pitch: string;
  tone: string;
  kitLabel: string;
  dim: Dim;
  presets: ArtStyle[];
}

export interface ArtDirectorModel {
  /** Three style options, or null to use the presets. */
  styleOptions(req: StyleRequest): Promise<Omit<StyleOption, "id">[] | null>;
}

/** A picture of a style option, shown on the Board as an image card. */
export interface StyleFrame {
  optionId: string;
  url: string;
  alt: string;
  /** Path in the game folder (T-25 fills it). */
  file?: string;
  provider?: string;
}

/** What the frames should show: the picked idea, so the frames look like this game. */
export interface StyleFrameContext {
  pitch: string;
  tone: string;
  dim: Dim;
}

export interface StyleFrameProvider {
  frames(options: StyleOption[], ctx?: StyleFrameContext): Promise<StyleFrame[]>;
}

/** No pictures: the options are text only (the default when nothing is wired). */
export class NoStyleFrames implements StyleFrameProvider {
  async frames(): Promise<StyleFrame[]> {
    return [];
  }
}

export function presetOption(p: ArtStyle, id: string): StyleOption {
  return {
    id,
    label: p.label,
    basedOn: p.id,
    look: p.label,
    palette: p.palette.map((c) => ({ ...c })),
    shapes: [...p.shapes],
    references: [...p.references],
    do: [...p.do],
    dont: [...p.dont],
  };
}

const okLine = (v: unknown, min = 3, max = 160): v is string =>
  typeof v === "string" && oneLine(v).length >= min && oneLine(v).length <= max && !findIp(v);
const okList = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 1 && v.length <= 6 && v.every((x) => okLine(x));

/** Problems with a model-written option; empty when it is usable. */
export function checkOption(o: Omit<StyleOption, "id">, dim: Dim): string[] {
  const errs: string[] = [];
  if (!okLine(o.label, 5, 120)) errs.push("label");
  if (!okLine(o.look, 5, 120)) errs.push("look");
  if (!stylesFor(dim).some((p) => p.id === o.basedOn)) errs.push("basedOn");
  if (!Array.isArray(o.palette) || o.palette.length < 3 || o.palette.length > 8) errs.push("palette size");
  else if (!o.palette.every((p) => /^#[0-9a-f]{6}$/i.test(p.hex) && okLine(p.role, 2, 60))) errs.push("palette entries");
  for (const k of ["shapes", "references", "do", "dont"] as const) if (!okList(o[k])) errs.push(k);
  return errs;
}

export class ArtDirector {
  constructor(private model?: ArtDirectorModel, private framesProvider: StyleFrameProvider = new NoStyleFrames()) {}

  /** Exactly three options, ids s1..s3. The first is the recommended one. */
  async options(req: StyleRequest, recommendedPreset?: string): Promise<{ options: StyleOption[]; frames: StyleFrame[] }> {
    const presets = [...req.presets];
    if (recommendedPreset) presets.sort((a, b) => Number(b.id === recommendedPreset) - Number(a.id === recommendedPreset));
    let drafts: Omit<StyleOption, "id">[] = [];
    if (this.model) {
      try {
        drafts = ((await this.model.styleOptions(req)) ?? []).filter((d) => checkOption(d, req.dim).length === 0);
      } catch (e) {
        process.stderr.write(`[art-director] model failed, using presets: ${(e as Error).message}\n`);
      }
    }
    const used = new Set(drafts.map((d) => d.label.toLowerCase()));
    for (const p of presets) {
      if (drafts.length >= 3) break;
      if (!used.has(p.label.toLowerCase())) drafts.push(presetOption(p, ""));
    }
    const options = drafts.slice(0, 3).map((d, i) => ({ ...d, label: oneLine(d.label), look: oneLine(d.look), id: `s${i + 1}` }));
    let frames: StyleFrame[] = [];
    try {
      frames = await this.framesProvider.frames(options, { pitch: req.pitch, tone: req.tone, dim: req.dim });
    } catch (e) {
      // Pictures help the vote but never block it.
      process.stderr.write(`[art-director] style frames failed, voting on text only: ${(e as Error).message}\n`);
    }
    return { options, frames };
  }

  /**
   * The style bible for the winning option: the flow's bible (name, audio)
   * with the option's look, palette and rules. Falls back to the flow's own
   * bible if the merge breaks the T-06 schema.
   */
  styleBible(option: StyleOption, flowBible: StyleBible, soul: GameSoul): StyleBible {
    const b: StyleBible = {
      name: soul.name,
      look: option.look,
      palette: option.palette.map((p) => ({ hex: p.hex.toUpperCase(), role: oneLine(p.role) })),
      shapes: option.shapes.map(oneLine),
      references: option.references.map(oneLine),
      do: option.do.map(oneLine),
      dont: option.dont.map(oneLine),
      audioMood: flowBible.audioMood,
    };
    return validate("style-bible", b).length ? flowBible : b;
  }
}

// ---------------------------------------------------------------- Claude

const Hex = z.object({ hex: z.string(), role: z.string() });
const OptionSchema = z.object({
  label: z.string(),
  basedOn: z.string(),
  look: z.string(),
  palette: z.array(Hex),
  shapes: z.array(z.string()),
  references: z.array(z.string()),
  do: z.array(z.string()),
  dont: z.array(z.string()),
});
const OptionsSchema = z.object({ options: z.array(OptionSchema) });

/** Sonnet writes the three options in one structured call. */
export class ClaudeArtDirectorModel implements ArtDirectorModel {
  calls = 0;
  private system = systemPrompt("art-director");
  constructor(private meter: SpendMeter, private client: ParseClient) {}

  async styleOptions(req: StyleRequest): Promise<Omit<StyleOption, "id">[] | null> {
    if (!this.meter.canSpend()) return null;
    this.calls++;
    const res = await this.client.parse({
      model: MODELS.artDirector,
      max_tokens: 4000,
      system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: zodOutputFormat(OptionsSchema) },
      messages: [
        {
          role: "user",
          content: [
            "Write exactly three distinct art style options for this game, for a group of friends to vote on.",
            `<game>\nPitch: ${req.pitch}\nTone: ${req.tone}\nStarter kit: ${req.kitLabel} (${req.dim})\n</game>`,
            "Each option builds on one preset (basedOn = its id) and may change the palette and rules to fit the pitch.",
            `<presets>\n${req.presets.map((p) => `${p.id}: ${p.label}. Palette ${p.palette.map((c) => `${c.hex} ${c.role}`).join(", ")}`).join("\n")}\n</presets>`,
            "label: one plain line under 100 characters. look: one phrase. palette: 3 to 8 hex colours each with its role. shapes, references, do, dont: 2 to 4 short lines each.",
            "Never name a commercial game, character, studio or brand anywhere: describe the look in your own words.",
          ].join("\n"),
        },
      ],
    });
    this.meter.add(MODELS.artDirector, res.usage);
    if (res.stop_reason === "refusal" || !res.parsed_output) return null;
    return res.parsed_output.options;
  }
}
