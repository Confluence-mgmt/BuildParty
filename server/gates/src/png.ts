// Minimal PNG reader for the screenshots Godot writes (8-bit RGB or RGBA,
// not interlaced). Used for cheap pixel facts: is the frame blank, and how
// much of it sits near a style bible's palette. No dependencies.
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export interface Pixels {
  width: number;
  height: number;
  /** RGB triples, row by row. */
  rgb: Uint8Array;
}

export function readPng(file: string): Pixels {
  return decodePng(readFileSync(file));
}

export function decodePng(data: Buffer): Pixels {
  if (data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < data.length) {
    const len = data.readUInt32BE(pos);
    const kind = data.toString("latin1", pos + 4, pos + 8);
    const body = data.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      colorType = body[9];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) {
        throw new Error(`unsupported PNG (depth ${depth}, color type ${colorType}, interlace ${body[12]})`);
      }
    } else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const off = y * (stride + 1);
    const filter = raw[off];
    for (let x = 0; x < stride; x++) {
      const v = raw[off + 1 + x];
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let p = v;
      if (filter === 1) p = v + a;
      else if (filter === 2) p = v + b;
      else if (filter === 3) p = v + ((a + b) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[x] = p & 0xff;
    }
    for (let x = 0; x < width; x++) {
      rgb.set(cur.subarray(x * bpp, x * bpp + 3), (y * width + x) * 3);
    }
    prev.set(cur);
  }
  return { width, height, rgb };
}

export type Rgb = [number, number, number];

/** `#1c2138` style hex codes found in a text (a style bible's palette). */
export function paletteFrom(text: string): Rgb[] {
  return [...text.matchAll(/#([0-9a-fA-F]{6})\b/g)].map((m) => {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as Rgb;
  });
}

/** Share of pixels within `tolerance` (RGB distance) of any palette colour. */
export function paletteShare(px: Pixels, palette: Rgb[], tolerance = 60): number {
  if (!palette.length) return 1;
  const n = px.width * px.height;
  if (!n) return 0;
  let near = 0;
  const t2 = tolerance * tolerance;
  for (let i = 0; i < n; i++) {
    const r = px.rgb[i * 3];
    const g = px.rgb[i * 3 + 1];
    const b = px.rgb[i * 3 + 2];
    for (const [pr, pg, pb] of palette) {
      if ((r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2 <= t2) {
        near++;
        break;
      }
    }
  }
  return near / n;
}

/** Number of distinct colours (capped), to tell a blank frame from a picture. */
export function distinctColours(px: Pixels, cap = 64): number {
  const seen = new Set<number>();
  for (let i = 0; i < px.width * px.height && seen.size < cap; i++) {
    seen.add((px.rgb[i * 3] << 16) | (px.rgb[i * 3 + 1] << 8) | px.rgb[i * 3 + 2]);
  }
  return seen.size;
}
