// Live: 3 real style frames and a manifest with whichever image key exists
// (OPENAI_API_KEY, else FAL_KEY). Skips with no key. Budget: $1 hard cap
// (3 low-quality frames cost about $0.02 to $0.09). Run with `make assets-live`.
// Frames are copied to build/assets-live/ for the workflow to upload.
import { strict as assert } from "node:assert";
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AssetBudget } from "../../src/budget.ts";
import { readManifest } from "../../src/manifest.ts";
import { AssetRouter, defaultProviders } from "../../src/router.ts";
import { AssetStyleFrames } from "../../src/style-frames.ts";
import type { StyleOption } from "../../../agents/producer/src/art-director.ts";
import { REPO, tempGame } from "../helpers.ts";

const skip = process.env.OPENAI_API_KEY || process.env.FAL_KEY ? false : "no OPENAI_API_KEY or FAL_KEY: assets-live skipped, nothing spent";

const OPTIONS: StyleOption[] = [
  { id: "s1", label: "Glowing pixel caves", basedOn: "pixel", look: "Chunky pixel art caves lit by glowing mushrooms", palette: [{ hex: "#0B1026", role: "cave background" }, { hex: "#7CF5C8", role: "mushroom glow" }, { hex: "#5A3E8C", role: "rock" }, { hex: "#F2F2F2", role: "highlights" }], shapes: ["16x16 tiles", "round mushroom caps"], references: ["night aquariums"], do: ["light is the brightest thing"], dont: ["no gradients"] },
  { id: "s2", label: "Ink sketch caves", basedOn: "ink", look: "Hand-drawn ink sketches on warm paper with one green glow", palette: [{ hex: "#EDE3CF", role: "paper background" }, { hex: "#1C1C1C", role: "ink" }, { hex: "#39D98A", role: "glow accent" }], shapes: ["wobbly outlines", "hatched rock walls"], references: ["field sketchbooks"], do: ["only the glow gets colour"], dont: ["no full-colour fills"] },
  { id: "s3", label: "Paper cut-out caves", basedOn: "flat", look: "Flat paper cut-out cave with bold outlines", palette: [{ hex: "#2B2D42", role: "outlines" }, { hex: "#8D99AE", role: "rock" }, { hex: "#FFB703", role: "player" }, { hex: "#EDF2F4", role: "background" }], shapes: ["rounded rectangles", "3px outline"], references: ["paper theatre"], do: ["one outline weight"], dont: ["no textures"] },
];

describe("assets live", { skip }, () => {
  it("3 style frames from a real provider and a manifest, under $1", { timeout: 15 * 60_000 }, async () => {
    const gameDir = tempGame("live-caves");
    const budget = new AssetBudget(1);
    const router = new AssetRouter({ gameDir, budget, providers: defaultProviders(), retries: 1 });
    const frames = await new AssetStyleFrames({ router, gameDir }).frames(OPTIONS, { pitch: "A cozy game where you grow glowing mushrooms to light up a dark cave", tone: "cozy", dim: "2d" });
    assert.equal(frames.length, 3);
    const m = readManifest(gameDir);
    console.log(JSON.stringify(m, null, 2));
    console.log(`cost $${budget.spent.toFixed(3)}`);
    const real = m.assets.filter((a) => a.provider !== "placeholder");
    assert.equal(real.length, 3, `all three frames from a real provider (notes: ${m.assets.map((a) => a.note).filter(Boolean).join(" / ")})`);
    for (const a of real) assert.ok(a.model && a.license && a.cost > 0 && a.width === 768 && a.height === 512);
    assert.ok(budget.spent < 1);
    const out = join(REPO, "build/assets-live");
    mkdirSync(out, { recursive: true });
    cpSync(join(gameDir, ".buildparty"), out, { recursive: true });
  });
});
