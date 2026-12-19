// UI-8 / AL-4, real Godot: a keyless run of the Art Director's style frames
// renders 3 kitbash frames from the fixture library in headless Godot (under
// a private Xvfb), at $0, through the T-26c sandbox. Runs when Godot is
// available (GODOT set) or may be installed (CI=true or BP_GODOT_TESTS=1).
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { ArtDirector } from "../../../agents/producer/src/art-director.ts";
import { stylesFor } from "../../../flow/src/style.ts";
import { Catalog } from "../../catalog/catalog.ts";
import { fixtureCatalog } from "../../catalog/tests/helpers.ts";
import { AssetRouter } from "../../src/router.ts";
import { AssetStyleFrames } from "../../src/style-frames.ts";
import { KitbashStyleFrames } from "../../src/kitbash-frames.ts";
import { REPO } from "../helpers.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const skip = !process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)";

function godot(): string {
  if (process.env.GODOT) return process.env.GODOT;
  const r = spawnSync(join(REPO, "scripts/ci/install-godot.sh"), [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
  return r.stdout.trim().split("\n").pop()!;
}

/** Distinct colours and the share of the frame that isn't the background colour. */
async function look(png: Buffer): Promise<{ w: number; h: number; colours: number; busy: number }> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 3) {
    const k = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const top = Math.max(...counts.values());
  return { w: info.width, h: info.height, colours: counts.size, busy: 1 - top / (info.width * info.height) };
}

for (const dim of ["3d", "2d"] as const) {
  test(`keyless ${dim} style vote: 3 kitbash frames rendered from library packs in Godot, $0, none generated`, { skip, timeout: 10 * 60_000 }, async () => {
    const bin = godot();
    const { store, index } = await fixtureCatalog();
    const catalog = new Catalog(index, store);
    const game = mkdtempSync(join(tmpdir(), "bp-kitbash-game-"));
    mkdirSync(game, { recursive: true });
    const router = new AssetRouter({ gameDir: game, providers: [], log: () => {}, only: "" });
    const fallback = new AssetStyleFrames({ router, gameDir: game });
    const logs: string[] = [];
    const frames = new KitbashStyleFrames({ catalog, gameDir: game, godot: bin, fallback, log: (l) => logs.push(l) });
    const ad = new ArtDirector(undefined, frames);
    const { options, frames: made } = await ad.options({ pitch: "A crate-stacking dungeon dash", tone: "cosy", kitLabel: "Arena", dim, presets: stylesFor(dim) });
    assert.equal(options.length, 3);
    assert.equal(made.length, 3, `3 frames (log: ${logs.join("\n")})`);
    assert.deepEqual(made.map((f) => f.provider), ["kitbash", "kitbash", "kitbash"], `all three are real kitbash frames, none from the fallback (log: ${logs.join("\n")})`);
    assert.equal(router.budget.spent, 0, "nothing spent");
    assert.deepEqual(frames.runs[0]!.fallback, []);
    assert.equal(frames.runs[0]!.costUsd, 0);
    const out = process.env.BP_KITBASH_OUT;
    for (const f of made) {
      const png = readFileSync(join(game, f.file!));
      const l = await look(png);
      assert.equal(l.w, 960);
      assert.equal(l.h, 540);
      assert.ok(l.colours >= 4, `${f.file} has detail (${l.colours} colours; log: ${logs.join("\n")})`);
      assert.ok(l.busy > 0.05, `${f.file} shows more than a flat background (${(l.busy * 100).toFixed(1)}% busy)`);
      assert.match(f.alt, /built from/);
      if (out) {
        mkdirSync(out, { recursive: true });
        copyFileSync(join(game, f.file!), join(out, `${dim}-${f.optionId}.png`));
      }
    }
    // The three frames differ (palette and packs).
    const sums = made.map((f) => readFileSync(join(game, f.file!)).toString("base64").slice(-200));
    assert.equal(new Set(sums).size, 3);
    assert.ok(!existsSync(join(game, "assets/library")), "the game folder gets only the frames, not the scratch imports");
  });
}
