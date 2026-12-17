// T-54c: CIEDE2000, dominant colours, palette distance and the blank check.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blankFrame, deltaE2000, deltaERgb, dominantColours, PALETTE_GROSS_DE, PALETTE_NEAR_DE, paletteDistance } from "../src/color.ts";
import { decodePng, paletteFrom } from "../src/png.ts";
import { bands, encodePng, rgb } from "./frames.ts";

// Reference pairs from Sharma, Wu, Dalal (2005), table 1.
const SHARMA: [[number, number, number], [number, number, number], number][] = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  // The hue-boundary pairs (mean hue branch at exactly 180 degrees apart).
  [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
  [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
  [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
  [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
  [[50, -0.001, 2.49], [50, 0.001, -2.49], 4.8045],
  [[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
];

test("CIEDE2000 matches the published reference pairs", () => {
  for (const [a, b, want] of SHARMA) {
    assert.ok(Math.abs(deltaE2000(a, b) - want) < 1e-3, `${a} vs ${b}: ${deltaE2000(a, b)} != ${want}`);
    assert.ok(Math.abs(deltaE2000(b, a) - want) < 1e-3, "symmetric");
  }
  assert.equal(deltaERgb([10, 20, 30], [10, 20, 30]), 0);
});

const MUTED = paletteFrom("- #1c2138 night navy\n- #ff8c1a ember orange\n- #e6e6e6 soft grey");

test("palette distance: near colours pass, exact match is zero", () => {
  const exact = paletteDistance(bands([["#1c2138", 70], ["#ff8c1a", 20], ["#e6e6e6", 10]]), MUTED);
  assert.ok(exact.mean < 0.5, `exact ${exact.mean}`);
  // A kit's own shades: a slightly bluer navy, a redder orange, warm grey. Exact-colour checks rejected these.
  const near = paletteDistance(bands([["#222844", 70], ["#f27a1e", 20], ["#dcd8d0", 10]]), MUTED);
  assert.ok(near.mean > 1 && near.mean <= PALETTE_NEAR_DE, `near ${near.mean}`);
  assert.equal(near.farShare, 0);
});

test("palette distance: neon pink against a muted night palette is a gross violation", () => {
  const neon = paletteDistance(bands([["#ff1494", 75], ["#ff00ff", 25]]), MUTED);
  assert.ok(neon.mean > PALETTE_GROSS_DE, `neon ${neon.mean}`);
  assert.ok(neon.farShare > 0.9);
  // A small neon accent on a mostly on-palette frame is not gross.
  const accent = paletteDistance(bands([["#1c2138", 80], ["#ff8c1a", 12], ["#ff00ff", 8]]), MUTED);
  assert.ok(accent.mean < PALETTE_GROSS_DE, `accent ${accent.mean}`);
});

test("palette distance: no palette means no distance", () => {
  assert.equal(paletteDistance(bands([["#ff00ff", 1]]), []).mean, 0);
});

test("dominant colours come out biggest first and survive a PNG round trip", () => {
  const px = decodePng(encodePng(bands([["#1c2138", 60], ["#ff8c1a", 30], ["#e6e6e6", 10]])));
  const dom = dominantColours(px);
  assert.deepEqual(dom[0].rgb, rgb("#1c2138"));
  assert.deepEqual(dom[1].rgb, rgb("#ff8c1a"));
  assert.ok(Math.abs(dom[0].share - 0.6) < 0.05);
});

test("blank frame: one colour is blank, a picture is not", () => {
  assert.equal(blankFrame(bands([["#000000", 1]])).blank, true);
  assert.equal(blankFrame(bands([["#1c2138", 90], ["#ff8c1a", 10]])).blank, false);
});
