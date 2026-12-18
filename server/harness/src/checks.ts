// Health checks after each worker: scripts/ci/check.sh <copy> (T-02): import,
// GUT tests, Web export, screenshot. Godot, its export templates and GUT are
// installed once by prepare() with network on (trusted harness step); the
// checks themselves run in the sandbox with no network.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runSandboxed, type NetworkPolicy } from "./sandbox.ts";
import type { CheckResult, CheckRunner, CheckStep } from "./types.ts";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
export const GENEX_CHECK = join(REPO_ROOT, "vendor/genex/src/plugins/godot/scripts/genex_check.gd");

export interface GodotCheckOptions {
  repoRoot?: string;
  timeoutMs?: number;
  cpuSeconds?: number;
  memoryMb?: number;
  network?: NetworkPolicy;
  /** Godot binary; prepare() fills this in when unset. */
  godot?: string;
  /**
   * Run even where namespaces are unavailable (network and filesystem then not
   * enforced; recorded in the log). Default false: refuse to run unconfined.
   */
  allowUnisolated?: boolean;
  /**
   * "check" (default): scripts/ci/check.sh, all four CI steps. "import": only
   * scripts/ci/import.sh plus Genex's whole-project load, a fast build check
   * (no GUT, no Web export) for the gates' tests. "test" (T-34, the engine
   * adapter's test()): only scripts/ci/test.sh, the game's GUT tests.
   */
  mode?: "check" | "import" | "test";
  log?: (line: string) => void;
  /** Where GUT is cached for copies that gained tests/ (default ~/.cache/buildparty/gut). */
  gutCache?: string;
}

export class GodotChecks implements CheckRunner {
  private godot?: string;
  constructor(private opts: GodotCheckOptions = {}) {
    this.godot = opts.godot ?? process.env.GODOT;
  }

  /** The Godot binary in use (after prepare(), or from GODOT). */
  get godotBin(): string | undefined {
    return this.godot;
  }

  private get root(): string {
    return this.opts.repoRoot ?? REPO_ROOT;
  }

  /**
   * Install Godot, web export templates (unless templates is false) and GUT for
   * gameDir, with network on and outside the sandbox: a trusted harness step.
   */
  prepare(gameDir: string, { templates = true } = {}): string {
    const ci = join(this.root, "scripts/ci");
    const r = spawnSync(join(ci, "install-godot.sh"), templates ? ["--templates"] : [], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`install-godot.sh failed: ${r.stderr}`);
    this.godot ??= r.stdout.trim().split("\n").pop();
    if (existsSync(join(gameDir, "tests"))) {
      const r = spawnSync(join(ci, "install-gut.sh"), [gameDir], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(`install-gut.sh failed: ${r.stderr}`);
    }
    return this.godot!;
  }

  /**
   * Sandbox settings for one check run: writes only to the copy and outDir,
   * a private HOME inside outDir (Godot's settings and caches), the host's
   * Godot cache and export templates read-only, no network, no host env.
   */
  sandbox(copyDir: string, outDir: string, logPath: string) {
    const home = join(outDir, "home");
    const hostTemplates = join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "godot/export_templates");
    const link = join(home, ".local/share/godot/export_templates");
    if (existsSync(hostTemplates) && !existsSync(link)) {
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(hostTemplates, link);
    }
    const env: Record<string, string> = { HOME: home, BP_CI_OUT: outDir };
    if (this.godot) {
      env.GODOT = this.godot;
      env.BP_GODOT_CACHE = dirname(dirname(this.godot));
    }
    return {
      env,
      cpuSeconds: this.opts.cpuSeconds ?? 900,
      memoryMb: this.opts.memoryMb ?? 16_384,
      network: this.opts.network ?? ({ mode: "none" } as const),
      filesystem: { writable: [copyDir, outDir], tmpDir: join(outDir, "tmp") },
      requireIsolation: !this.opts.allowUnisolated,
      logFile: logPath,
    };
  }

  async run(copyDir: string, outDir: string): Promise<CheckResult> {
    mkdirSync(outDir, { recursive: true });
    const logPath = join(outDir, "checks.log");
    const started = Date.now();
    const box = this.sandbox(copyDir, outDir, logPath);
    // A worker that adds tests/ needs GUT, but the sandbox has no network.
    const gutNote = provideGut(copyDir, this.root, this.opts.gutCache ?? defaultGutCache());
    const script = this.opts.mode === "import" ? "import.sh" : this.opts.mode === "test" ? "test.sh" : "check.sh";
    // screenshot.sh falls back to xvfb-run, which hangs in the sandbox's pid
    // namespace: give the whole check a display from with-display.sh instead.
    const display = script === "check.sh" && needsVirtualDisplay() ? [join(this.root, "scripts/ci/with-display.sh"), "bash"] : [];
    const r = await runSandboxed("bash", [...display, join(this.root, "scripts/ci", script), copyDir], {
      ...box,
      cwd: copyDir,
      timeoutMs: this.opts.timeoutMs ?? 10 * 60_000,
    });
    let out = (gutNote ? gutNote + "\n" : "") + r.stdout + "\n" + r.stderr;
    const steps = parseSteps(out);
    // import.sh and test.sh print no summary line of their own: the exit code is the step.
    if (script !== "check.sh") steps.push({ name: script.replace(/\.sh$/, ""), ok: r.code === 0 && !r.timedOut });
    const setupFailed = r.code === SANDBOX_SETUP_FAILED && parseSteps(out).length === 0;
    if (setupFailed) {
      steps.length = 0;
      steps.push({ name: "sandbox", ok: false });
      out += "\n" + genexFailure(r.code, r.signal, r.timedOut, r.durationMs, out);
    }
    // Genex's whole-project load (vendor/genex): catches parse errors and broken
    // references in scripts and scenes the main scene does not load. Not after
    // a sandbox setup failure: the project was never imported, so it would
    // only bury the real reason under hundreds of missing-import errors.
    if (this.godot && !r.timedOut && !setupFailed && script !== "test.sh") {
      const g = await runSandboxed(this.godot, ["--headless", "--path", copyDir, "-s", GENEX_CHECK], {
        ...box,
        cwd: copyDir,
        timeoutMs: 120_000,
        cpuSeconds: 300,
      });
      const gout = g.stdout + "\n" + g.stderr;
      const ok = genexCheckOk(g.code, gout);
      out += "\n" + gout;
      // Say why it failed on the last line, where the log tail always shows it.
      if (!ok) out += "\n" + genexFailure(g.code, g.signal, g.timedOut, g.durationMs, gout);
      steps.push({ name: "genex-check", ok });
    }
    const shot = join(outDir, basename(copyDir), "screenshot.png");
    const ok = r.code === 0 && !r.timedOut && steps.length > 0 && steps.every((s) => s.ok);
    return {
      ok,
      steps: r.timedOut ? [...steps, { name: "timeout", ok: false }] : steps,
      screenshot: existsSync(shot) ? shot : undefined,
      logPath,
      logTail: tail(quiet(out), 12000),
      durationMs: Date.now() - started,
    };
  }
}

export function defaultGutCache(): string {
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "buildparty/gut");
}

/**
 * Put the pinned GUT into copyDir/addons/gut when the copy has tests/ (a worker
 * added them) and no GUT of that version. A trusted step outside the sandbox:
 * GUT is fetched once into cacheDir (network on), then copied in. The copy is
 * worker-written, so addons/ and addons/gut must be real folders, never
 * symlinks. Call it only before any untrusted code has run in the copy (the
 * lstat checks and the copy are not race-free against a running process).
 * addons/gut is COPY_ONLY: never diffed or merged. Never throws: returns a
 * note for the log when GUT could not be provided ("" when fine or not needed).
 */
export function provideGut(copyDir: string, repoRoot: string, cacheDir: string): string {
  try {
    if (!existsSync(join(copyDir, "tests"))) return "";
    const version = readFileSync(join(repoRoot, "scripts/ci/gut-version"), "utf8").trim();
    const addons = join(copyDir, "addons");
    const gut = join(addons, "gut");
    const stamp = join(gut, ".bp-version");
    let present = true;
    for (const [rel, p] of [["addons", addons], ["addons/gut", gut]] as const) {
      const st: Stats | undefined = present ? lstatSync(p, { throwIfNoEntry: false }) : undefined;
      if (st && !st.isDirectory()) return `ERROR: GUT not installed: ${rel} is ${st.isSymbolicLink() ? "a symlink" : "not a folder"}.`;
      present = !!st;
    }
    const stampSt: Stats | undefined = present ? lstatSync(stamp, { throwIfNoEntry: false }) : undefined;
    if (stampSt?.isFile() && readFileSync(stamp, "utf8").trim() === version) return "";
    const cached = gutCacheDir(repoRoot, cacheDir, version);
    if (cached.startsWith("ERROR:")) return cached;
    rmSync(gut, { recursive: true, force: true });
    mkdirSync(addons, { recursive: true });
    cpSync(join(cached, "addons/gut"), gut, { recursive: true });
    return "";
  } catch (e) {
    return `ERROR: GUT not installed: ${(e as Error).message.split("\n")[0]}`;
  }
}

/** cacheDir/<version> holding addons/gut, fetched once; installed in a temp folder and renamed into place. */
function gutCacheDir(repoRoot: string, cacheDir: string, version: string): string {
  const cached = join(cacheDir, version);
  const ready = () => existsSync(join(cached, "addons/gut/.bp-version"));
  if (ready()) return cached;
  mkdirSync(cacheDir, { recursive: true });
  const tmp = mkdtempSync(join(cacheDir, `.${version}-`));
  try {
    writeFileSync(join(tmp, "project.godot"), "config_version=5\n");
    const r = spawnSync(join(repoRoot, "scripts/ci/install-gut.sh"), [tmp], { encoding: "utf8", env: { ...process.env, BP_CI_OUT: join(tmp, ".out") } });
    if (r.status !== 0) return `ERROR: GUT ${version} could not be fetched for the copy's tests/: ${(r.stderr || r.stdout).trim().split("\n").pop()}`;
    try {
      renameSync(tmp, cached);
    } catch (e) {
      // Another harness process may have just filled it: use theirs.
      if (ready()) return cached;
      // A leftover folder without a stamp (an old interrupted fill): move it
      // aside, never delete it in place while another process might copy it.
      const stale = `${cached}.stale-${process.pid}-${Date.now()}`;
      renameSync(cached, stale);
      rmSync(stale, { recursive: true, force: true });
      renameSync(tmp, cached);
    }
    return ready() ? cached : `ERROR: GUT ${version} cache at ${cached} has no stamp after install.`;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** No DISPLAY, but Xvfb is installed: run under scripts/ci/with-display.sh. */
export function needsVirtualDisplay(): boolean {
  return !process.env.DISPLAY && spawnSync("which", ["Xvfb"], { stdio: "ignore" }).status === 0;
}

/** Read the "PASS import.sh" / "FAIL test.sh" summary lines check.sh prints. */
export function parseSteps(output: string): CheckStep[] {
  const steps: CheckStep[] = [];
  for (const m of output.matchAll(/^(PASS|FAIL) ([\w.-]+\.sh)\s*$/gm)) {
    steps.push({ name: m[2].replace(/\.sh$/, ""), ok: m[1] === "PASS" });
  }
  return steps;
}

/** A Godot error line, the same test genexCheckOk and genexFailure use. */
const GODOT_ERROR = /(SCRIPT ERROR|Parse Error|^ERROR:)/m;
const ANSI = /\x1b\[[0-9;]*m/g;
/** Godot's shutdown leak report: printed after quit, not a sign the game broke (same rule as scripts/ci/lib.sh). */
export const EXIT_LEAK = /^ERROR: \d+ resources still in use at exit( \(run with --verbose for details\)\.)?\s*$/;
const errorLines = (out: string) => out.replace(ANSI, "").split("\n").filter((l) => GODOT_ERROR.test(l) && !EXIT_LEAK.test(l));

export function genexCheckOk(code: number | null, output: string): boolean {
  return code === 0 && /GENEX_CHECKED \d+/.test(output) && errorLines(output).length === 0;
}

/** confine.sh exits with this when the sandbox could not be set up; the command never ran. */
export const SANDBOX_SETUP_FAILED = 70;

/** One line on why a sandboxed run failed: sandbox setup, timeout, crash, exit code, or Godot's errors. */
export function genexFailure(code: number | null, signal: string | null, timedOut: boolean, ms: number, output: string): string {
  const clean = output.replace(ANSI, "");
  if (code === SANDBOX_SETUP_FAILED) {
    const why = clean.split("\n").filter((l) => /^(confine|with-display)\.sh: /.test(l)).at(-1) ?? "no reason printed";
    return `ERROR: sandbox setup failed (exit 70), Godot never ran: ${why}`;
  }
  const errors = errorLines(clean).length;
  const done = /GENEX_CHECKED (\d+)/.exec(clean)?.[1];
  const s = Math.round(ms / 1000);
  const how = timedOut ? `timed out after ${s} s` : signal ? `killed by ${signal} after ${s} s` : `exit code ${code} after ${s} s`;
  return `ERROR: genex-check failed: ${how}, ${done ? `${done} files loaded` : "did not finish loading"}, ${errors} error line(s)`;
}

/** The sandbox's socket-scan notes ("find: ...: Permission denied") are noise in a build log; the full log keeps them. */
export function quiet(log: string): string {
  return log
    .split("\n")
    .filter((l) => !/^find: .*: Permission denied$/.test(l) && !/^confine\.sh: socket scan could not list/.test(l))
    .join("\n");
}

export function tail(s: string, n: number): string {
  return s.length <= n ? s : "...\n" + s.slice(s.length - n);
}

export function readGameSoul(gameDir: string): string | undefined {
  for (const p of [".buildparty/GameSoul.md", "GameSoul.md"]) {
    const f = join(gameDir, p);
    if (existsSync(f)) return readFileSync(f, "utf8");
  }
  return undefined;
}
