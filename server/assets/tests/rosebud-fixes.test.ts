// T-52: the six fixes from Rosebud's asset pipeline write-up
// (lab.rosebud.ai/engineering/building-ai-asset-pipeline) on the image router.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { flattenToWhite, isBlank, keyOutBackground } from "../src/post.ts";
import { OpenAIImages } from "../src/providers/openai.ts";
import { AssetRouter } from "../src/router.ts";
import { buildPrompt, parseStyle } from "../src/style.ts";
import type { ProviderImage, ProviderRequest } from "../src/types.ts";
import { BIBLE, FakeProvider, flatSprite, tempGame } from "./helpers.ts";

const px = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

test("background removal floods from the corners: a background-coloured eye inside the figure stays", async () => {
  // White backdrop, green body, white eye in the middle of the body.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#ffffff"/><rect x="16" y="16" width="32" height="32" fill="#2d6a4f"/><rect x="28" y="28" width="8" height="8" fill="#ffffff"/></svg>`;
  const out = await keyOutBackground(await sharp(Buffer.from(svg)).png().toBuffer());
  assert.equal((await px(out, 2, 2))[3], 0, "backdrop gone");
  assert.equal((await px(out, 20, 20))[3], 255, "body kept");
  assert.deepEqual(await px(out, 31, 31), [255, 255, 255, 255], "white eye kept (a global colour key would erase it)");
});

test("transparent references are flattened onto white", async () => {
  const clear = await sharp({ create: { width: 4, height: 4, channels: 4, background: "#00000000" } }).png().toBuffer();
  assert.deepEqual(await px(await flattenToWhite(clear), 1, 1), [255, 255, 255, 255]);
});

test('every transparent prompt says "no drop shadows"', () => {
  assert.match(buildPrompt("sprite", "a knight", parseStyle(BIBLE), true), /No drop shadows/);
  assert.doesNotMatch(buildPrompt("tile", "grass", parseStyle(BIBLE), false), /drop shadows/);
});

test("blank outputs are rejected: the router retries, then moves on", async () => {
  const clear = await sharp({ create: { width: 256, height: 256, channels: 4, background: "#00000000" } }).png().toBuffer();
  const flat = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#336699" } }).png().toBuffer();
  assert.match((await isBlank(clear, true))!, /pixels are visible/);
  // A 64x64 coin on a 256x256 transparent canvas (6% coverage) is a real sprite.
  const coin = await sharp({ create: { width: 256, height: 256, channels: 4, background: "#00000000" } })
    .composite([{ input: await sharp({ create: { width: 64, height: 64, channels: 4, background: "#f2c14e" } }).png().toBuffer(), left: 96, top: 96 }])
    .png()
    .toBuffer();
  assert.equal(await isBlank(coin, true), undefined, "small sprite kept");
  assert.match((await isBlank(flat, false))!, /one flat colour/);
  assert.equal(await isBlank(await flatSprite(), false), undefined);

  class Blank extends FakeProvider {
    override async generate(req: ProviderRequest): Promise<ProviderImage> {
      const r = await super.generate(req);
      return { ...r, bytes: clear, alpha: true };
    }
  }
  const blank = new Blank("blank", { alpha: true, cost: 0.05 });
  const good = new FakeProvider("good", { cost: 0.02 });
  const router = new AssetRouter({ gameDir: tempGame(), providers: [blank, good], log: () => {}, retryDelayMs: 0, only: "" });
  const r = await router.generate({ kind: "sprite", prompt: "knight", styleBible: BIBLE });
  assert.equal(blank.calls.length, 2, "one try plus one retry");
  assert.equal(r.provider, "good");
  assert.match(r.note!, /blank output/);
  assert.equal(Math.round(router.budget.spent * 100) / 100, 0.12, "blank answers are paid for: 2 x $0.05 + $0.02");
});

test("references go to the provider as URLs: game files are flattened and served, base64 is refused", async () => {
  const game = tempGame();
  mkdirSync(join(game, "assets"), { recursive: true });
  writeFileSync(join(game, "assets/hero.png"), await sharp({ create: { width: 8, height: 8, channels: 4, background: "#ff000080" } }).png().toBuffer());
  const p = new FakeProvider("p");
  const router = new AssetRouter({ gameDir: game, providers: [p], log: () => {}, only: "", baseUrl: "https://party.example/game-files/glow-caves/" });
  await router.generate({ kind: "sprite", prompt: "hero, walking", styleBible: BIBLE, references: ["assets/hero.png", "https://cdn.example/ref.png"] });
  const refs = p.calls[0].references!;
  assert.equal(refs[1], "https://cdn.example/ref.png");
  assert.match(refs[0], /^https:\/\/party\.example\/game-files\/glow-caves\/\.buildparty\/refs\/[0-9a-f]{16}\.png$/);
  const saved = join(game, refs[0].replace("https://party.example/game-files/glow-caves/", ""));
  assert.equal((await px(readFileSync(saved), 0, 0))[3], 255, "flattened, no alpha left");
  assert.ok(existsSync(join(game, ".buildparty/refs/.gdignore")), "Godot skips the refs folder");
  await assert.rejects(router.generate({ kind: "sprite", prompt: "x", styleBible: BIBLE, references: ["data:image/png;base64,AAAA"] }), /https URLs/);
  await assert.rejects(router.generate({ kind: "sprite", prompt: "x", styleBible: BIBLE, references: ["../../etc/passwd"] }), /not a file in the game/);
  const outside = join(tempGame("outside"), "secret.png");
  mkdirSync(join(outside, ".."), { recursive: true });
  writeFileSync(outside, readFileSync(join(game, "assets/hero.png")));
  symlinkSync(outside, join(game, "assets/link.png"));
  await assert.rejects(router.generate({ kind: "sprite", prompt: "y", styleBible: BIBLE, references: ["assets/link.png"] }), /not a file in the game/, "symlink out of the game refused");
  // No public https base URL: local references are dropped with a note, not sent.
  const local = new FakeProvider("local");
  const r2 = await new AssetRouter({ gameDir: game, providers: [local], log: () => {}, only: "", baseUrl: "http://localhost:2567/game-files/glow-caves/" }).generate({ kind: "sprite", prompt: "z", styleBible: BIBLE, references: ["assets/hero.png"] });
  assert.equal(local.calls[0].references, undefined);
  assert.match(r2.note!, /BP_ASSET_BASE_URL/);

  // OpenAI gets them on the edits endpoint as image_url objects.
  const sent: { url: string; body: { images?: { image_url: string }[] } }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ data: [{ b64_json: (await flatSprite()).toString("base64") }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const oa = new OpenAIImages({ apiKey: "k", fetch: fake });
  await oa.generate({ ...p.calls[0] });
  assert.equal(sent[0].url, "https://api.openai.com/v1/images/edits");
  assert.deepEqual(sent[0].body.images, refs.map((image_url) => ({ image_url })));
  await oa.generate({ ...p.calls[0], references: undefined });
  assert.equal(sent[1].url, "https://api.openai.com/v1/images/generations");
});

test("files are written through temp names unique per call, so parallel workers never collide", async () => {
  const game = tempGame();
  const routers = [1, 2, 3, 4].map(() => new AssetRouter({ gameDir: game, providers: [], log: () => {}, only: "" }));
  await Promise.all(routers.map((r, i) => r.generate({ kind: "icon", prompt: `gem ${i}`, styleBible: BIBLE })));
  const left = readdirSync(join(game, "assets/generated/icon")).filter((n) => n.includes(".tmp-"));
  assert.deepEqual(left, [], "no temp files left");
  assert.ok(readFileSync(join(game, ".buildparty/assets.json"), "utf8").length > 0);
});
