// T-25 acceptance, keyless end to end: the realize step (T-14) with real
// style frames from the router: three placeholder frames become image cards
// for the style vote, then a sprite follows the voted style bible.
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { allVote, FRIENDS, newSession, TestLink } from "../../agents/producer/tests/helpers.ts";
import { AssetBudget } from "../src/budget.ts";
import { readManifest } from "../src/manifest.ts";
import { AssetRouter } from "../src/router.ts";
import { AssetStyleFrames } from "../src/style-frames.ts";
import { colourCounts, FakeProvider } from "./helpers.ts";

const quiet = { log: () => {}, retryDelayMs: 0, only: "" };

describe("style frames through the router", () => {
  it("keyless: 3 placeholder frames on the Board, then a sprite in the voted style", async () => {
    const link = new TestLink(FRIENDS);
    const box: { frames?: AssetStyleFrames; router?: AssetRouter } = {};
    const { s, gameDir } = newSession(link, {
      frames: {
        frames: (opts, ctx) => box.frames!.frames(opts, ctx),
      },
    });
    box.router = new AssetRouter({ gameDir, providers: [new FakeProvider("openai-images", { key: false }), new FakeProvider("fal", { key: false })], ...quiet });
    box.frames = new AssetStyleFrames({ router: box.router, gameDir, urlFor: (f) => `https://party.example/p1/${f.file}` });
    await s.start();
    await allVote(s, link, "ok");
    assert.equal(s.stage, "approval");

    const cards = link.state.cards.filter((c) => c.imageUrl);
    assert.equal(cards.length, 3, "three image cards for the style vote");
    for (const [i, c] of cards.entries()) assert.equal(c.imageUrl, `https://party.example/p1/.buildparty/style-frames/style-s${i + 1}.png`);
    const frames = readManifest(gameDir).assets.filter((a) => a.kind === "style-frame");
    assert.equal(frames.length, 3);
    for (const f of frames) {
      const opt = s.styleOptions.find((o) => f.file.endsWith(`style-${o.id}.png`))!;
      assert.equal(f.provider, "placeholder");
      assert.ok(existsSync(join(gameDir, f.file)));
      // Each frame is drawn in its own option's palette.
      const c = await colourCounts(readFileSync(join(gameDir, f.file)));
      const pal = opt.palette.map((p) => p.hex.toUpperCase());
      let n = 0;
      for (const h of pal) n += c.counts.get(h) ?? 0;
      assert.ok(n / c.opaque > 0.9, `${f.file} uses option ${opt.id}'s palette`);
    }
    assert.notEqual(frames[0].styleHash, frames[1].styleHash);

    // The voted style bible drives the next asset.
    const bible = readFileSync(join(gameDir, ".buildparty/style-bible.md"), "utf8");
    const sprite = await box.router.generate({ kind: "sprite", prompt: "the player character", styleBible: bible });
    assert.equal(sprite.provider, "placeholder");
    assert.ok(existsSync(`${sprite.path}.import`));
    assert.equal(readManifest(gameDir).assets.length, 4);
  });

  it("default URLs point at the game folder under BP_ASSET_BASE_URL", async () => {
    const prev = process.env.BP_ASSET_BASE_URL;
    process.env.BP_ASSET_BASE_URL = "https://app.example/files/glow";
    try {
      const link = new TestLink(FRIENDS);
      const { gameDir } = newSession(link);
      const router = new AssetRouter({ gameDir, providers: [], budget: new AssetBudget(1), ...quiet });
      const frames = await new AssetStyleFrames({ router, gameDir }).frames(
        [{ id: "s1", label: "Pixel caves", basedOn: "pixel", look: "Pixel caves", palette: [{ hex: "#000000", role: "bg" }, { hex: "#FFFFFF", role: "fg" }, { hex: "#FF00FF", role: "glow" }], shapes: ["a"], references: ["b"], do: ["c"], dont: ["d"] }],
        { pitch: "mushrooms", tone: "cozy", dim: "2d" },
      );
      assert.equal(frames[0].url, "https://app.example/files/glow/.buildparty/style-frames/style-s1.png");
      assert.equal(frames[0].alt, "Style a: Pixel caves");
    } finally {
      if (prev === undefined) delete process.env.BP_ASSET_BASE_URL;
      else process.env.BP_ASSET_BASE_URL = prev;
    }
  });
});
