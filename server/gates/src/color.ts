// T-54c: colour distance for the code-first look checks. A frame's dominant
// colours are compared with the style bible's palette by CIEDE2000 (the
// perceptual colour difference standard), so "close to the palette" passes
// and only a gross departure (neon pink against a muted night palette) fails.
// No dependencies. Formulas: Sharma, Wu, Dalal, "The CIEDE2000
// Color-Difference Formula" (2005); sRGB to Lab with the D65 white point.
import type { Pixels, Rgb } from "./png.ts";

export type Lab = [number, number, number];

/**
 * Mean CIEDE2000 distance at or under which a frame counts as on palette.
 * About "clearly the same colour family" (2 is barely visible, 10 is a
 * noticeably different shade, 30+ a different colour). Calibrated in T-54c
 * part 2 (docs/worker-eval-results.md).
 */
export const PALETTE_NEAR_DE = 12;
/** Mean distance above which the look is a gross violation (a must failure, decided by code). */
export const PALETTE_GROSS_DE = 30;

function linear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** sRGB (0 to 255) to CIE L*a*b* (D65). */
export function rgbToLab([r8, g8, b8]: Rgb): Lab {
  const r = linear(r8);
  const g = linear(g8);
  const b = linear(b8);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** CIEDE2000 colour difference between two Lab colours (kL = kC = kH = 1). */
export function deltaE2000([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hp = (b: number, a: number) => {
    if (b === 0 && a === 0) return 0;
    const h = deg(Math.atan2(b, a));
    return h >= 0 ? h : h + 360;
  };
  const h1p = hp(b1, a1p);
  const h2p = hp(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else hbarp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos(rad(hbarp - 30)) +
    0.24 * Math.cos(rad(2 * hbarp)) +
    0.32 * Math.cos(rad(3 * hbarp + 6)) -
    0.2 * Math.cos(rad(4 * hbarp - 63));
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const RC = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(rad(2 * dTheta)) * RC;
  return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}

/** CIEDE2000 between two sRGB colours. */
export function deltaERgb(a: Rgb, b: Rgb): number {
  return deltaE2000(rgbToLab(a), rgbToLab(b));
}

export interface Dominant {
  rgb: Rgb;
  /** Share of the frame's pixels in this colour bucket (0 to 1). */
  share: number;
}

/**
 * The frame's dominant colours: pixels bucketed at 4 bits per channel, the
 * biggest buckets (mean colour each) until they cover `cover` of the frame or
 * `max` colours. Large frames are sampled on a grid.
 */
export function dominantColours(px: Pixels, opts: { max?: number; cover?: number } = {}): Dominant[] {
  const max = opts.max ?? 12;
  const cover = opts.cover ?? 0.9;
  const n = px.width * px.height;
  if (!n) return [];
  const step = n > 400_000 ? 3 : n > 100_000 ? 2 : 1;
  const count = new Uint32Array(4096);
  const sum = new Float64Array(4096 * 3);
  let total = 0;
  for (let y = 0; y < px.height; y += step) {
    for (let x = 0; x < px.width; x += step) {
      const i = (y * px.width + x) * 3;
      const r = px.rgb[i];
      const g = px.rgb[i + 1];
      const b = px.rgb[i + 2];
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      count[k]++;
      sum[k * 3] += r;
      sum[k * 3 + 1] += g;
      sum[k * 3 + 2] += b;
      total++;
    }
  }
  const keys = [...count.keys()].filter((k) => count[k] > 0).sort((a, b) => count[b] - count[a]);
  const out: Dominant[] = [];
  let covered = 0;
  for (const k of keys) {
    if (out.length >= max || covered >= cover) break;
    const c = count[k];
    out.push({ rgb: [Math.round(sum[k * 3] / c), Math.round(sum[k * 3 + 1] / c), Math.round(sum[k * 3 + 2] / c)], share: c / total });
    covered += c / total;
  }
  return out;
}

export interface PaletteMatch extends Dominant {
  nearest: Rgb;
  deltaE: number;
}

export interface PaletteDistance {
  /** Share-weighted mean CIEDE2000 of the dominant colours to their nearest palette colour. */
  mean: number;
  /** Share of the dominant pixels further than PALETTE_GROSS_DE from every palette colour (0 to 1). */
  farShare: number;
  dominant: PaletteMatch[];
}

/** How far a frame's dominant colours sit from a palette. An empty palette is distance 0. */
export function paletteDistance(px: Pixels, palette: Rgb[], opts: { max?: number; cover?: number } = {}): PaletteDistance {
  const dom = dominantColours(px, opts);
  if (!palette.length || !dom.length) return { mean: 0, farShare: 0, dominant: dom.map((d) => ({ ...d, nearest: d.rgb, deltaE: 0 })) };
  const labs = palette.map(rgbToLab);
  const dominant = dom.map((d) => {
    const lab = rgbToLab(d.rgb);
    let best = 0;
    let bestDe = Infinity;
    labs.forEach((p, i) => {
      const de = deltaE2000(lab, p);
      if (de < bestDe) {
        bestDe = de;
        best = i;
      }
    });
    return { ...d, nearest: palette[best], deltaE: bestDe };
  });
  const weight = dominant.reduce((s, d) => s + d.share, 0);
  const mean = dominant.reduce((s, d) => s + d.share * d.deltaE, 0) / weight;
  const farShare = dominant.filter((d) => d.deltaE > PALETTE_GROSS_DE).reduce((s, d) => s + d.share, 0) / weight;
  return { mean, farShare, dominant };
}

export interface BlankFacts {
  blank: boolean;
  /** Share of the frame taken by its single biggest colour bucket. */
  topShare: number;
  /** Distinct colour buckets with at least 0.1% of the frame. */
  colours: number;
}

/**
 * A frame is blank when one colour bucket covers 99.5% of it or it has fewer
 * than 2 visible colours: nothing a player could see.
 */
export function blankFrame(px: Pixels): BlankFacts {
  const dom = dominantColours(px, { max: 4096, cover: 1 });
  const topShare = dom[0]?.share ?? 1;
  const colours = dom.filter((d) => d.share >= 0.001).length;
  return { blank: topShare >= 0.995 || colours < 2, topShare, colours };
}

/** `#rrggbb` for messages. */
export function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
