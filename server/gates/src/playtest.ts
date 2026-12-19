// Gate 2, the playtester: runs the game's main scene for a fixed span of game
// time (fixed frame rate, seeded input) with godot/playtest.gd, in the same
// sandbox as the T-05 checks, then judges the basics from what it measured:
// it started, it did not crash, no error spam, the main loop kept running,
// and the player responds to input.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { GodotChecks, needsVirtualDisplay, REPO_ROOT, tail } from "../../harness/src/checks.ts";
import { OUTPUT_CAP, runSandboxed } from "../../harness/src/sandbox.ts";
import { DEMO_GD, describeInputs, type Demo, type DemoResult, type ExpectationResult } from "./demo.ts";
import type { DemoReport, MoveProbe, PlaytestCheck, PlaytestReport, Playtester } from "./types.ts";

const WITH_DISPLAY = join(REPO_ROOT, "scripts/ci/with-display.sh");
export const PLAYTEST_GD = fileURLToPath(new URL("../godot/playtest.gd", import.meta.url));
const TAG = "BP_PLAYTEST ";
export const FIXED_FPS = 30;
/** Error lines, the same pattern as scripts/ci/lib.sh bp_fail_on_errors. */
const ERROR_LINE = /(^|\s)(ERROR|SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|Parse Error):/;
/**
 * Godot's shutdown leak report, exactly as printed on its own line after the
 * game quits: not an error while playing. Same rule as scripts/ci/lib.sh,
 * server/harness/src/checks.ts and errorText in pipeline.ts.
 */
export const EXIT_LEAK = /^ERROR: \d+ resources still in use at exit( \(run with --verbose for details\)\.)?\s*$/;
const CRASH_LINE = /(Program crashed with signal|CrashHandlerException|Aborted|Segmentation fault)/;

export interface PlaytestOptions {
  /** Game seconds to play. Default 10. */
  seconds?: number;
  seed?: number;
  /** Error lines tolerated before "error spam" fails the run. Default 0. */
  maxErrors?: number;
  /** "auto" (default): xvfb-run when there is no DISPLAY; "headless": no rendering, no screenshots. */
  display?: "auto" | "headless";
  timeoutMs?: number;
}

export class GodotPlaytester implements Playtester {
  constructor(private checks: GodotChecks, private opts: PlaytestOptions = {}) {}

  async run(copyDir: string, outDir: string): Promise<PlaytestReport> {
    const seconds = this.opts.seconds ?? 10;
    const { output, exit, headless, logPath } = await this.play(copyDir, outDir, [`--seconds=${seconds}`, `--seed=${this.opts.seed ?? 1}`]);
    return evaluate(output, exit, { seconds, maxErrors: this.opts.maxErrors ?? 0, logPath, headless });
  }

  /**
   * T-08c: replay an input demo (validated by loadDemo) instead of probes and
   * random input. The validated demo is written to outDir and that copy is
   * what Godot reads, so the run is exactly what was checked.
   */
  async demo(copyDir: string, outDir: string, demo: Demo, file: string): Promise<DemoReport> {
    mkdirSync(outDir, { recursive: true });
    const demoJson = join(outDir, "demo.json");
    writeFileSync(demoJson, JSON.stringify(demo, null, 2) + "\n");
    const { output, exit, headless, logPath } = await this.play(copyDir, outDir, [`--demo=${demoJson}`], "demo.log");
    return evaluateDemo(output, exit, demo, { file: relative(copyDir, file), maxErrors: this.opts.maxErrors ?? 0, logPath, headless, outDir });
  }

  private async play(copyDir: string, outDir: string, extra: string[], logName = "playtest.log") {
    mkdirSync(outDir, { recursive: true });
    const logPath = join(outDir, logName);
    const godot = this.checks.godotBin ?? process.env.GODOT;
    if (!godot) throw new Error("playtest: no Godot binary (call GodotChecks.prepare() or set GODOT)");
    const addon = join(copyDir, "addons/buildparty_ci");
    mkdirSync(addon, { recursive: true });
    copyFileSync(PLAYTEST_GD, join(addon, "playtest.gd"));
    copyFileSync(DEMO_GD, join(addon, "demo.gd"));

    const headless = this.opts.display === "headless" || (!process.env.DISPLAY && !needsVirtualDisplay());
    const godotArgs = [
      ...(headless ? ["--headless"] : ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3"]),
      "--path", copyDir, "--audio-driver", "Dummy", "--fixed-fps", String(FIXED_FPS),
      "-s", "res://addons/buildparty_ci/playtest.gd", "--",
      `--out=${outDir}`, ...extra,
    ];
    // A private Xvfb from with-display.sh (xvfb-run hangs in the sandbox's pid namespace).
    const [cmd, args] = headless || process.env.DISPLAY ? [godot, godotArgs] : ["bash", [WITH_DISPLAY, godot, ...godotArgs]];
    const box = this.checks.sandbox(copyDir, outDir, logPath);
    const r = await runSandboxed(cmd, args, { ...box, cwd: copyDir, timeoutMs: this.opts.timeoutMs ?? 180_000, cpuSeconds: 600 });
    const truncated = r.stdout.length >= OUTPUT_CAP || r.stderr.length >= OUTPUT_CAP;
    const exit: Exit = { code: r.code, signal: r.signal, timedOut: r.timedOut, truncated };
    return { output: r.stdout + "\n" + r.stderr, exit, headless, logPath };
  }
}

interface Exit {
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  /** Output hit the sandbox's cap, so lines may be missing. */
  truncated?: boolean;
}

type Event = Record<string, unknown> & { event: string };

export interface ParsedEvents {
  events: Event[];
  /** Lines holding our tag that are not exactly one well-formed event. */
  malformed: number;
}

export function parseEvents(output: string): Event[] {
  return parseReport(output).events;
}

export function parseReport(output: string): ParsedEvents {
  const events: Event[] = [];
  let malformed = 0;
  for (const line of output.split("\n")) {
    const i = line.indexOf(TAG);
    if (i < 0) continue;
    // Only "BP_PLAYTEST {json}" on its own line counts; anything else holding
    // the tag (a prefix glued onto our line, broken JSON) is tampering.
    if (i !== 0) {
      malformed++;
      continue;
    }
    try {
      const e = JSON.parse(line.slice(TAG.length));
      if (e && typeof e === "object" && typeof e.event === "string") events.push(e);
      else malformed++;
    } catch {
      malformed++;
    }
  }
  return { events, malformed };
}

/** Error lines from the run, minus our own event lines. Deduplicated, at most 20. */
export function errorLines(output: string): string[] {
  const seen = new Set<string>();
  for (const line of output.split("\n")) {
    if (line.includes(TAG) || !ERROR_LINE.test(line) || EXIT_LEAK.test(line.trim())) continue;
    seen.add(line.trim());
    if (seen.size >= 20) break;
  }
  return [...seen];
}

/** How far a 2D player (pixels) or 3D player (units) must move differently under input. */
const MOVE_THRESHOLD = { 2: 4, 3: 0.1 } as const;

export function evaluate(
  output: string,
  exit: Exit,
  o: { seconds: number; maxErrors: number; logPath: string; headless: boolean; demo?: boolean },
): PlaytestReport {
  const { events, malformed } = parseReport(output);
  const start = events.find((e) => e.event === "start");
  const end = events.find((e) => e.event === "end");
  const setup = events.find((e) => e.event === "setup");
  const ticks = events.filter((e) => e.event === "tick");
  const lastT = Number((end ?? ticks.at(-1))?.t ?? 0);
  const errors = errorLines(output);
  const checks: PlaytestCheck[] = [];
  const crashLine = output.split("\n").find((l) => CRASH_LINE.test(l))?.trim();

  checks.push(
    start
      ? { name: "started", ok: true, detail: `Main scene ${String(start.scene)} loaded.` }
      : { name: "started", ok: false, detail: `The game did not start: ${errors[0] ?? crashLine ?? `exit code ${exit.code}`}.` },
  );

  const finished = !!end && exit.code === 0 && !exit.timedOut;
  let crashedAt: number | undefined;
  if (finished) checks.push({ name: "no-crash", ok: true, detail: `Played ${lastT.toFixed(1)} s of game time without crashing.` });
  else if (exit.timedOut) {
    crashedAt = lastT;
    checks.push({ name: "no-crash", ok: false, detail: `The game stopped responding after about ${lastT.toFixed(0)} s of play (timed out).` });
  } else if (start) {
    crashedAt = lastT;
    const how = exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`;
    checks.push({
      name: "no-crash",
      ok: false,
      detail: `The game crashed after about ${lastT.toFixed(0)} s of play (${how}${crashLine ? `, "${crashLine.slice(0, 120)}"` : ""}).`,
    });
  }

  checks.push(
    errors.length <= o.maxErrors
      ? { name: "no-errors", ok: true, detail: "No errors in the log." }
      : { name: "no-errors", ok: false, detail: `${errors.length} error line(s) while playing, first: ${errors[0].slice(0, 200)}` },
  );

  const frames = Number(end?.frame ?? ticks.at(-1)?.frame ?? 0);
  if (end) {
    const want = Math.floor(o.seconds * FIXED_FPS * 0.9);
    checks.push(
      frames >= want
        ? { name: "main-loop", ok: true, detail: `Main loop ran ${frames} frames.` }
        : { name: "main-loop", ok: false, detail: `Main loop ran only ${frames} of ${want} frames.` },
    );
  }

  const probes = (end?.probes ?? []) as MoveProbe[];
  const player = String(end?.player ?? setup?.player ?? "");
  const actions = (setup?.actions ?? []) as string[];
  if (o.demo) {
    // A demo run has no movement probes: the demo's own expectations judge it.
  } else if (!player) checks.push({ name: "player-moves", ok: true, skipped: true, detail: "No player node found (group \"player\" or a node named Player); movement not checked." });
  else if (!actions.length) checks.push({ name: "player-moves", ok: true, skipped: true, detail: "No movement actions in the input map; movement not checked." });
  else if (!end) checks.push({ name: "player-moves", ok: true, skipped: true, detail: "The run ended early; movement not measured." });
  else checks.push(moveCheck(probes, player));

  // The game runs in the same process and can print our tag. Autoloads run
  // before playtest.gd, so no secret can be handed to it that a game could not
  // read first. Instead, playtest.gd's own lines always appear, so any game-made
  // start, setup or end shows up as a duplicate, and fake ticks break the order.
  const tampered =
    (exit.truncated && "The game printed so much output that the playtest report could not be read (output cap reached).") ||
    (malformed && `The playtest report was tampered with: ${malformed} malformed playtester line(s).`) ||
    tamperReason(events, exit, o.seconds) ||
    (!!o.demo !== !!start?.demo && start && "The playtest report was tampered with: its start line does not match the run's mode.") ||
    undefined;
  if (tampered) checks.unshift({ name: "report-intact", ok: false, detail: tampered });

  const failed = checks.find((c) => !c.ok);
  const screenshots = events.filter((e) => e.event === "shot").map((e) => String(e.path)).filter((p) => existsSync(p));
  const seq = events.find((e) => e.event === "sequence");
  if (!failed && !o.headless && !o.demo && !screenshots.length) {
    checks.push({ name: "started", ok: false, detail: "The game ran but produced no screenshots (rendering failed)." });
  }
  const firstFail = checks.find((c) => !c.ok);
  return {
    ok: !firstFail,
    reason: firstFail ? firstFail.detail : `Played ${lastT.toFixed(0)} s: no crash, no errors${player ? ", the player responds to input" : ""}.`,
    checks,
    seconds: lastT,
    frames,
    realFps: end?.fps === undefined ? undefined : Number(end.fps),
    crashedAt,
    errors,
    screenshots,
    sequence: seq && existsSync(String(seq.path)) ? String(seq.path) : undefined,
    menuPresses: events.filter((e) => e.event === "menu").slice(0, 4).map((e) => String(e.pressed ?? "").replace(/[^\p{L}\p{N} !?'.-]/gu, "").slice(0, 40)),
    firstScreen: events.some((e) => e.event === "shot" && e.first_screen === true && String(e.path) === screenshots[0]),
    player: player || undefined,
    probes,
    logPath: o.logPath,
    logTail: tail(output.replace(/\u001b\[[0-9;]*m/g, ""), 6000),
  };
}

export function tamperReason(events: Event[], exit: Exit = { code: 0, signal: null, timedOut: false }, seconds?: number): string | undefined {
  for (const kind of ["start", "setup", "end", "sequence", "final", "demo_start", "demo_end"]) {
    const n = events.filter((e) => e.event === kind).length;
    if (n > 1) return `The playtest report was tampered with: ${n} "${kind}" lines (the game printed playtester lines itself).`;
  }
  const ts = events.filter((e) => e.event === "tick").map((e) => Number(e.t));
  if (ts.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= ts[i - 1]))) {
    return "The playtest report was tampered with: its heartbeat lines are out of order (the game printed playtester lines itself).";
  }
  const end = events.find((e) => e.event === "end");
  if (end && (!ts.length || Number(end.t) - ts.at(-1)! > 0.5)) {
    return "The playtest report was tampered with: it ends without the heartbeats leading up to the end.";
  }
  // playtest.gd prints "final" from _finalize() on every clean quit, with the
  // frame it really reached. The end line must agree with it.
  const final = events.find((e) => e.event === "final");
  if (end && exit.code === 0 && !exit.timedOut) {
    if (!final) return "The playtest report was tampered with: the engine's final line is missing.";
    if (final.finished !== true) return "The game quit on its own before the playtest finished (its end line is not the playtester's).";
    if (seconds !== undefined && Number(end.t) < seconds) {
      return `The playtest report was tampered with: it ends at ${String(end.t)} s, before the ${seconds} s playtest was over.`;
    }
    if (Number(final.frame) !== Number(end.frame) || Math.abs(Number(final.t) - Number(end.t)) > 0.001) {
      return `The playtest report was tampered with: it claims frame ${String(end.frame)}, but the game quit at frame ${String(final.frame)}.`;
    }
  }
  return undefined;
}

export function moveCheck(probes: MoveProbe[], player: string): PlaytestCheck {
  const base = probes.find((p) => p.name === "baseline");
  const tries = probes.filter((p) => p.action);
  const dims = (base?.moved.length ?? 2) as 2 | 3;
  const threshold = MOVE_THRESHOLD[dims] ?? 4;
  const diff = (p: MoveProbe) => Math.hypot(...p.moved.map((v, i) => v - (base?.moved[i] ?? 0)));
  const responsive = tries.filter((p) => diff(p) > threshold);
  const unit = dims === 3 ? "units" : "px";
  const fmt = (p: MoveProbe) => `${p.action} ${diff(p).toFixed(1)} ${unit}`;
  return responsive.length
    ? { name: "player-moves", ok: true, detail: `${player} responds to input (${responsive.map(fmt).join(", ")} vs no input).` }
    : {
        name: "player-moves",
        ok: false,
        detail: `The player can't move: holding ${tries.map((p) => p.action).join(", ")} for ${tries[0]?.seconds ?? 0.5} s changed ${player}'s motion by at most ${Math.max(0, ...tries.map(diff)).toFixed(1)} ${unit}.`,
      };
}

/** Where the playtest PNGs of a report live (for storing an accepted run). */
export function reportDir(r: PlaytestReport): string {
  return dirname(r.logPath);
}

/**
 * Judge a demo run: the T-07 basics (started, no crash, no errors, main loop,
 * report intact) plus every expectation. Expectation results come only from
 * the replayer's single `demo_end` line (a second one is tampering).
 */
export function evaluateDemo(
  output: string,
  exit: Exit,
  demo: Demo,
  o: { file: string; maxErrors: number; logPath: string; headless: boolean; outDir: string },
): DemoReport {
  const seconds = demo.duration_ms / 1000;
  const base = evaluate(output, exit, { seconds, maxErrors: o.maxErrors, logPath: o.logPath, headless: o.headless, demo: true });
  const { events } = parseReport(output);
  const endEv = events.find((e) => e.event === "demo_end");
  const res = (endEv?.result ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(res.results) ? (res.results as Record<string, unknown>[]) : [];
  const results: ExpectationResult[] = demo.expect.map((e, i) => {
    const r = raw.find((x) => Number(x.index) === i);
    return r
      ? { index: i, label: e.label, ok: r.ok === true, detail: String(r.detail ?? "").slice(0, 300) }
      : { index: i, label: e.label, ok: false, detail: "no result: the demo did not finish" };
  });
  // Only files the replayer names in our output folder, in its naming scheme.
  const own = (p: unknown, re: RegExp) => typeof p === "string" && dirname(p) === o.outDir && re.test(p) && existsSync(p);
  // At most one shot per marked time, named demo-shot-1..n in order (a game
  // writing extra files into the out folder can't add frames).
  const marked = (demo.shots ?? []).length;
  const shots = [
    ...new Set(
      events
        .filter((e) => e.event === "demo_shot")
        .map((e) => e.path)
        .filter((p) => own(p, /\/demo-shot-\d\.png$/) && Number(String(p).match(/demo-shot-(\d)\.png$/)![1]) <= marked) as string[],
    ),
  ].slice(0, marked);
  const sequence = own(res.sequence, /\/demo-sequence\.png$/) ? String(res.sequence) : undefined;
  const passed = results.filter((r) => r.ok).length;
  const result: DemoResult = {
    ok: !!endEv && passed === results.length && res.started === true,
    file: o.file,
    passed,
    failed: results.length - passed,
    results,
    durationMs: demo.duration_ms,
    frames: Number(res.frames ?? 0),
    screenshots: [...shots, ...(sequence ? [sequence] : [])],
    sequence,
    inputs: describeInputs(demo),
  };
  const checks = [...base.checks];
  // T-95: the replayer reports a demo it could not set up (a setup.set the
  // game cannot take) as an "error" event; the run did not test what it says.
  const setupErrors = events.filter((e) => e.event === "error" && String(e.message ?? "").startsWith("demo: ")).map((e) => String(e.message).slice(6, 206));
  if (setupErrors.length) checks.push({ name: "demo-setup", ok: false, detail: `The input demo ${o.file} could not be set up: ${setupErrors.slice(0, 2).join("; ")}.` });
  if (base.ok) {
    const failed = results.filter((r) => !r.ok);
    checks.push(
      failed.length
        ? {
            name: "demo",
            ok: false,
            detail: `The input demo ${o.file} failed ${failed.length} of ${results.length} expectation(s): ${failed
              .slice(0, 3)
              .map((f) => `"${f.label}" (${f.detail})`)
              .join("; ")}.`,
          }
        : !result.ok
          ? { name: "demo", ok: false, detail: `The input demo ${o.file} did not run to its end.` }
          : { name: "demo", ok: true, detail: `The input demo ${o.file} passed all ${results.length} expectation(s).` },
    );
  }
  const firstFail = checks.find((c) => !c.ok);
  if (!o.headless && !firstFail && !shots.length && !sequence) {
    checks.push({ name: "demo", ok: false, detail: "The input demo ran but produced no frames (rendering failed)." });
  }
  const fail = checks.find((c) => !c.ok);
  return {
    ...base,
    ok: !fail,
    reason: fail ? fail.detail : `Input demo ${o.file}: all ${results.length} expectation(s) passed, no crash, no errors.`,
    checks,
    screenshots: shots,
    sequence,
    demo: result,
  };
}
