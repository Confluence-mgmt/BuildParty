/**
 * Builds a .pck patch with Godot's own exporter (T-20): `--export-pack` on a
 * scratch copy of the game with one extra preset, "bp-patch", whose filter is
 * "resources" and whose file list is the changed files. Scripts go in as
 * binary tokens (.gdc plus a .remap), the same as the Web export, so one patch
 * works in the web build and in a `--path` game server. The game's own
 * export_presets.cfg is never touched.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { checkPartyProject, godotEnv } from "../../gamehost/src/godot-env.ts";
import { runGodot } from "../../sandbox/src/run.ts";
import { embedModelTextures, importCheckModels, issueText } from "../../sandbox/src/world-models.ts";
import { hash } from "./diff.ts";

export const PATCH_PRESET = "bp-patch";
/** Never copied from a game's root (export output, git, npm). Nested folders of the same name are game content. */
export const ROOT_SKIP = new Set(["build", ".git", "node_modules"]);

export interface PackResult {
  file: string;
  sha256: string;
  bytes: number;
  ms: number;
}

/** The preset block appended to a scratch copy's export_presets.cfg. */
export function patchPreset(index: number, files: string[]): string {
  const list = files.map((f) => JSON.stringify(f)).join(", ");
  return [
    `[preset.${index}]`,
    "",
    `name="${PATCH_PRESET}"`,
    'platform="Web"',
    "runnable=false",
    "dedicated_server=false",
    'custom_features=""',
    'export_filter="resources"',
    `export_files=PackedStringArray(${list})`,
    'include_filter=""',
    'exclude_filter=""',
    'export_path=""',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    "encrypt_pck=false",
    "encrypt_directory=false",
    "script_export_mode=1",
    "",
    `[preset.${index}.options]`,
    "",
    "variant/extensions_support=false",
    "variant/thread_support=false",
    "",
  ].join("\n");
}

function nextPresetIndex(cfg: string): number {
  const used = [...cfg.matchAll(/^\[preset\.(\d+)\]/gm)].map((m) => Number(m[1]));
  return used.length ? Math.max(...used) + 1 : 0;
}

/**
 * Runs Godot as an editor (import, export) on a party's game. T-26b: the game
 * folder is checked for editor code first (plugins, @tool, GDExtension), and
 * Godot gets an allowlisted env in a private HOME, never the app's secrets.
 * T-26f: its 3D models pass the licence and pre-check (inside
 * checkPartyProject) and a sandboxed import of their own first, so a base
 * build and a live patch take the same path.
 */
async function run(godot: string, args: string[], logFile: string, timeoutMs: number, gameDir: string): Promise<number> {
  const safe = checkPartyProject(gameDir);
  if (!safe.ok) {
    writeFileSync(logFile, `${safe.reason}\n`);
    throw new Error(safe.reason);
  }
  const models = await importCheckModels(godot, gameDir);
  if (!models.ok) {
    const reason = `${models.issues.length === 1 ? "A 3D model" : `${models.issues.length} 3D model files`} can't go into the world: ${models.issues.map(issueText).join(" ")}`;
    writeFileSync(logFile, `${reason}\n`);
    throw new Error(reason);
  }
  // Embedded model pictures stay inside the imported scene (no loose PNG copies of licensed textures).
  embedModelTextures(gameDir);
  // The model check can take a while: check the folder again right before Godot opens it.
  const again = checkPartyProject(gameDir);
  if (!again.ok) {
    writeFileSync(logFile, `${again.reason}\n`);
    throw new Error(again.reason);
  }
  const genv = godotEnv();
  return new Promise<number>((resolve) => {
    const out: Buffer[] = [];
    const child = runGodot(args.includes("--import") ? "import" : "export", godot, args, { env: genv.env });
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => out.push(b));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.once("close", (code) => {
      clearTimeout(timer);
      writeFileSync(logFile, Buffer.concat(out));
      resolve(code ?? -1);
    });
    child.once("error", () => {
      clearTimeout(timer);
      writeFileSync(logFile, Buffer.concat(out));
      resolve(-1);
    });
  }).finally(() => genv.dispose());
}

/**
 * A scratch copy of a game (with its .godot import cache, so the export does
 * not import again). Callers remove it with rmSync.
 */
export function scratchCopy(gameDir: string, root = tmpdir()): string {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "bp-patch-"));
  cpSync(gameDir, dir, { recursive: true, filter: (src) => !ROOT_SKIP.has(relative(gameDir, src)) });
  return dir;
}

/** Imports a game folder (fills .godot/) so it can run or export. */
export async function importGame(godot: string, gameDir: string, logFile: string): Promise<void> {
  const code = await run(godot, ["--headless", "--path", gameDir, "--import"], logFile, 300_000, gameDir);
  if (code !== 0) throw new Error(`godot --import exited ${code} (log: ${logFile})`);
}

/**
 * Exports `files` (res:// paths) of gameDir as one .pck at outFile. Throws
 * with the exporter's log tail when the export fails.
 */
export async function buildPack(opts: { godot: string; gameDir: string; files: string[]; outFile: string; scratchRoot?: string }): Promise<PackResult> {
  const t0 = Date.now();
  if (opts.files.length === 0) throw new Error("no files to pack");
  const dir = scratchCopy(opts.gameDir, opts.scratchRoot);
  try {
    const cfgPath = join(dir, "export_presets.cfg");
    const cfg = existsSync(cfgPath) ? readFileSync(cfgPath, "utf8") : "";
    writeFileSync(cfgPath, `${cfg.trimEnd()}\n\n${patchPreset(nextPresetIndex(cfg), opts.files)}`);
    mkdirSync(dirname(opts.outFile), { recursive: true });
    rmSync(opts.outFile, { force: true });
    // The log stays out of the folder clients download patches from.
    const log = `${dir}.log`;
    const code = await run(opts.godot, ["--headless", "--path", dir, "--export-pack", PATCH_PRESET, opts.outFile], log, 300_000, dir);
    if (code !== 0 || !existsSync(opts.outFile)) {
      const tail = existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-15).join("\n") : "";
      throw new Error(`patch export failed (exit ${code}):\n${tail}`);
    }
    return { file: opts.outFile, sha256: hash(opts.outFile), bytes: statSync(opts.outFile).size, ms: Date.now() - t0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(`${dir}.log`, { force: true });
  }
}
