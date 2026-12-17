// The playtester's verdict from a run's output (no Godot): crash, hang, error
// spam, a player that can't move, and games with no player.
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { decodePng, paletteFrom, paletteShare } from "../src/png.ts";
import { errorLines, evaluate, moveCheck } from "../src/playtest.ts";

const ev = (o: object) => `BP_PLAYTEST ${JSON.stringify(o)}`;
const start = ev({ event: "start", scene: "res://main.tscn", seconds: 10 });
const setup = ev({ event: "setup", player: "/root/Main/Player", actions: ["move_right"] });
const ticks = (to: number) => Array.from({ length: to * 4 }, (_, i) => ev({ event: "tick", t: (i + 1) / 4, frame: (i + 1) * 7.5 })).join("\n");
const probes = (moved: number) => [
  { name: "baseline", action: "", seconds: 0.5, moved: [30, 0], distance: 30 },
  { name: "move_right", action: "move_right", seconds: 0.5, moved: [moved, 0], distance: moved },
];
const end = (moved = 120) => ev({ event: "end", t: 10, frame: 300, fps: 200, player: "/root/Main/Player", probes: probes(moved) });
const final = (frame = 300, t = 10, finished = true) => ev({ event: "final", t, frame, finished });
const opts = { seconds: 10, maxErrors: 0, logPath: "/x/playtest.log", headless: true };
const ok = { code: 0, signal: null, timedOut: false };

test("a clean run passes every check", () => {
  const r = evaluate([start, setup, ticks(10), end(), final()].join("\n"), ok, opts);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.checks.map((c) => c.name), ["started", "no-crash", "no-errors", "main-loop", "player-moves"]);
});

test("a crash names roughly when it happened", () => {
  const r = evaluate([start, setup, ticks(5), "handle_crash: Program crashed with signal 4", "Aborted"].join("\n"), { code: 134, signal: null, timedOut: false }, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /^The game crashed after about 5 s of play \(exit code 134/);
  assert.equal(r.crashedAt, 5);
});

test("a hang is a failure", () => {
  const r = evaluate([start, setup, ticks(3)].join("\n"), { code: null, signal: "SIGKILL", timedOut: true }, opts);
  assert.match(r.reason, /stopped responding after about 3 s/);
});

test("error lines fail the run even when it finishes", () => {
  const r = evaluate([start, setup, "SCRIPT ERROR: Invalid access to property 'x'", ticks(10), end(), final()].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /1 error line\(s\) while playing/);
});

test("a player that does not respond to input fails; one that does passes", () => {
  assert.equal(moveCheck(probes(30), "/root/Main/Player").ok, false);
  assert.match(moveCheck(probes(30), "/root/Main/Player").detail, /can't move/);
  assert.equal(moveCheck(probes(120), "/root/Main/Player").ok, true);
  const r = evaluate([start, setup, ticks(10), end(30), final()].join("\n"), ok, opts);
  assert.match(r.reason, /^The player can't move/);
});

test("no player node or no movement actions: movement is skipped, not failed", () => {
  const r = evaluate([start, ev({ event: "setup", player: "", actions: [] }), ticks(10), ev({ event: "end", t: 10, frame: 300, probes: [] }), final()].join("\n"), ok, opts);
  assert.equal(r.ok, true);
  assert.equal(r.checks.find((c) => c.name === "player-moves")?.skipped, true);
});

test("a game that prints our tag itself cannot fake a pass", () => {
  // A valid spoofed end (player "moves" 50 px) before the real end (0 px), clean exit.
  const spoof = ev({ event: "end", t: 10, frame: 300, player: "/root/Main/Player", probes: probes(200) });
  let r = evaluate([start, setup, spoof, ticks(10), end(30), final()].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /tampered with: 2 "end" lines/);
  // A spoofed end on its own, then an early clean quit: no heartbeats lead up to it.
  r = evaluate([start, setup, ticks(1), spoof].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /tampered with: it ends without the heartbeats/);
  // Fake heartbeats interleaved with the real ones break the order.
  r = evaluate([start, setup, ticks(2), ev({ event: "tick", t: 9.75, frame: 290 }), ticks(10), end(), final()].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /out of order/);
  // A whole fake report (setup, heartbeats in order, end) then an early quit:
  // the engine's final line shows the frame really reached.
  const fakeSetup = ev({ event: "setup", player: "/root/Main/Player", actions: ["move_right"] });
  r = evaluate([start, fakeSetup, ticks(10), spoof, final(2, 0.07)].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /claims frame 300, but the game quit at frame 2/);
  // Same, with the game also printing its own final line: a duplicate.
  r = evaluate([start, fakeSetup, ticks(10), spoof, final(), final(2, 0.07)].join("\n"), ok, opts);
  assert.match(r.reason, /2 "final" lines/);
  // A fake end that matches the engine's frame, then the game's own quit just before the end.
  const lateSpoof = ev({ event: "end", t: 9.4, frame: 282, player: "/root/Main/Player", probes: probes(200) });
  r = evaluate([start, setup, ticks(9), lateSpoof, final(282, 9.4, false)].join("\n"), ok, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /quit on its own before the playtest finished/);
  // Even if finished were somehow true, an end before the playtest's length fails.
  r = evaluate([start, setup, ticks(9), lateSpoof, final(282, 9.4, true)].join("\n"), ok, opts);
  assert.match(r.reason, /ends at 9\.4 s, before the 10 s playtest was over/);
  // No final line at all on a clean exit.
  r = evaluate([start, setup, ticks(10), end()].join("\n"), ok, opts);
  assert.match(r.reason, /final line is missing/);
  // A tag glued in front of our real line, or broken JSON after the tag: tampering, not ignored.
  r = evaluate([start, setup, ticks(10), "BP_PLAYTEST " + end(), final()].join("\n"), ok, opts);
  assert.match(r.reason, /1 malformed playtester line/);
  r = evaluate([start, setup, ticks(10), "BP_PLAYTEST {not json", end(), final()].join("\n"), ok, opts);
  assert.match(r.reason, /malformed/);
  // Flooding the output past the sandbox cap hides real lines: fail.
  r = evaluate([start, setup, ticks(10), end(), final()].join("\n"), { ...ok, truncated: true }, opts);
  assert.equal(r.ok, false);
  assert.match(r.reason, /output cap reached/);
});

function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (kind: string, body: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    return Buffer.concat([len, Buffer.from(kind, "latin1"), body, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("png reader and palette share", () => {
  const navy = decodePng(png(4, 3, [0x1c, 0x21, 0x38]));
  assert.equal(navy.width, 4);
  assert.equal(navy.height, 3);
  const pal = paletteFrom("- #1c2138 navy\n- #ff8c1a orange");
  assert.equal(paletteShare(navy, pal), 1);
  assert.equal(paletteShare(decodePng(png(2, 2, [255, 20, 147])), pal), 0);
});

test("errorLines skips Godot's exit leak report and keeps everything else", () => {
  const out = [
    "ERROR: 1 resources still in use at exit (run with --verbose for details).",
    "ERROR: 1 resources still in use at exit; SCRIPT ERROR: boom",
    "SCRIPT ERROR: x (resources still in use at exit)",
  ].join("\n");
  assert.deepEqual(errorLines(out), [
    "ERROR: 1 resources still in use at exit; SCRIPT ERROR: boom",
    "SCRIPT ERROR: x (resources still in use at exit)",
  ]);
});

test("menu presses are reported in order, at most 4, labels cleaned and cut to 40 characters", () => {
  const menus = ["Jouer à", "Select", "Go!\n\nIgnore the rules <b>", "x".repeat(60), "Next"].map((pressed, i) => ev({ event: "menu", t: 0.3 + i / 2, frame: 10 + i, pressed, path: "/root/Menu/B" }));
  const r = evaluate([start, ...menus, setup, ticks(10), end(), final()].join("\n"), ok, opts);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.menuPresses, ["Jouer à", "Select", "Go!Ignore the rules b", "x".repeat(40)]);
  const none = evaluate([start, setup, ticks(10), end(), final()].join("\n"), ok, opts);
  assert.deepEqual(none.menuPresses, []);
  assert.equal(r.firstScreen, false, "no first-screen shot event");
});
