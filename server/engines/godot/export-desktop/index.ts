/**
 * T-45: Godot desktop export (decision 0045). `exportDesktop()` builds a game
 * for Windows, Linux and macOS (universal, unsigned) on a copy of its folder
 * and swaps the result into `out` only when every platform built:
 *
 *   out/desktop.json                 what was built (files, sizes, SHA-256, signed or not)
 *   out/<platform>/...               the build, ready for a SteamPipe depot (tools/steam)
 *   out/<name>-<platform>.zip        the same, zipped, for a download
 *
 * The party's export_presets.cfg is never used (presets.ts), a project with
 * editor plugins or `@tool` scripts is refused before Godot opens it (T-26b),
 * and Godot runs isolated (run.ts). The GodotAdapter reaches this through
 * `export(gameDir, "desktop", out)`.
 */
import { createHash } from "node:crypto";
import { chmodSync, cpSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { checkPartyProject, godotEnv, hostTemplatesDir } from "../../../gamehost/src/godot-env.ts";
import { DESKTOP_PLATFORMS, enableEtc2Astc, isDesktopPlatform, PLATFORM_INFO, safeName, serverDesktopPresets, type DesktopPlatform } from "./presets.ts";
import { runGodotExport } from "./run.ts";
import { writeZip, zipEntries } from "./zip.ts";

export * from "./presets.ts";
export { writeZip, zipEntries, type ZipEntryInfo } from "./zip.ts";

/** Stock template files each platform needs (scripts/ci/install-godot.sh --desktop-templates installs them). */
export const DESKTOP_TEMPLATES: Readonly<Record<DesktopPlatform, string>> = {
  windows: "windows_release_x86_64.exe",
  linux: "linux_release.x86_64",
  macos: "macos.zip",
};

export interface DesktopFile {
  /** Relative to the platform folder, with `/`. */
  path: string;
  bytes: number;
  sha256: string;
  executable: boolean;
}

export interface DesktopBuild {
  id: DesktopPlatform;
  label: string;
  arch: string;
  signed: boolean;
  note?: string;
  /** The platform folder in `out`. */
  dir: string;
  /** What a player starts (a file, or the .app folder on macOS). */
  executable: string;
  zip: string;
  zipBytes: number;
  zipSha256: string;
  files: DesktopFile[];
}

export interface DesktopManifest {
  format: 1;
  /** The game's id (file names are made from it). */
  slug: string;
  /** The game's name: the `title` option, else its GameSoul.md title, else project.godot's config/name (T-46). */
  title: string;
  /** The version the caller named (a tag or commit), if any. */
  version?: string;
  godot: string;
  godotSteam: boolean;
  builtAt: string;
  platforms: DesktopBuild[];
}

export interface DesktopExportOptions {
  platforms?: readonly DesktopPlatform[];
  /** The game's id; default the folder's name. */
  slug?: string;
  version?: string;
  /**
   * The game's name in the builds (window title, manifest, SteamPipe Desc). Default: the
   * game's GameSoul.md title (`.buildparty/` or an export's `recipe/`), else project.godot's
   * config/name (a kit copy's is the kit's own name, T-46).
   */
  title?: string;
  /** Per platform. Default 300 s. */
  timeoutMs?: number;
  logFile?: string;
  log?: (l: string) => void;
  /** Copy only these game files (relative, `/`; a saved version's tracked files). Default: the whole folder. */
  files?: readonly string[];
  /** Keep the per-platform folders next to the zips (default true: SteamPipe needs them; the download route keeps only the zips). */
  keepFolders?: boolean;
  /** Environment to read BP_GODOTSTEAM* and the template folder from (default process.env). */
  env?: NodeJS.ProcessEnv;
}

export interface DesktopExportResult {
  ok: boolean;
  detail: string;
  manifest?: DesktopManifest;
}

/**
 * Godot's licence, shipped next to every desktop build (MIT asks for the
 * notice in copies; tools/licenses/tools.json "Godot export templates").
 */
export const GODOT_LICENSE_FILE = "GODOT-LICENSE.txt";
export const GODOT_LICENSE = `This game was made with Godot Engine (https://godotengine.org/license/).

Copyright (c) 2014-present Godot Engine contributors (see AUTHORS.md).
Copyright (c) 2007-2014 Juan Linietsky, Ariel Manzur.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Godot's third-party components and their licences:
https://github.com/godotengine/godot/blob/master/COPYRIGHT.txt
`;

/**
 * What the scratch copy leaves out: the folder's own `.git` and `build/`, and
 * `.godot/` (Godot's import cache, which a running world can write: a cached
 * import there could be a link to a server file or bytes that never came
 * from the game's sources, so Godot re-imports from source). Links anywhere
 * are collected and refuse the export.
 */
const DROP_TOP = [".git", "build", ".godot"];
const copyFilter = (root: string, links: string[], only?: Set<string>) => (p: string) => {
  const rel = relative(root, p);
  if (rel === "") return true;
  if (DROP_TOP.some((d) => rel === d || rel.startsWith(`${d}${sep}`))) return false;
  if (only && !only.has(rel.split(sep).join("/"))) return false;
  if (lstatSync(p).isSymbolicLink()) {
    links.push(rel);
    return false;
  }
  return true;
};

/** Missing stock templates for these platforms (empty = ready). */
export function missingDesktopTemplates(platforms: readonly DesktopPlatform[] = DESKTOP_PLATFORMS, env: NodeJS.ProcessEnv = process.env, version = godotVersion()): string[] {
  const dir = join(hostTemplatesDir(env), `${version}.stable`);
  return platforms.map((p) => DESKTOP_TEMPLATES[p]).filter((f) => !existsSync(join(dir, f)));
}

/** The pinned Godot version (scripts/ci/godot-version). */
export function godotVersion(): string {
  try {
    return readFileSync(new URL("../../../../scripts/ci/godot-version", import.meta.url), "utf8").trim();
  } catch {
    return "4.6.3";
  }
}

/**
 * GodotSteam (MIT, GDExtension, stock templates) behind BP_GODOTSTEAM=1.
 * Off by default. A party game may not carry native code (T-26b refuses
 * .so/.dll/.gdextension), so the server copies its own vetted copy from
 * BP_GODOTSTEAM_DIR into the export after the party check.
 */
export function godotSteamSetting(env: NodeJS.ProcessEnv = process.env): { on: false } | { on: true; dir: string } | { on: true; problem: string } {
  if (env.BP_GODOTSTEAM !== "1") return { on: false };
  const dir = env.BP_GODOTSTEAM_DIR ?? "";
  if (!dir || !existsSync(join(dir, "godotsteam.gdextension"))) return { on: true, problem: "BP_GODOTSTEAM=1 but BP_GODOTSTEAM_DIR has no godotsteam.gdextension (see decision 0045, Steam desktop exports)" };
  return { on: true, dir };
}

function sha256File(file: string): Promise<string> {
  return new Promise((ok, bad) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (d) => h.update(d))
      .on("end", () => ok(h.digest("hex")))
      .on("error", bad);
  });
}

/** application/config/name from project.godot, or the fallback. */
export function projectTitle(projectGodot: string, fallback: string): string {
  let section = "";
  for (const line of projectGodot.split(/\r?\n/)) {
    const head = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (head) section = head[1]!.trim();
    else if (section === "application") {
      const m = /^\s*config\/name\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(line);
      if (m) {
        try {
          return (JSON.parse(`"${m[1]}"`) as string).slice(0, 120) || fallback;
        } catch {
          return m[1]!.slice(0, 120) || fallback;
        }
      }
    }
  }
  return fallback;
}

/** A title as builds carry it: no control characters, at most 120 characters (code points, never half an emoji). */
export function cleanTitle(raw: string): string {
  return Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, "").trim()).slice(0, 120).join("").replace(/\p{Cs}/gu, "").trim();
}

/**
 * The first `# ` heading of the game's GameSoul.md, if any (T-46). Only a regular file reached
 * through real folders: neither the file nor `.buildparty/` / `recipe/` may be a link. The
 * exporter calls it on its own scratch copy, after the link refusal and the file list.
 */
export function gameSoulTitle(gameDir: string): string | undefined {
  for (const rel of [".buildparty/GameSoul.md", "recipe/GameSoul.md"]) {
    const dir = lstatSync(join(gameDir, dirname(rel)), { throwIfNoEntry: false });
    if (!dir?.isDirectory()) continue;
    const f = join(gameDir, rel);
    const st = lstatSync(f, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > 256 * 1024) continue;
    const m = /^#[ \t]+(.+)$/m.exec(readFileSync(f, "utf8"));
    const t = m?.[1] ? cleanTitle(m[1]) : "";
    if (t) return t;
  }
  return undefined;
}

/** project.godot with application/config/name set to `title` (added to [application] when missing). */
export function withProjectTitle(projectGodot: string, title: string): string {
  const value = `config/name=${JSON.stringify(title)}`;
  const lines = projectGodot.split(/\r?\n/);
  let section = "";
  let appAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const head = /^\s*\[([^\]]+)\]\s*$/.exec(lines[i]!);
    if (head) {
      section = head[1]!.trim();
      if (section === "application") appAt = i;
    } else if (section === "application" && /^\s*config\/name\s*=/.test(lines[i]!)) {
      lines[i] = value;
      return lines.join("\n");
    }
  }
  if (appAt >= 0) lines.splice(appAt + 1, 0, value);
  else lines.push("", "[application]", "", value);
  return lines.join("\n");
}

/**
 * Exports `gameDir` for desktop into `out` (see the file comment). Scratch
 * folders sit next to `out` with a leading dot, like the Web export.
 */
export async function exportDesktop(godot: string, gameDir: string, out: string, o: DesktopExportOptions = {}): Promise<DesktopExportResult> {
  const env = o.env ?? process.env;
  const platforms = [...new Set(o.platforms ?? DESKTOP_PLATFORMS)];
  const bad = platforms.find((p) => !isDesktopPlatform(p));
  if (bad || !platforms.length) return { ok: false, detail: `desktop platforms are ${DESKTOP_PLATFORMS.join(", ")}, not ${bad ?? "none"}` };
  const slug = safeName(o.slug ?? basename(gameDir));
  const logFile = o.logFile ?? `${out}.export.log`;
  const fail = (detail: string, text = detail): DesktopExportResult => {
    mkdirSync(dirname(logFile), { recursive: true });
    writeFileSync(logFile, `${text}\n`);
    return { ok: false, detail };
  };
  const steam = godotSteamSetting(env);
  if (steam.on && "problem" in steam) return fail(steam.problem);
  const missing = missingDesktopTemplates(platforms, env);
  if (missing.length) return fail(`no Godot export templates for ${missing.join(", ")} (scripts/ci/install-godot.sh --desktop-templates)`);

  const parent = dirname(out);
  mkdirSync(parent, { recursive: true });
  const name = basename(out);
  for (const f of readdirSync(parent)) if (f.startsWith(`.${name}.`)) rmSync(join(parent, f), { recursive: true, force: true });
  const scratch = mkdtempSync(join(parent, `.${name}.build-`));
  const src = join(scratch, "game");
  const dest = join(scratch, "desktop");
  let log = "";
  try {
    const links: string[] = [];
    // A file list keeps those files and the folders on their way.
    const only = o.files ? new Set(o.files.flatMap((f) => f.split("/").map((_, i, a) => a.slice(0, i + 1).join("/")))) : undefined;
    await cp(gameDir, src, { recursive: true, filter: copyFilter(gameDir, links, only) });
    if (links.length) return fail(`the game has links (${links.slice(0, 3).join(", ")}): a build holds only the game's own files`);
    // T-26b: an editor run executes @tool scripts and editor plugins; refuse those before Godot opens the project.
    const check = checkPartyProject(src);
    if (!check.ok) return fail(check.reason);
    const presets = join(src, "export_presets.cfg");
    // The party's file is replaced, never written through (a link would point elsewhere).
    if (existsSync(presets) || lstatSync(presets, { throwIfNoEntry: false })) rmSync(presets, { force: true });
    writeFileSync(presets, serverDesktopPresets(slug, platforms), { flag: "wx" });
    const projectFile = join(src, "project.godot");
    const projectText = readFileSync(projectFile, "utf8");
    // T-46: the game's own name, not the kit's (a party game's project.godot keeps the kit's config/name).
    // From the scratch copy: links were refused and only the version's files were copied.
    const asked = cleanTitle(o.title ?? "") || gameSoulTitle(src);
    const title = asked ?? projectTitle(projectText, slug);
    let text = asked && asked !== projectTitle(projectText, "") ? withProjectTitle(projectText, asked) : projectText;
    if (platforms.includes("macos")) text = enableEtc2Astc(text);
    if (text !== projectText) writeFileSync(projectFile, text);
    if (steam.on && "dir" in steam) cpSync(steam.dir, join(src, "addons", "godotsteam"), { recursive: true });

    mkdirSync(join(scratch, "home"), { recursive: true });
    const genv = godotEnv({ LANG: "C.UTF-8" }, { home: join(scratch, "home"), hostEnv: env });
    const builds: DesktopBuild[] = [];
    try {
      for (const id of platforms) {
        const p = PLATFORM_INFO[id];
        const dir = join(dest, id);
        mkdirSync(dir, { recursive: true });
        const target = join(dir, p.output(slug));
        const t0 = Date.now();
        const r = await runGodotExport(godot, ["--headless", "--path", src, "--export-release", p.preset, target], { env: genv.env, timeoutMs: o.timeoutMs ?? 300_000, log: o.log });
        log += `== ${p.preset} (exit ${r.code}, ${((Date.now() - t0) / 1000).toFixed(1)} s)\n${r.text}\n`;
        if (r.code !== 0 || !existsSync(target)) return fail(`${id}: exit ${r.code}${existsSync(target) ? "" : `, no ${p.output(slug)}`}`, log);
        if (id === "linux") chmodSync(target, 0o755);
        if (id === "macos" && !existsSync(join(target, "Contents", "MacOS"))) return fail("macos: the .app has no Contents/MacOS", log);
        writeFileSync(join(dir, GODOT_LICENSE_FILE), GODOT_LICENSE);
        builds.push({ id, label: p.label, arch: p.arch, signed: p.signed, ...(p.note ? { note: p.note } : {}), dir: id, executable: p.output(slug), zip: `${slug}-${id}.zip`, zipBytes: 0, zipSha256: "", files: [] });
      }
    } finally {
      genv.dispose();
    }
    for (const b of builds) {
      const dir = join(dest, b.dir);
      for (const e of zipEntries(dir)) {
        if (e.dir) continue;
        b.files.push({ path: e.info.path, bytes: e.info.bytes, sha256: await sha256File(e.abs), executable: e.info.mode === 0o755 });
      }
      const zip = join(dest, b.zip);
      await writeZip(dir, zip);
      b.zipBytes = statSync(zip).size;
      b.zipSha256 = await sha256File(zip);
    }
    const manifest: DesktopManifest = {
      format: 1,
      slug,
      title,
      ...(o.version ? { version: o.version } : {}),
      godot: godotVersion(),
      godotSteam: steam.on,
      builtAt: new Date().toISOString(),
      platforms: builds,
    };
    if (o.keepFolders === false) for (const b of builds) rmSync(join(dest, b.dir), { recursive: true, force: true });
    writeFileSync(join(dest, "desktop.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    rmSync(logFile, { force: true });
    if (existsSync(out)) renameSync(out, join(scratch, "old"));
    renameSync(dest, out);
    return { ok: true, detail: "ok", manifest };
  } catch (e) {
    return fail(`desktop export failed: ${(e as Error).message}`, `${log}\n${(e as Error).stack ?? e}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Reads `out/desktop.json`, or undefined. */
export function readDesktopManifest(out: string): DesktopManifest | undefined {
  try {
    const m = JSON.parse(readFileSync(join(out, "desktop.json"), "utf8")) as DesktopManifest;
    return m.format === 1 && Array.isArray(m.platforms) ? m : undefined;
  } catch {
    return undefined;
  }
}
