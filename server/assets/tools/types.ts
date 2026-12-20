// One library line in games/<slug>/.buildparty/assets.json (`library`),
// next to the router's generated `assets`.
import type { CatalogKind, LicenceClass, SourceId } from "../catalog/types.ts";

export interface LibraryRecord {
  /** Catalog id, "<source>/<pack>/<name>". */
  id: string;
  kind: CatalogKind;
  source: SourceId;
  pack: string;
  name: string;
  format: string;
  /** Main file, relative to the game folder. */
  file: string;
  resPath: string;
  /** SpriteFrames .tres for a sprite sheet. */
  spriteFrames?: string;
  /** Every file copied (main first). */
  files: string[];
  spdx: string;
  licenceClass: Exclude<LicenceClass, "X">;
  author: string;
  /** Credit line; must be shown for class B. */
  credit: string;
  pageUrl: string;
  /** Source rule to credit it (Poly Haven), shown with the credits. */
  attribution?: string;
  sha256: string;
  importedAt: string;
  /** UI-8: recoloured copies (tools/recolour.ts); each file is also in `files`. */
  variants?: { file: string; resPath: string; swaps: { from: string; to: string }[] }[];
}
