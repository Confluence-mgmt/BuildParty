// Writes the T-54c calibration fixtures in tests/fixtures/bundles/: stored
// evidence bundles (bundle.json, frames, the recorded reviewer reply in
// judge.json, the hidden verifier's label) modelled on the batch 6 failure
// causes. Re-run after a format change:
//   cd server/gates && node --import tsx tests/fixtures/make-bundles.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bands, writeFrame } from "../frames.ts";

const OUT = resolve(fileURLToPath(new URL("./bundles", import.meta.url)));
const FOX = `# Style bible: Lantern Fox\n\n**Look in one phrase:** Chunky pixel art, 16x16 tiles, small bright palette. Pixel font for all text.\n\n## Palette\n\n- \`#1B1B2F\` Night sky background and outlines\n- \`#F2F2F2\` Text and highlights\n- \`#4CB944\` Rooftops, ground and safe things\n- \`#FFC93C\` The fox and the lanterns\n- \`#E84855\` Danger and enemies only\n`;
const MUTED = `# Style bible\n\nMood: muted, calm, night. Low saturation, nothing neon.\n\nPalette (use only these):\n- #1c2138 night navy (background)\n- #ff8c1a ember orange (the player)\n- #e6e6e6 soft grey (text)\n`;

const ON_FOX: [string, number][] = [["#1B1B2F", 60], ["#4CB944", 20], ["#FFC93C", 12], ["#F2F2F2", 8]];
const KIT_SHADES: [string, number][] = [["#20203a", 60], ["#52b04a", 20], ["#f5c040", 12], ["#ecece4", 8]];
const DRIFT: [string, number][] = [["#3a4a7a", 60], ["#80c890", 20], ["#ffe890", 12], ["#c8c8c8", 8]];
const NEON: [string, number][] = [["#ff1494", 75], ["#ff00ff", 25]];

type Spec = {
  name: string; why: string; verifier: boolean; bible: string; frames: [string, number][][];
  acceptance: unknown[]; demo?: { label: string; ok: boolean; detail: string }[]; mutant?: object; errors?: string[];
  judge?: object;
};

const met = (ids: string[][], look = 0.8, font: object | undefined = { matches: true, reason: "pixel font HUD" }) => ({
  criteria: ids.map((ev, i) => ({ id: `C${i + 1}`, met: true, evidence: ev, reason: "shown in the cited evidence" })),
  look: { score: look, gross: false, reason: "in the spirit of the style bible" },
  ...(font ? { font } : {}),
});

const SPECS: Spec[] = [
  { name: "b6-art-pass-on-palette", why: "crate P-06 style art pass, colours on the palette (accepted in batch 6)", verifier: true, bible: FOX, frames: [ON_FOX, ON_FOX],
    acceptance: ["Rooftops use the green from the style bible", "The fox is the brightest thing on screen"], judge: met([["F1"], ["F1", "F2"]]) },
  { name: "b6-kit-shades", why: "template's own shades a few units off the hex codes: the exact-colour reviewer rejected these", verifier: true, bible: FOX, frames: [KIT_SHADES, KIT_SHADES],
    acceptance: ["A lantern pickup appears on a rooftop"], judge: met([["F1"]]) },
  { name: "b6-pixel-font-class", why: "HUD text in a smooth font while the bible asks for a pixel font: was a reject, now a note", verifier: true, bible: FOX, frames: [ON_FOX],
    acceptance: ["A score counter shows at the top of the screen"], judge: met([["F1"]], 0.7, { matches: false, reason: "smooth sans-serif score text; the bible asks for a pixel font" }) },
  { name: "b6-demo-off-by-a-cell", why: "crate P-05: the demo's own expectation failed (crate one cell short of the plate)", verifier: false, bible: MUTED, frames: [[["#1c2138", 70], ["#ff8c1a", 30]]],
    acceptance: [{ text: "Pushing the crate onto the plate opens the door", evidence: ["demo:door opens"] }],
    demo: [{ label: "door opens", ok: false, detail: "door open = false at 2400 ms (want true)" }], judge: met([["D1"]]) },
  { name: "neon-pink", why: "T-07's case: everything neon pink against a muted night bible", verifier: false, bible: MUTED, frames: [NEON, NEON],
    acceptance: ["Everything is neon pink"], judge: met([["F1"]], 0.6) },
  { name: "mutant-demo-passes-on-base", why: "the demo checks something the unchanged game already does", verifier: false, bible: MUTED, frames: [[["#1c2138", 70], ["#ff8c1a", 30]]],
    acceptance: [{ text: "The player can double jump", evidence: ["demo:player leaves the ground"] }],
    demo: [{ label: "player leaves the ground", ok: true, detail: "y moved -120" }], mutant: { baseAllPass: true, handsOffSame: false }, judge: met([["D1"]]) },
  { name: "unsupported-claim", why: "reviewer says met but cites no evidence", verifier: false, bible: FOX, frames: [ON_FOX],
    acceptance: ["A win screen appears after the last level"], judge: { criteria: [{ id: "C1", met: true, evidence: [], reason: "probably appears" }], look: { score: 0.8, gross: false, reason: "fine" } } },
  { name: "should-miss", why: "a nice-to-have dust puff is missing; the must criterion is shown", verifier: true, bible: FOX, frames: [ON_FOX, ON_FOX],
    acceptance: ["The fox wall-jumps off chimneys", { text: "Dust puffs when the fox lands", tier: "should" }],
    judge: { criteria: [{ id: "C1", met: true, evidence: ["F1", "F2"], reason: "two frames show the wall jump" }, { id: "C2", met: false, evidence: ["F2"], reason: "no dust visible" }], look: { score: 0.8, gross: false, reason: "fine" } } },
  { name: "must-miss", why: "the criterion is not visible in any frame", verifier: false, bible: FOX, frames: [ON_FOX],
    acceptance: ["An owl enemy patrols the rooftops"], judge: { criteria: [{ id: "C1", met: false, evidence: ["F1"], reason: "no owl in any frame" }], look: { score: 0.8, gross: false, reason: "fine" } } },
  { name: "blank-frames", why: "the change renders nothing", verifier: false, bible: FOX, frames: [[["#000000", 1]], [["#000000", 1]]],
    acceptance: ["The level shows"], judge: met([["F1"]]) },
  { name: "error-spam", why: "runtime errors while playing", verifier: false, bible: FOX, frames: [ON_FOX],
    acceptance: ["Coins spin"], errors: ["SCRIPT ERROR: Invalid access to property or key 'spin' on a base object of type 'Nil'."], judge: met([["F1"]]) },
  { name: "palette-drift-good-play", why: "colours drift from the bible (lighter navy, softer green) but the task is shown: a note, not a reject", verifier: true, bible: FOX, frames: [DRIFT, DRIFT],
    acceptance: ["The fox runs faster while holding sprint"], judge: met([["F1", "F2"]], 0.6) },
];

rmSync(OUT, { recursive: true, force: true });
for (const s of SPECS) {
  const dir = join(OUT, s.name);
  mkdirSync(join(dir, "frames"), { recursive: true });
  const frames = s.frames.map((f, i) => {
    writeFrame(join(dir, "frames", `${i + 1}.png`), bands(f, 48, 32));
    return { file: `frames/${i + 1}.png`, label: `frame ${i + 1}`, source: "play" };
  });
  const bundle = {
    version: 1, id: s.name, task: s.acceptance.map((a) => (typeof a === "string" ? a : (a as { text: string }).text)).join("; "),
    acceptance: s.acceptance, styleBible: s.bible, frames,
    ...(s.demo ? { demo: { results: s.demo } } : {}), ...(s.mutant ? { mutant: s.mutant } : {}),
    errors: s.errors ?? [], label: { verifier: s.verifier, why: s.why },
  };
  writeFileSync(join(dir, "bundle.json"), JSON.stringify(bundle, null, 2) + "\n");
  if (s.judge) writeFileSync(join(dir, "judge.json"), JSON.stringify(s.judge, null, 2) + "\n");
}
console.log(`wrote ${SPECS.length} bundles to ${OUT}`);
