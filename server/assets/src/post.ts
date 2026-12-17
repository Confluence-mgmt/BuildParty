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
 * Simple alpha key: the average of the four corner pixels is the background;
 * pixels within `tolerance` (0..441, RGB distance) become transparent, and a
 * band just above it is feathered so edges stay soft.
 */
export async function keyOutBackground(bytes: Buffer, tolerance = 48): Promise<Buffer> {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;
  const at = (x: number, y: number) => (y * w + x) * channels;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, i) => s + data[i + c], 0) / 4);
  const feather = tolerance * 1.5;
  for (let i = 0; i < data.length; i += channels) {
    const d = Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);
    if (d <= tolerance) data[i + 3] = 0;
    else if (d < feather) data[i + 3] = Math.min(data[i + 3], Math.round((255 * (d - tolerance)) / (feather - tolerance)));
  }
  return sharp(data, { raw: { width: w, height: h, channels } }).png().toBuffer();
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
