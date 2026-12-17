// Request and response shapes for the paid providers, on a mocked fetch.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { FalFlux, falSize } from "../src/providers/fal.ts";
import { OpenAIImages, openaiSize } from "../src/providers/openai.ts";
import { parseStyle } from "../src/style.ts";
import type { ProviderRequest } from "../src/types.ts";
import { BIBLE, flatSprite } from "./helpers.ts";

const req: ProviderRequest = { kind: "sprite", prompt: "PROMPT", subject: "bat", style: parseStyle(BIBLE), size: { width: 128, height: 128 }, transparent: true, seed: 42 };

function mockFetch(routes: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const h = routes[String(url)];
    if (!h) return new Response("not found", { status: 404 });
    return h();
  }) as typeof fetch;
  return { f, calls };
}

describe("openai-images", () => {
  it("skips cleanly without OPENAI_API_KEY", async () => {
    const p = new OpenAIImages({ apiKey: "" });
    assert.equal(p.available(), false);
    await assert.rejects(p.generate(req), /OPENAI_API_KEY/);
  });

  it("asks for a transparent png and decodes b64_json", async () => {
    const png = await flatSprite(64, 64);
    const { f, calls } = mockFetch({ "https://api.openai.com/v1/images/generations": () => Response.json({ data: [{ b64_json: png.toString("base64") }], model: "gpt-image-2.5-flare" }) });
    const p = new OpenAIImages({ apiKey: "sk-test", fetch: f });
    const img = await p.generate(req);
    assert.ok(img.bytes.equals(png));
    assert.equal(img.alpha, true);
    assert.equal(img.provider, "openai-images");
    assert.ok(img.cost > 0 && img.cost < 0.1);
    const body = JSON.parse(String(calls[0].init?.body));
    assert.equal(body.background, "transparent");
    assert.equal(body.output_format, "png");
    assert.equal(body.size, "1024x1024");
    assert.equal(body.quality, "low");
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer sk-test");
  });

  it("surfaces API errors", async () => {
    const { f } = mockFetch({ "https://api.openai.com/v1/images/generations": () => new Response('{"error":"bad"}', { status: 400 }) });
    await assert.rejects(new OpenAIImages({ apiKey: "k", fetch: f }).generate(req), /openai-images 400/);
  });

  it("maps sizes to the supported ones", () => {
    assert.equal(openaiSize(768, 512), "1536x1024");
    assert.equal(openaiSize(64, 64), "1024x1024");
    assert.equal(openaiSize(512, 900), "1024x1536");
  });
});

describe("fal (FLUX schnell)", () => {
  it("skips cleanly without FAL_KEY", () => {
    assert.equal(new FalFlux({ apiKey: "" }).available(), false);
  });

  it("sends the seed and downloads the image", async () => {
    const png = await flatSprite(64, 64);
    const { f, calls } = mockFetch({
      "https://fal.run/fal-ai/flux/schnell": () => Response.json({ images: [{ url: "https://v3.fal.media/files/x.png" }], seed: 42, has_nsfw_concepts: [false] }),
      "https://v3.fal.media/files/x.png": () => new Response(new Uint8Array(png)),
    });
    const img = await new FalFlux({ apiKey: "fal-test", fetch: f }).generate(req);
    assert.ok(img.bytes.equals(png));
    assert.equal(img.alpha, false, "no native transparency: the router keys it out");
    assert.equal(img.seed, 42);
    assert.equal(img.cost, 0.006, "1024x1024 rounds up to 2 megapixels at $0.003");
    const body = JSON.parse(String(calls[0].init?.body));
    assert.equal(body.seed, 42);
    assert.equal(body.image_size, "square_hd");
    assert.equal(body.output_format, "png");
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Key fal-test");
  });

  it("accepts a data URI and refuses a blanked image", async () => {
    const png = await flatSprite(16, 16);
    const ok = mockFetch({ "https://fal.run/fal-ai/flux/schnell": () => Response.json({ images: [{ url: `data:image/png;base64,${png.toString("base64")}` }], seed: 1 }) });
    assert.ok((await new FalFlux({ apiKey: "k", fetch: ok.f }).generate(req)).bytes.equals(png));
    const nsfw = mockFetch({ "https://fal.run/fal-ai/flux/schnell": () => Response.json({ images: [{ url: "data:," }], seed: 1, has_nsfw_concepts: [true] }) });
    await assert.rejects(new FalFlux({ apiKey: "k", fetch: nsfw.f }).generate(req), /safety/);
  });

  it("picks the nearest preset", () => {
    assert.equal(falSize(768, 512).preset, "landscape_4_3");
    assert.equal(falSize(1920, 1080).preset, "landscape_16_9");
    assert.equal(falSize(64, 64).preset, "square_hd");
  });
});
