// Shapes of the free asset catalog (T-52): one card per asset, with the
// licence class that decides where the asset may go (docs/decisions/0052).

/**
 * A remixable (CC0, OFL fonts), B credit (CC-BY 3.0/4.0), C private only
 * (Fab, Mixamo, paid, uploads), X refused (NC, ND, SA, GPL art, unknown, NoAI).
 */
export type LicenceClass = "A" | "B" | "C" | "X";

export const ASSET_KINDS = ["2d", "3d", "audio", "font", "texture"] as const;
export type CatalogKind = (typeof ASSET_KINDS)[number];

export const SOURCES = ["kenney", "quaternius", "polyhaven", "ambientcg", "community", "upload"] as const;
export type SourceId = (typeof SOURCES)[number];

/** One file of an asset, as stored in the ObjectStore. */
export interface CardFile {
  /** Path inside the pack, slash separated (e.g. "Models/GLB format/barrel.glb"). */
  path: string;
  /** ObjectStore key of the bytes. */
  key: string;
  sha256: string;
  bytes: number;
  /** Format group this file belongs to ("glb", "gltf", "png", "ogg"...). */
  format: string;
  /** A file the main one needs (glTF .bin and textures, extra texture maps). */
  dependency?: boolean;
}

export interface SheetInfo {
  frameWidth: number;
  frameHeight: number;
  frames: number;
  fps: number;
}

export interface AssetCard {
  /** "<source>/<pack>/<name>", lower case, stable across rebuilds. */
  id: string;
  source: SourceId;
  pack: string;
  name: string;
  /** Page a person can open to see the asset or pack on its site. */
  pageUrl: string;
  /** SPDX id ("CC0-1.0", "CC-BY-4.0", "OFL-1.1") or LicenseRef-* for C. */
  spdx: string;
  licenceClass: Exclude<LicenceClass, "X">;
  author: string;
  /** The line shown in credits; required for class B. */
  credit: string;
  kind: CatalogKind;
  tags: string[];
  styleTags: string[];
  /** Formats on offer, best first for Godot ("glb", "gltf", "obj", "png", "ogg", "wav"). */
  formats: string[];
  files: CardFile[];
  /** ObjectStore key of a preview image, when there is one. */
  preview?: string;
  /** Triangles for 3D, pixels for 2D and textures, seconds for audio when known. */
  size?: { triangles?: number; width?: number; height?: number; seconds?: number; bytes: number };
  sheet?: SheetInfo;
  /** Source-specific attribution rule (Poly Haven API terms). */
  attribution?: string;
}

/** A catalog file: every accepted card plus what was refused and why. */
export interface CatalogIndex {
  version: 1;
  builtAt: string;
  cards: AssetCard[];
  refused: { source: string; pack: string; reason: string }[];
}
