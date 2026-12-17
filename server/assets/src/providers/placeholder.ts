// The keyless provider: deterministic, palette-correct shapes plus a label,
// drawn as SVG and rendered with sharp. Same request, same bytes. Every shape
// uses a style-bible colour with crisp edges, so only the label's antialiasing
// adds in-between colours. Tests, CI and parties without image keys use it.
import sharp from "sharp";
import type { AssetProvider, ProviderImage, ProviderRequest, Style } from "../types.ts";

export const PLACEHOLDER_LICENSE = "BuildParty placeholder: drawn locally from the style bible, no third-party rights, free for any use";

/** mulberry32: a tiny seeded random generator. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** The palette colour that reads best on bg. */
function contrastOn(bg: string, palette: string[]): string {
  const lb = luminance(bg);
  let best = palette[0];
  let bestRatio = 0;
  for (const c of palette) {
    const l = luminance(c);
    const r = (Math.max(l, lb) + 0.05) / (Math.min(l, lb) + 0.05);
    if (r > bestRatio) [best, bestRatio] = [c, r];
  }
  return best;
}

/** Background first: a colour whose role says background, else the darkest or lightest. */
function background(style: Style): string {
  const bg = style.palette.find((p) => /background|sky|base|ground|floor|shadow/i.test(p.role));
  if (bg) return bg.hex;
  return [...style.palette].sort((a, b) => luminance(a.hex) - luminance(b.hex))[0].hex;
}

function label(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

export function placeholderSvg(req: ProviderRequest): string {
  const { width: w, height: h } = req.size;
  const r = rng(req.seed);
  const bg = background(req.style);
  const colours = req.style.palette.map((p) => p.hex);
  const others = colours.filter((c) => c !== bg);
  const pick = () => (others.length ? others[Math.floor(r() * others.length)] : bg);
  const ink = contrastOn(bg, colours);
  const parts: string[] = [];
  const font = (size: number, fill: string, x: number, y: number, text: string, anchor = "middle") =>
    `<text x="${x}" y="${y}" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="${size}" font-weight="bold" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`;

  switch (req.kind) {
    case "style-frame": {
      parts.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
      const ground = pick();
      const gy = Math.round(h * (0.62 + r() * 0.1));
      parts.push(`<rect x="0" y="${gy}" width="${w}" height="${h - gy}" fill="${ground}"/>`);
      // Scenery: hills or blocks behind, then platforms.
      for (let i = 0; i < 5; i++) {
        const c = pick();
        const x = Math.round(r() * w);
        const s = Math.round(h * (0.08 + r() * 0.18));
        parts.push(r() < 0.5 ? `<circle cx="${x}" cy="${gy}" r="${s}" fill="${c}"/>` : `<rect x="${x - s}" y="${gy - s * 2}" width="${s * 2}" height="${s * 2}" fill="${c}"/>`);
      }
      for (let i = 0; i < 3; i++) {
        const pw = Math.round(w * (0.12 + r() * 0.12));
        const px = Math.round(r() * (w - pw));
        const py = Math.round(gy - h * (0.15 + r() * 0.25));
        parts.push(`<rect x="${px}" y="${py}" width="${pw}" height="${Math.round(h * 0.03)}" fill="${pick()}"/>`);
      }
      // The player (a capsule) and one enemy (a triangle).
      const hero = contrastOn(ground, colours);
      const ps = Math.round(h * 0.09);
      const hx = Math.round(w * 0.28);
      parts.push(`<rect x="${hx}" y="${gy - ps * 2}" width="${ps}" height="${ps * 2}" rx="${Math.round(ps / 2)}" fill="${hero}"/>`);
      const ex = Math.round(w * (0.6 + r() * 0.25));
      parts.push(`<polygon points="${ex},${gy} ${ex + ps * 1.4},${gy} ${ex + ps * 0.7},${gy - ps * 1.4}" fill="${pick()}"/>`);
      // HUD: hearts and a score box.
      for (let i = 0; i < 3; i++) parts.push(`<rect x="${12 + i * 22}" y="12" width="16" height="16" fill="${hero}"/>`);
      parts.push(`<rect x="${w - 120}" y="10" width="108" height="22" fill="${ground}"/>`);
      // Palette strip and the label.
      const sw = Math.max(10, Math.round(w / 40));
      colours.forEach((c, i) => parts.push(`<rect x="${12 + i * (sw + 4)}" y="${h - sw - 40}" width="${sw}" height="${sw}" fill="${c}"/>`));
      parts.push(`<rect x="0" y="${h - 32}" width="${w}" height="32" fill="${bg}"/>`);
      parts.push(font(15, ink, 12, h - 11, label(`${req.style.look || req.style.name}: ${req.subject}`, Math.floor(w / 9)), "start"));
      break;
    }
    case "sprite": {
      if (!req.transparent) parts.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
      const body = pick();
      const bw = Math.round(w * (0.4 + r() * 0.15));
      const bh = Math.round(h * (0.4 + r() * 0.1));
      const bx = Math.round((w - bw) / 2);
      const by = Math.round(h * 0.38);
      parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${Math.round(bw / 4)}" fill="${body}"/>`);
      const head = pick();
      const hr = Math.round(w * 0.17);
      parts.push(`<circle cx="${w / 2}" cy="${by - hr * 0.6}" r="${hr}" fill="${head}"/>`);
      const eye = contrastOn(head, colours);
      const er = Math.max(2, Math.round(hr / 5));
      parts.push(`<rect x="${Math.round(w / 2 - hr / 2.5 - er)}" y="${Math.round(by - hr * 0.8)}" width="${er * 2}" height="${er * 2}" fill="${eye}"/>`);
      parts.push(`<rect x="${Math.round(w / 2 + hr / 2.5 - er)}" y="${Math.round(by - hr * 0.8)}" width="${er * 2}" height="${er * 2}" fill="${eye}"/>`);
      if (w >= 96) parts.push(font(Math.round(Math.min(h / 10, (bw * 1.6) / Math.max(4, (req.subject.split(/\s+/)[0] ?? "").slice(0, 8).length))), contrastOn(body, colours), w / 2, by + bh * 0.65, label(req.subject.split(/\s+/)[0] ?? "", 8)));
      break;
    }
    case "tile": {
      parts.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
      const a = pick();
      const b = pick();
      const cells = 4;
      const cw = w / cells;
      const ch = h / cells;
      for (let y = 0; y < cells; y++)
        for (let x = 0; x < cells; x++) {
          if ((x + y) % 2 === 0) parts.push(`<rect x="${Math.round(x * cw)}" y="${Math.round(y * ch)}" width="${Math.round(cw)}" height="${Math.round(ch)}" fill="${a}"/>`);
          if (r() < 0.3) parts.push(`<rect x="${Math.round(x * cw + cw / 3)}" y="${Math.round(y * ch + ch / 3)}" width="${Math.max(1, Math.round(cw / 3))}" height="${Math.max(1, Math.round(ch / 3))}" fill="${b}"/>`);
        }
      break;
    }
    case "ui": {
      if (!req.transparent) parts.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
      const fill = pick();
      const edge = contrastOn(fill, colours);
      const bw = Math.max(2, Math.round(h / 16));
      parts.push(`<rect x="0" y="0" width="${w}" height="${h}" rx="${Math.round(h / 5)}" fill="${edge}"/>`);
      parts.push(`<rect x="${bw}" y="${bw}" width="${w - bw * 2}" height="${h - bw * 2}" rx="${Math.round(h / 6)}" fill="${fill}"/>`);
      parts.push(font(Math.round(h / 3), edge, w / 2, h / 2 + h / 9, label(req.subject, Math.floor(w / (h / 4)))));
      break;
    }
    case "icon": {
      if (!req.transparent) parts.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
      const fill = pick();
      parts.push(`<circle cx="${w / 2}" cy="${h / 2}" r="${Math.round(Math.min(w, h) * 0.46)}" fill="${fill}"/>`);
      const inner = contrastOn(fill, colours);
      const s = Math.round(Math.min(w, h) * 0.22);
      parts.push(`<polygon points="${w / 2},${h / 2 - s} ${w / 2 + s},${h / 2} ${w / 2},${h / 2 + s} ${w / 2 - s},${h / 2}" fill="${inner}"/>`);
      break;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">${parts.join("")}</svg>`;
}

export class PlaceholderProvider implements AssetProvider {
  readonly id = "placeholder";
  readonly model = "placeholder-v1";
  available(): boolean {
    return true;
  }
  estimate(): number {
    return 0;
  }
  async generate(req: ProviderRequest): Promise<ProviderImage> {
    const bytes = await sharp(Buffer.from(placeholderSvg(req))).png({ compressionLevel: 9 }).toBuffer();
    return { bytes, provider: this.id, model: this.model, cost: 0, seed: req.seed, alpha: req.transparent, license: PLACEHOLDER_LICENSE };
  }
}
