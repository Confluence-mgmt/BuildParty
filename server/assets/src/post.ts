// Post-processing every provider image goes through: background key-out for
// transparent kinds the provider drew on a flat colour, trim, power-of-two
// tiles, fit to the wanted size, PNG out.
import sharp from "sharp";
import type { AssetKind } from "./types.ts";

/** The power of two nearest to n, kept between 8 and 2048. */
export function pow2(n: number): number {
  const p = 2 ** Math.round(Math.log2(Math.max(1, n)));
  return Math.min(2048, Math.max(8, p));
}

/** The final pixel size for a kind: tiles snap to powers of two. */
export function finalSize(kind: AssetKind, size: { width: number; height: number }): { width: number; height: number } {
  return kind === "tile" ? { width: pow2(size.width), height: pow2(size.height) } : { ...size };
}

/**
 * Background removal by flood fill from the four corners (Rosebud's fix):
 * starting at each corner, neighbours within `tolerance` (0..441, RGB
 * distance) of that corner's colour become transparent and the fill goes on
 * through them; a band just above it at the fill's edge is feathered so
 * edges stay soft. Colours like the background inside the figure (a white
 * eye on a white backdrop) are not reached, so they stay opaque.
 */
export async function keyOutBackground(bytes: Buffer, tolerance = 48): Promise<Buffer> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;
  const feather = tolerance * 1.5;
  const seen = new Uint8Array(w * h);
  for (const [cx, cy] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    const c0 = (cy * w + cx) * channels;
    const bg = [data[c0], data[c0 + 1], data[c0 + 2]];
    if (seen[cy * w + cx]) continue;
    const stack = [cy * w + cx];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p]) continue;
      const i = p * channels;
      const d = Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);
      if (d >= feather) continue;
      seen[p] = 1;
      if (d > tolerance) {
        // Edge band: soften, but do not fill through it.
        data[i + 3] = Math.min(data[i + 3], Math.round((255 * (d - tolerance)) / (feather - tolerance)));
        continue;
      }
      data[i + 3] = 0;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) stack.push(p - 1);
      if (x < w - 1) stack.push(p + 1);
      if (y > 0) stack.push(p - w);
      if (y < h - 1) stack.push(p + w);
    }
  }
  return sharp(data, { raw: { width: w, height: h, channels } }).png().toBuffer();
}

/** A reference image with transparency, flattened onto white (models misread alpha as black). */
export async function flattenToWhite(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes).flatten({ background: "#ffffff" }).png().toBuffer();
}

/**
 * A provider answer that is blank (Rosebud's fix): one flat colour, or, when
 * transparency was asked, almost nothing visible (under 0.5% of pixels with
 * alpha above 16, so a small coin on a big transparent canvas still counts).
 * Rosebud also requires 5 KB; flat-colour pixel art compresses below that, so
 * we test the pixels instead of the byte count.
 */
export async function isBlank(bytes: Buffer, transparent: boolean): Promise<string | undefined> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  let visible = 0;
  const first = [data[0], data[1], data[2], data[3]];
  let flat = true;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 16) visible++;
    if (flat && (Math.abs(data[i] - first[0]) > 2 || Math.abs(data[i + 1] - first[1]) > 2 || Math.abs(data[i + 2] - first[2]) > 2 || (transparent && Math.abs(data[i + 3] - first[3]) > 2))) flat = false;
  }
  if (transparent && visible / n < 0.005) return `blank output: only ${((100 * visible) / n).toFixed(2)}% of pixels are visible`;
  if (flat) return "blank output: the image is one flat colour";
  return undefined;
}

export interface PostOptions {
  kind: AssetKind;
  size: { width: number; height: number };
  transparent: boolean;
  /** The provider already returned real transparency. */
  alpha: boolean;
  /** "nearest" keeps flat colours (placeholder, pixel art); default lanczos3. */
  kernel?: "nearest" | "lanczos3";
}

export interface PostResult {
  png: Buffer;
  width: number;
  height: number;
}

export async function postProcess(bytes: Buffer, o: PostOptions): Promise<PostResult> {
  let img = bytes;
  if (o.transparent && !o.alpha) img = await keyOutBackground(img);
  const target = finalSize(o.kind, o.size);
  let pipe = sharp(img);
  if (o.transparent) {
    // Trim the empty border so sprites sit tight; a fully empty image stays as is.
    try {
      img = await sharp(img).trim({ threshold: 1 }).png().toBuffer();
      pipe = sharp(img);
    } catch {
      pipe = sharp(img);
    }
    pipe = pipe.resize(target.width, target.height, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: o.kernel ?? "lanczos3" });
  } else {
    pipe = pipe.flatten({ background: "#000000" }).resize(target.width, target.height, { fit: "cover", position: "centre", kernel: o.kernel ?? "lanczos3" });
  }
  const png = await pipe.png({ compressionLevel: 9 }).toBuffer();
  const meta = await sharp(png).metadata();
  return { png, width: meta.width!, height: meta.height! };
}
