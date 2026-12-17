// T-25 acceptance (ci): router choice by kind and key, budget, retry,
// fallback, reuse, post-processing, Godot import and the manifest.
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AssetBudget } from "../src/budget.ts";
import { readManifest } from "../src/manifest.ts";
import { AssetRouter } from "../src/router.ts";
import { BIBLE, colourCounts, FakeProvider, tempGame } from "./helpers.ts";

const quiet = { log: () => {}, retryDelayMs: 0, only: "" };

describe("asset router", () => {
  it("keyless: every kind comes from the placeholder, recorded in the manifest", async () => {
    const game = tempGame();
    const r = new AssetRouter({ gameDir: game, providers: [new FakeProvider("openai-images", { key: false }), new FakeProvider("fal", { key: false })], ...quiet });
    for (const kind of ["style-frame", "sprite", "tile", "ui", "icon"] as const) {
      const a = await r.generate({ kind, prompt: `a ${kind} for the cave`, styleBible: BIBLE });
      assert.equal(a.provider, "placeholder");
      assert.equal(a.cost, 0);
      assert.ok(existsSync(a.path));
      assert.match(a.note ?? "", /no image key/);
    }
    const m = readManifest(game);
    assert.equal(m.assets.length, 5);
    for (const a of m.assets) {
      for (const k of ["file", "provider", "model", "prompt", "seed", "cost", "license"] as const) assert.ok(a[k] !== undefined && a[k] !== "", `${a.id} has ${k}`);
    }
    assert.equal(r.budget.spent, 0);
  });

  it("T-31: the party's content level goes into every image prompt and the reuse key", async () => {
    const openai = new FakeProvider("openai-images", { alpha: true });
    let level: "everyone" | "teen" | "mature" = "everyone";
    const game = tempGame();
    const r = new AssetRouter({ gameDir: game, providers: [openai], contentLevel: () => level, ...quiet });
    await r.generate({ kind: "sprite", prompt: "cave bat", styleBible: BIBLE });
    assert.match(openai.calls[0]!.prompt, /Suitable for all ages: cartoon style, no blood/);
    // Same subject at another level is a new image, not a reuse of the all-ages one.
    level = "mature";
    const b = await r.generate({ kind: "sprite", prompt: "cave bat", styleBible: BIBLE });
    assert.equal(b.reused, false);
    assert.match(openai.calls[1]!.prompt, /Mature game: .*no nudity/);
    // No level set (older callers): no level line, same keys as before.
    const plain = new FakeProvider("openai-images", { alpha: true });
    await new AssetRouter({ gameDir: tempGame(), providers: [plain], ...quiet }).generate({ kind: "sprite", prompt: "cave bat", styleBible: BIBLE });
    assert.ok(!/Suitable for|Mature game/.test(plain.calls[0]!.prompt));
  });

  it("picks the preferred provider with a key for the kind", async () => {
    const openai = new FakeProvider("openai-images", { alpha: true });
    const fal = new FakeProvider("fal");
    const r = new AssetRouter({ gameDir: tempGame(), providers: [fal, openai], ...quiet });
    assert.equal((await r.generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE })).provider, "openai-images");
    assert.equal((await r.generate({ kind: "tile", prompt: "cave floor", styleBible: BIBLE })).provider, "fal");
    assert.equal(r.budget.spent, 0.04);
  });

  it("uses whichever key exists", async () => {
    const r = new AssetRouter({ gameDir: tempGame(), providers: [new FakeProvider("openai-images", { key: false }), new FakeProvider("fal")], ...quiet });
    assert.equal((await r.generate({ kind: "style-frame", prompt: "cave", styleBible: BIBLE })).provider, "fal");
  });

  it("retries once, then moves to the next provider", async () => {
    const openai = new FakeProvider("openai-images", { failures: 2 });
    const fal = new FakeProvider("fal");
    const r = new AssetRouter({ gameDir: tempGame(), providers: [openai, fal], ...quiet });
    const a = await r.generate({ kind: "sprite", prompt: "bat", styleBible: BIBLE });
    assert.equal(openai.calls.length, 2, "first try plus one retry");
    assert.equal(a.provider, "fal");
    assert.match(a.note ?? "", /openai-images try 2: openai-images is down/);
    assert.equal(r.budget.spent, 0.02, "the failed provider costs nothing");
  });

  it("a retry that works stays with the provider", async () => {
    const openai = new FakeProvider("openai-images", { failures: 1, alpha: true });
    const r = new AssetRouter({ gameDir: tempGame(), providers: [openai], ...quiet });
    assert.equal((await r.generate({ kind: "icon", prompt: "key", styleBible: BIBLE })).provider, "openai-images");
  });

  it("falls back to the placeholder when every provider fails", async () => {
    const r = new AssetRouter({ gameDir: tempGame(), providers: [new FakeProvider("openai-images", { failures: 9 }), new FakeProvider("fal", { failures: 9 })], ...quiet });
    const a = await r.generate({ kind: "sprite", prompt: "bat", styleBible: BIBLE });
    assert.equal(a.provider, "placeholder");
    assert.equal(r.budget.spent, 0);
  });

  it("stays within the party budget, then uses the placeholder", async () => {
    const budget = new AssetBudget(0.05);
    const r = new AssetRouter({ gameDir: tempGame(), budget, providers: [new FakeProvider("openai-images", { cost: 0.02, alpha: true })], ...quiet });
    const made = [];
    for (let i = 0; i < 4; i++) made.push(await r.generate({ kind: "icon", prompt: `gem ${i}`, styleBible: BIBLE }));
    assert.deepEqual(made.map((a) => a.provider), ["openai-images", "openai-images", "placeholder", "placeholder"]);
    assert.equal(budget.spent, 0.04);
    assert.match(made[2].note ?? "", /over the party's image budget/);
  });

  it("parallel requests cannot overshoot the budget together", async () => {
    const budget = new AssetBudget(0.05);
    const r = new AssetRouter({ gameDir: tempGame(), budget, providers: [new FakeProvider("openai-images", { cost: 0.02 })], ...quiet });
    const made = await Promise.all([0, 1, 2, 3].map((i) => r.generate({ kind: "style-frame", prompt: `frame ${i}`, styleBible: BIBLE })));
    assert.equal(made.filter((a) => a.provider === "openai-images").length, 2);
    assert.ok(budget.spent <= 0.05);
    assert.equal(new Set(made.map((a) => a.file)).size, 4, "unique files");
  });

  it("reuses an identical asset instead of generating again", async () => {
    const openai = new FakeProvider("openai-images", { alpha: true });
    const game = tempGame();
    const r = new AssetRouter({ gameDir: game, providers: [openai], ...quiet });
    const a = await r.generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE });
    const b = await new AssetRouter({ gameDir: game, providers: [openai], ...quiet }).generate({ kind: "sprite", prompt: "mushroom  knight ", styleBible: BIBLE });
    assert.equal(b.reused, true);
    assert.equal(b.file, a.file);
    assert.equal(openai.calls.length, 1);
    assert.equal(readManifest(game).assets.length, 1);
    const c = await r.generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE.replace("#7CF5C8", "#FF0000") });
    assert.equal(c.reused, false, "a new style means a new image");
    assert.notEqual(c.file, a.file);
  });

  it("replaces a placeholder with a real image once a key exists, keeping the file name", async () => {
    const game = tempGame();
    const keyless = await new AssetRouter({ gameDir: game, providers: [new FakeProvider("openai-images", { key: false })], ...quiet }).generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE, name: "hero" });
    assert.equal(keyless.provider, "placeholder");
    const again = await new AssetRouter({ gameDir: game, providers: [new FakeProvider("openai-images", { key: false })], ...quiet }).generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE, name: "hero" });
    assert.equal(again.reused, true, "still no key: the placeholder is reused");
    const keyed = await new AssetRouter({ gameDir: game, providers: [new FakeProvider("openai-images", { alpha: true })], ...quiet }).generate({ kind: "sprite", prompt: "mushroom knight", styleBible: BIBLE, name: "hero" });
    assert.equal(keyed.provider, "openai-images");
    assert.equal(keyed.reused, false);
    assert.equal(keyed.file, keyless.file);
    const m = readManifest(game).assets;
    assert.equal(m.length, 1);
    assert.equal(m[0].provider, "openai-images");
  });

  it("keys out a flat background for sprites from providers without transparency, and trims", async () => {
    const r = new AssetRouter({ gameDir: tempGame(), providers: [new FakeProvider("fal")], ...quiet });
    const a = await r.generate({ kind: "sprite", prompt: "slime", styleBible: BIBLE, size: { width: 64, height: 64 } });
    const c = await colourCounts(readFileSync(a.path));
    assert.deepEqual([c.width, c.height], [64, 64]);
    assert.equal(c.counts.get("#FFFFFF") ?? 0, 0, "white background removed");
    assert.ok((c.counts.get("#7CF5C8") ?? 0) > 64 * 64 * 0.8, "trimmed: the sprite fills the frame");
  });

  it("snaps tiles to power-of-two sizes", async () => {
    const r = new AssetRouter({ gameDir: tempGame(), providers: [new FakeProvider("fal")], ...quiet });
    const a = await r.generate({ kind: "tile", prompt: "moss", styleBible: BIBLE, size: { width: 50, height: 100 } });
    assert.deepEqual([a.width, a.height], [64, 128]);
  });

  it("writes a Godot .import for game assets and keeps style frames out of Godot", async () => {
    const game = tempGame();
    const r = new AssetRouter({ gameDir: game, providers: [], ...quiet });
    const s = await r.generate({ kind: "sprite", prompt: "hero", styleBible: BIBLE, name: "Hero" });
    assert.equal(s.file, "assets/generated/sprite/hero.png");
    assert.equal(s.resPath, "res://assets/generated/sprite/hero.png");
    const imp = readFileSync(`${s.path}.import`, "utf8");
    assert.match(imp, /importer="texture"/);
    assert.match(imp, /source_file="res:\/\/assets\/generated\/sprite\/hero.png"/);
    assert.match(imp, /mipmaps\/generate=false/);
    const f = await r.generate({ kind: "style-frame", prompt: "cave", styleBible: BIBLE, name: "style-s1" });
    assert.equal(f.file, ".buildparty/style-frames/style-s1.png");
    assert.equal(f.resPath, undefined);
    assert.ok(existsSync(join(game, ".buildparty/style-frames/.gdignore")));
    assert.ok(!existsSync(`${f.path}.import`));
    const again = await r.generate({ kind: "sprite", prompt: "another hero", styleBible: BIBLE, name: "Hero" });
    assert.equal(again.file, "assets/generated/sprite/hero-2.png", "names never collide");
  });

  it("rejects bad requests", async () => {
    const r = new AssetRouter({ gameDir: tempGame(), providers: [], ...quiet });
    await assert.rejects(r.generate({ kind: "model3d" as never, prompt: "x", styleBible: BIBLE }), /unknown asset kind/);
    await assert.rejects(r.generate({ kind: "sprite", prompt: "  ", styleBible: BIBLE }), /needs a prompt/);
    await assert.rejects(r.generate({ kind: "sprite", prompt: "x", styleBible: BIBLE, size: { width: 2, height: 2 } }), /size/);
  });
});

describe("budget", () => {
  it("reserves, settles and refuses past the limit", () => {
    const b = new AssetBudget(0.1);
    assert.ok(b.reserve(0.06));
    assert.ok(!b.reserve(0.06));
    b.settle(0.06, 0.03);
    assert.equal(b.spent, 0.03);
    assert.ok(b.reserve(0.06));
    b.settle(0.06, 0);
    assert.equal(b.spent, 0.03);
    assert.ok(b.canAfford(0), "free images are always allowed");
    assert.throws(() => new AssetBudget(-1));
  });
});
