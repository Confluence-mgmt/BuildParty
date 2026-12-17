import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { AssetProvider, ProviderImage, ProviderRequest } from "../src/types.ts";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");

export const BIBLE = `# Style bible: Glow Caves

**Look in one phrase:** Glowing pixel caves

## Palette

- \`#0B1026\` cave background
- \`#7CF5C8\` mushroom glow
- \`#F2F2F2\` text and highlights
- \`#5A3E8C\` rock

## Shapes

- 16x16 tiles
- Round mushroom caps

## References

- Night aquariums

## Do

- Make light the brightest thing

## Don't

- No gradients

## Audio

- **Mood:** calm drips and low hum
`;

export const PALETTE = ["#0B1026", "#7CF5C8", "#F2F2F2", "#5A3E8C"];

/** An empty game folder in a temp dir. */
export function tempGame(name = "glow-caves"): string {
  return join(mkdtempSync(join(tmpdir(), "bp-assets-")), name);
}

/** A copy of games/smoke (a real Godot project). */
export function smokeCopy(): string {
  const dir = tempGame("smoke");
  cpSync(join(REPO, "games/smoke"), dir, { recursive: true, filter: (s) => basename(s) !== ".godot" });
  return dir;
}

/** A solid image with a coloured square in the middle, like a provider's flat-background sprite. */
export async function flatSprite(w = 512, h = 512, bg = "#ffffff", fg = "#7cf5c8"): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${bg}"/><rect x="${w / 4}" y="${h / 4}" width="${w / 2}" height="${h / 2}" fill="${fg}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** A scripted paid provider: fails `failures` times, then returns a flat sprite. */
export class FakeProvider implements AssetProvider {
  calls: ProviderRequest[] = [];
  constructor(
    readonly id: string,
    private o: { key?: boolean; cost?: number; failures?: number; alpha?: boolean } = {},
  ) {}
  get model() {
    return `${this.id}-model`;
  }
  available() {
    return this.o.key ?? true;
  }
  estimate() {
    return this.o.cost ?? 0.02;
  }
  async generate(req: ProviderRequest): Promise<ProviderImage> {
    this.calls.push(req);
    if ((this.o.failures ?? 0) >= this.calls.length) throw new Error(`${this.id} is down`);
    return { bytes: await flatSprite(), provider: this.id, model: this.model, cost: this.o.cost ?? 0.02, seed: req.seed, alpha: this.o.alpha ?? false, license: `${this.id} test license` };
  }
}

/** Counts of each exact RGB colour among opaque pixels. */
export async function colourCounts(png: Buffer): Promise<{ counts: Map<string, number>; opaque: number; transparent: number; width: number; height: number }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const counts = new Map<string, number>();
  let opaque = 0;
  let transparent = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) {
      transparent++;
      continue;
    }
    if (data[i + 3] < 255) continue;
    opaque++;
    const hex = "#" + [data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return { counts, opaque, transparent, width: info.width, height: info.height };
}

export function paletteShare(c: { counts: Map<string, number>; opaque: number }): number {
  let n = 0;
  for (const p of PALETTE) n += c.counts.get(p) ?? 0;
  return n / Math.max(1, c.opaque);
}
