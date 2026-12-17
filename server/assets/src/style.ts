// Reading the style bible and turning a request into a provider prompt.
import { createHash } from "node:crypto";
import { parseStyleBible } from "../../flow/src/outputs.ts";
import type { AssetKind, GenerateRequest, Style } from "./types.ts";
import { imageLevelRule, type ContentLevel } from "../../safety/src/levels.ts";

const HEX = /#[0-9a-f]{6}\b/gi;

/**
 * The style from style-bible.md (T-06's format). If the palette section is
 * hand-edited out of shape, every #rrggbb code in the file is used instead.
 */
export function parseStyle(md: string): Style {
  const b = parseStyleBible(md);
  let palette = b.palette.filter((p) => /^#[0-9a-f]{6}$/i.test(p.hex)).map((p) => ({ hex: p.hex.toUpperCase(), role: p.role }));
  if (palette.length === 0) palette = [...new Set((md.match(HEX) ?? []).map((h) => h.toUpperCase()))].map((hex) => ({ hex, role: "" }));
  if (palette.length === 0) throw new Error("style bible has no #rrggbb palette colours");
  return { name: b.name, look: b.look, palette, shapes: b.shapes, do: b.do, dont: b.dont };
}

export function toStyle(s: GenerateRequest["styleBible"]): Style {
  return typeof s === "string" ? parseStyle(s) : s;
}

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function styleHash(s: Style): string {
  return sha256(JSON.stringify([s.look, s.palette.map((p) => p.hex), s.shapes, s.do, s.dont]));
}

/** A 31-bit seed from any text, so the same request draws the same image. */
export function seedFrom(text: string): number {
  return parseInt(sha256(text).slice(0, 8), 16) & 0x7fffffff;
}

const FRAMING: Record<AssetKind, string> = {
  "style-frame": "A finished in-game screenshot mockup showing the player, the ground, one enemy or object and the HUD, so a group of friends can judge the look.",
  sprite: "A single game sprite, centred, whole figure visible, no scenery, no text, no border.",
  tile: "A seamless square game tile texture that repeats on every edge, seen straight on, no text, no border.",
  ui: "A game UI element (button or panel) seen flat, no text unless asked, no border around the image.",
  icon: "A single game icon, centred, bold readable silhouette at small sizes, no text.",
};

/** The prompt every real provider gets: subject, framing, style rules, palette. */
export function buildPrompt(kind: AssetKind, subject: string, s: Style, transparent: boolean, level?: ContentLevel): string {
  const lines = [
    `${FRAMING[kind]}`,
    `Subject: ${subject.trim()}`,
    s.look && `Art style: ${s.look}.`,
    `Use only this palette: ${s.palette.map((p) => (p.role ? `${p.hex} (${p.role})` : p.hex)).join(", ")}.`,
    s.shapes.length > 0 && `Shapes: ${s.shapes.join("; ")}.`,
    s.do.length > 0 && `Do: ${s.do.join("; ")}.`,
    s.dont.length > 0 && `Don't: ${s.dont.join("; ")}.`,
    transparent ? "Transparent background. No drop shadows, no ground shadow, no outer glow." : kind === "sprite" || kind === "icon" ? "Plain flat background in one colour." : "",
    "Original artwork: no existing characters, logos, brands or text from other games.",
    // T-31: the party's content level.
    level ? imageLevelRule(level) : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** A file name from the prompt: lower-case words joined by dashes. */
export function slugify(text: string, max = 40): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return s || "asset";
}
