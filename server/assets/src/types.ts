// Shapes shared by the asset router, its providers and its callers (the Art
// Director's style frames, the asset-maker agent, the CLI).
import type { ContentLevel } from "../../safety/src/levels.ts";
import type { LibraryRecord } from "../tools/types.ts";

export const KINDS = ["style-frame", "sprite", "tile", "ui", "icon"] as const;
export type AssetKind = (typeof KINDS)[number];

/** The parts of a style bible an image needs. */
export interface Style {
  name: string;
  look: string;
  palette: { hex: string; role: string }[];
  shapes: string[];
  do: string[];
  dont: string[];
}

export interface GenerateRequest {
  kind: AssetKind;
  /** What to draw, in plain words. The style is added by the router. */
  prompt: string;
  /** The group's style bible: markdown (style-bible.md) or already parsed. */
  styleBible: string | Style;
  /** Wanted pixel size of the final file. Defaults per kind (see DEFAULT_SIZE). */
  size?: { width: number; height: number };
  /** Transparent background (sprites, icons, UI). Defaults per kind. */
  transparent?: boolean;
  /** File name without extension; made from the prompt when missing. */
  name?: string;
  /** Fixed seed; derived from the request when missing (placeholder and fal honour it). */
  seed?: number;
  /** T-31: content level for this image (default: the router's, else none). */
  contentLevel?: ContentLevel;
  /**
   * T-52 (Rosebud's fix): reference images to edit from, as https URLs or
   * paths inside the game folder. Paths are flattened onto white and served
   * as URLs; base64 / data: references are refused (models ignored them).
   */
  references?: string[];
}

/** What a provider hands back before post-processing. */
export interface ProviderImage {
  /** Encoded image bytes (PNG, JPEG or WebP). */
  bytes: Buffer;
  provider: string;
  model: string;
  /** US dollars actually charged (or the provider's published rate). */
  cost: number;
  seed: number;
  /** True when the provider already returned a transparent background. */
  alpha: boolean;
  license: string;
}

export interface ProviderRequest {
  kind: AssetKind;
  /** The full prompt: subject plus style. */
  prompt: string;
  style: Style;
  /** Size to ask the provider for (it may round to what it supports). */
  size: { width: number; height: number };
  transparent: boolean;
  seed: number;
  /** The subject alone, for the placeholder's label. */
  subject: string;
  /** https URLs of reference images (never base64). */
  references?: string[];
}

export interface AssetProvider {
  readonly id: string;
  readonly model: string;
  /** False when the provider's key is missing: the router skips it. */
  available(): boolean;
  /** Dollars one image of this request will cost at most. */
  estimate(req: ProviderRequest): number;
  generate(req: ProviderRequest): Promise<ProviderImage>;
}

/** One line of games/<slug>/.buildparty/assets.json. */
export interface AssetRecord {
  id: string;
  kind: AssetKind;
  /** Path relative to the game folder, e.g. assets/generated/sprite/hero.png. */
  file: string;
  /** res:// path Godot loads it by (missing for style frames, which Godot ignores). */
  resPath?: string;
  provider: string;
  model: string;
  prompt: string;
  seed: number;
  cost: number;
  license: string;
  width: number;
  height: number;
  transparent: boolean;
  /** sha256 of the style bible parts the image followed, for reuse. */
  styleHash: string;
  /** sha256 of kind + prompt + style + size + transparent: the reuse key. */
  key: string;
  createdAt: string;
  /** Why the router fell back, when it did (no key, budget, provider error). */
  note?: string;
}

export interface Manifest {
  version: 1;
  assets: AssetRecord[];
  /** T-52: assets imported from the free catalog, with licence class and credit. */
  library?: LibraryRecord[];
}

export const DEFAULT_SIZE: Record<AssetKind, { width: number; height: number }> = {
  "style-frame": { width: 768, height: 512 },
  sprite: { width: 128, height: 128 },
  tile: { width: 64, height: 64 },
  ui: { width: 256, height: 96 },
  icon: { width: 64, height: 64 },
};

export const DEFAULT_TRANSPARENT: Record<AssetKind, boolean> = {
  "style-frame": false,
  sprite: true,
  tile: false,
  ui: true,
  icon: true,
};
