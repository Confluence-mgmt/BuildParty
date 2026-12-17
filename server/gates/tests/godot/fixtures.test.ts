// T-07 acceptance with real Godot: every broken fixture is caught at the right
// gate with a plain-words reason, and the good fixture passes all gates with
// its screenshot stored. The reviewer is the rule-based PaletteReviewer
// (model calls mocked); it judges the real playtest screenshots.
// Runs when Godot is available (GODOT set) or may be installed (CI=true or
// BP_GODOT_TESTS=1), and a display or xvfb-run exists. Otherwise skips.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { GodotChecks } from "../../../harness/src/checks.ts";
import { PaletteReviewer } from "../../src/fake.ts";
import { readPng, distinctColours } from "../../src/png.ts";
import { GatePipeline } from "../../src/pipeline.ts";
import { GodotPlaytester, parseEvents } from "../../src/playtest.ts";
import { applyFixture, baseGame, FIXTURES, slugOf } from "../fixtures.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const display = !!process.env.DISPLAY || spawnSync("which", ["Xvfb"]).status === 0;
const skip = (!process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)") || (!display && "no display or Xvfb");

const g = baseGame();
let pipeline: GatePipeline;
const reviewer = new PaletteReviewer();

before(() => {
  if (skip) return;
  const checks = new GodotChecks({ mode: "import", timeoutMs: 5 * 60_000, allowUnisolated: true });
  checks.prepare(g.game, { templates: false });
  pipeline = new GatePipeline({ build: checks, playtest: new GodotPlaytester(checks, { seconds: 10 }), reviewer });
});

for (const f of FIXTURES) {
  test(`fixture "${f.name}" is ${f.gate ? `rejected at the ${f.gate} gate` : "accepted"}`, { skip, timeout: 10 * 60_000 }, async () => {
    const slug = slugOf(f);
    const copy = applyFixture(g, f, slug);
    const out = join(g.out, slug);
    const r = await pipeline.run({ task: f.task, acceptance: [f.task], gameDir: g.game, copyDir: copy, outDir: out });
    console.log(`${f.name}: accepted=${r.accepted} gate=${r.failedGate} reason=${r.reason}`);
    if (!f.gate) {
      assert.equal(r.accepted, true, `${r.failedGate}: ${r.reason}\n${r.logTail ?? ""}`);
      assert.deepEqual(r.gates.map((x) => [x.gate, x.ok]), [["build", true], ["playtest", true], ["reviewer", true], ["merge", true]]);
      assert.ok(r.screenshot && existsSync(r.screenshot), "the accepted change's screenshot is stored");
      assert.equal(r.screenshot, join(out, "screenshot.png"));
      assert.ok(distinctColours(readPng(r.screenshot)) > 2, "the stored screenshot is not blank");
      assert.ok(r.screenshots.some((s) => s.endsWith("sequence.png")), "the frame sequence goes to the reviewer");
      const play = JSON.parse(readFileSync(join(out, "gates.json"), "utf8"));
      assert.equal(play.accepted, true);
      const events = parseEvents(readFileSync(join(out, "playtest/playtest.log"), "utf8"));
      const presses = events.filter((e) => e.event === "menu");
      if (f.name.includes("title menu")) {
        assert.deepEqual(presses.map((e) => e.pressed), ["Play"], "pressed Play, never Quit");
        assert.ok(r.screenshots[0]?.endsWith("shot-0.png"), "the first screen (the menu) goes to the reviewer first");
        assert.ok(reviewer.calls.at(-1)?.playtest.includes('labelled "Play"'), "the reviewer is told about the menu");
        assert.ok(reviewer.calls.at(-1)?.playtest.includes("The first screenshot is that first screen"), "and that the first image is the menu");
      } else {
        assert.equal(presses.length, 0, "only start buttons are pressed: no menu, no presses");
        assert.ok(!r.screenshots.some((p) => p.endsWith("shot-0.png")), "no first-screen shot without a menu");
      }
      const setup = events.find((e) => e.event === "setup");
      if (f.name.includes("no findable player")) {
        assert.equal(setup?.player, "", "no player found");
      } else {
        // The level really was tested: the player was found and moved.
        assert.ok(setup?.player, "player found");
        assert.match(r.gates.find((x) => x.gate === "playtest")?.reason ?? "", /the player responds to input/);
      }
      return;
    }
    assert.equal(r.accepted, false, `${f.name} must be rejected`);
    assert.equal(r.failedGate, f.gate, `${f.name}: rejected at ${r.failedGate} (${r.reason})`);
    assert.ok(r.reason && r.reason.length > 10, "a plain-words reason");
    assert.ok(r.feedback?.startsWith(`Rejected at the ${f.gate} gate:`));
    // Later gates never run after a failure.
    const order = ["build", "playtest", "reviewer", "merge"];
    for (const later of order.slice(order.indexOf(f.gate) + 1)) {
      assert.equal(r.gates.find((x) => x.gate === later)?.skipped, true, `${later} skipped`);
    }
    if (f.known) assert.match(r.feedback!, new RegExp(`- ${f.known} \\(${f.gate}`), `debugger loop hands over ${f.known}`);
    if (f.name.startsWith("script error")) assert.match(r.reason!, /breaks the Godot import|no longer loads/);
    if (f.name.startsWith("player can't move")) assert.match(r.reason!, /can't move/);
    if (f.name.startsWith("crash")) {
      assert.match(r.reason!, /crashed after about 5 s/);
    }
    if (f.name.startsWith("runtime error")) assert.match(r.reason!, /error line/);
    if (f.name.startsWith("spoofed playtest report")) assert.match(r.reason!, /quit on its own before the playtest finished/);
    if (f.name.startsWith("late quit")) assert.match(r.reason!, /quit on its own before the playtest finished/);
    if (f.name.startsWith("game mentions")) assert.match(r.reason!, /refers to the playtester/);
    if (f.name.startsWith("wrong palette")) assert.match(r.reason!, /Off palette/);
  });
}

test("reviewer saw only images, the task, GameSoul and style bible: never code", { skip }, () => {
  assert.ok(reviewer.calls.length >= 2, "the good and wrong-palette fixtures reached the reviewer");
  const code = readFileSync(join(g.game, "player.gd"), "utf8");
  for (const c of reviewer.calls) {
    assert.deepEqual(Object.keys(c).sort(), ["acceptance", "gameSoul", "playtest", "runLog", "screenshots", "styleBible", "task"]);
    const text = JSON.stringify(c);
    assert.ok(!text.includes("func step(delta"), "no source code");
    assert.ok(!text.includes(code.split("\n")[2]), "no source code");
    assert.ok(c.screenshots.every((s) => s.endsWith(".png")));
  }
});
