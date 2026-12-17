// fal.ai, FLUX.1 [schnell] (POST https://fal.run/fal-ai/flux/schnell).
// Checked against fal.ai/docs/model-api-reference/image-generation-api/flux-schnell
// on 2026-12-17: Authorization "Key $FAL_KEY", image_size presets, seed,
// output_format png, images[0].url, $0.003 per megapixel rounded up.
// FLUX.1 [schnell] weights are Apache-2.0 and fal states commercial use is included.
// No native transparency: the router keys out the background for sprites.
import type { AssetProvider, ProviderImage, ProviderRequest } from "../types.ts";

export const FAL_LICENSE = "FLUX.1 [schnell] (Apache-2.0) on fal.ai: commercial use allowed";
const PER_MEGAPIXEL = 0.003;

export interface FalOptions {
  apiKey?: string;
  model?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** fal's preset closest to the wanted aspect, with its pixel size. */
export function falSize(w: number, h: number): { preset: string; width: number; height: number } {
  const ratio = w / h;
  if (ratio > 1.6) return { preset: "landscape_16_9", width: 1024, height: 576 };
  if (ratio > 1.15) return { preset: "landscape_4_3", width: 1024, height: 768 };
  if (ratio < 1 / 1.6) return { preset: "portrait_16_9", width: 576, height: 1024 };
  if (ratio < 1 / 1.15) return { preset: "portrait_4_3", width: 768, height: 1024 };
  return { preset: "square_hd", width: 1024, height: 1024 };
}

export class FalFlux implements AssetProvider {
  readonly id = "fal";
  readonly model: string;
  private key?: string;
  private fetchFn: typeof fetch;
  private timeoutMs: number;

  constructor(o: FalOptions = {}) {
    this.key = o.apiKey ?? process.env.FAL_KEY;
    this.model = o.model ?? "fal-ai/flux/schnell";
    this.fetchFn = o.fetch ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 120_000;
  }

  available(): boolean {
    return !!this.key;
  }

  estimate(req: ProviderRequest): number {
    const s = falSize(req.size.width, req.size.height);
    return Math.ceil((s.width * s.height) / 1_000_000) * PER_MEGAPIXEL;
  }

  async generate(req: ProviderRequest): Promise<ProviderImage> {
    if (!this.key) throw new Error("FAL_KEY is not set");
    const size = falSize(req.size.width, req.size.height);
    const res = await this.fetchFn(`https://fal.run/${this.model}`, {
      method: "POST",
      headers: { Authorization: `Key ${this.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: req.prompt,
        image_size: size.preset,
        num_images: 1,
        seed: req.seed,
        output_format: "png",
        enable_safety_checker: true,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`fal ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as { images?: { url?: string }[]; seed?: number; has_nsfw_concepts?: boolean[] };
    if (json.has_nsfw_concepts?.[0]) throw new Error("fal: the safety checker blanked the image");
    const url = json.images?.[0]?.url;
    if (!url) throw new Error("fal: no image url in the response");
    let bytes: Buffer;
    if (url.startsWith("data:")) bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    else {
      const img = await this.fetchFn(url, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!img.ok) throw new Error(`fal: image download ${img.status}`);
      bytes = Buffer.from(await img.arrayBuffer());
    }
    return { bytes, provider: this.id, model: this.model, cost: this.estimate(req), seed: json.seed ?? req.seed, alpha: false, license: FAL_LICENSE };
  }
}
