// OpenAI Images API (POST /v1/images/generations), GPT Image models.
// Checked against developers.openai.com/api/reference/resources/images on
// 2026-12-17: gpt-image-1 was shut down on 2026-10-23; the gpt-image-2.5
// models take background "transparent" with png output and return b64_json.
// OpenAI's terms assign output to the customer, so commercial use is allowed.
import type { AssetProvider, ProviderImage, ProviderRequest } from "../types.ts";

export const OPENAI_LICENSE = "OpenAI output: owned by the customer under OpenAI's terms (commercial use allowed)";

/** Guess, not a published number: dollars per low-quality image. Override with OPENAI_IMAGE_COST_USD. */
const COST_GUESS = { square: 0.02, wide: 0.03 };

export interface OpenAIOptions {
  apiKey?: string;
  model?: string;
  quality?: "low" | "medium" | "high";
  fetch?: typeof fetch;
  costPerImage?: number;
  timeoutMs?: number;
}

/** The nearest of the sizes every GPT Image model accepts. */
export function openaiSize(w: number, h: number): string {
  const ratio = w / h;
  if (ratio > 1.2) return "1536x1024";
  if (ratio < 1 / 1.2) return "1024x1536";
  return "1024x1024";
}

export class OpenAIImages implements AssetProvider {
  readonly id = "openai-images";
  readonly model: string;
  private key?: string;
  private quality: string;
  private fetchFn: typeof fetch;
  private costPerImage?: number;
  private timeoutMs: number;

  constructor(o: OpenAIOptions = {}) {
    this.key = o.apiKey ?? process.env.OPENAI_API_KEY;
    this.model = o.model ?? process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.5-flare";
    this.quality = o.quality ?? "low";
    this.fetchFn = o.fetch ?? fetch;
    const envCost = Number(process.env.OPENAI_IMAGE_COST_USD);
    this.costPerImage = o.costPerImage ?? (Number.isFinite(envCost) && envCost > 0 ? envCost : undefined);
    this.timeoutMs = o.timeoutMs ?? 180_000;
  }

  available(): boolean {
    return !!this.key;
  }

  estimate(req: ProviderRequest): number {
    return this.costPerImage ?? (openaiSize(req.size.width, req.size.height) === "1024x1024" ? COST_GUESS.square : COST_GUESS.wide);
  }

  async generate(req: ProviderRequest): Promise<ProviderImage> {
    if (!this.key) throw new Error("OPENAI_API_KEY is not set");
    const body = {
      model: this.model,
      prompt: req.prompt,
      n: 1,
      size: openaiSize(req.size.width, req.size.height),
      quality: this.quality,
      output_format: "png",
      background: req.transparent ? "transparent" : "opaque",
    };
    // References go to the edits endpoint as URLs (JSON `images: [{image_url}]`,
    // checked against developers.openai.com images/edit on 2026-12-17).
    const refs = req.references ?? [];
    const url = refs.length ? "https://api.openai.com/v1/images/edits" : "https://api.openai.com/v1/images/generations";
    const payload = refs.length ? { ...body, images: refs.slice(0, 16).map((image_url) => ({ image_url })) } : body;
    const res = await this.fetchFn(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`openai-images ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as { data?: { b64_json?: string }[]; model?: string };
    const b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new Error("openai-images: no b64_json in the response");
    return {
      bytes: Buffer.from(b64, "base64"),
      provider: this.id,
      model: json.model ?? this.model,
      cost: this.estimate(req),
      // The Images API takes no seed; record the router's for the manifest.
      seed: req.seed,
      alpha: req.transparent,
      license: OPENAI_LICENSE,
    };
  }
}
