#!/usr/bin/env node
// T-45: SteamPipe layout generator (decision 0045, docs/features/steam.md).
//
// Turns a desktop export (server/engines/godot/export-desktop: desktop.json
// plus one folder per platform) into the folder SteamPipe's ContentBuilder
// expects:
//
//   <out>/content/<platform>/...           one depot's files per platform
//   <out>/scripts/app_build.vdf            AppID, Desc, Preview, ContentRoot, BuildOutput, Depots
//   <out>/scripts/depot_build_<platform>.vdf
//   <out>/output/                          SteamPipe's logs and manifests (BuildOutput)
//   <out>/layout.json                      what was laid out (ids, placeholders, files)
//
// Dry (the default, and always without real ids): Preview "1" and
// placeholder ids (app 1000, depots 1001-1003), so `steamcmd
// +run_app_build` would only write a manifest. Credentials are never read or
// written here: upload.sh logs in with Steam's saved login token.
//
//   node tools/steam/steampipe.mjs layout --builds <desktop export dir> --out <dir> [--real] [--set-live <branch>]
//     ids from STEAM_APP_ID, STEAM_DEPOT_WINDOWS, STEAM_DEPOT_LINUX, STEAM_DEPOT_MACOS
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const PLATFORMS = ["windows", "linux", "macos"];
/** Placeholder ids for a dry layout (Steam's usual pattern: depots follow the app id). */
export const PLACEHOLDER = { app: "1000", windows: "1001", linux: "1002", macos: "1003" };
const ENV = { windows: "STEAM_DEPOT_WINDOWS", linux: "STEAM_DEPOT_LINUX", macos: "STEAM_DEPOT_MACOS" };
const ID = /^[1-9][0-9]{0,9}$/;
const BRANCH = /^[A-Za-z0-9_-]{1,64}$/;

/** A VDF string: quotes and backslashes escaped, no control characters, one line. */
export function vdfString(s) {
  return `"${String(s)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')}"`;
}

/** A VDF block from nested [key, value | entries] pairs (keys may repeat, so pairs, not an object). */
export function vdf(entries, indent = "") {
  return entries
    .map(([k, v]) => (Array.isArray(v) ? `${indent}${vdfString(k)}\n${indent}{\n${vdf(v, `${indent}\t`)}${indent}}\n` : `${indent}${vdfString(k)}\t${vdfString(v)}\n`))
    .join("");
}

/** Text for a `//` comment line: one line, no control characters. */
const oneLine = (s) => String(s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").slice(0, 200);

/** Reads and checks <builds>/desktop.json. */
export function readManifest(builds) {
  const file = join(builds, "desktop.json");
  if (!existsSync(file)) throw new Error(`${file} not found: run the desktop export first`);
  const m = JSON.parse(readFileSync(file, "utf8"));
  if (m.format !== 1 || !Array.isArray(m.platforms) || !m.platforms.length) throw new Error(`${file}: not a desktop export manifest`);
  for (const p of m.platforms) {
    if (!PLATFORMS.includes(p.id)) throw new Error(`${file}: unknown platform ${p.id}`);
    if (typeof p.dir !== "string" || p.dir !== p.id) throw new Error(`${file}: platform ${p.id} has a bad folder`);
    if (!existsSync(join(builds, p.dir))) throw new Error(`${file}: no ${p.dir}/ folder`);
  }
  return m;
}

/**
 * The ids a layout uses. Real: every id must be in env (refuses otherwise).
 * Dry: env ids where set, placeholders for the rest, `placeholders` true when any is.
 */
export function steamIds(platforms, env, real) {
  const app = env.STEAM_APP_ID ?? "";
  const ids = { app: ID.test(app) ? app : PLACEHOLDER.app, depots: {}, placeholders: !ID.test(app) };
  for (const p of platforms) {
    const v = env[ENV[p]] ?? "";
    ids.depots[p] = ID.test(v) ? v : PLACEHOLDER[p];
    if (!ID.test(v)) ids.placeholders = true;
  }
  if (real && ids.placeholders) {
    const missing = [!ID.test(app) && "STEAM_APP_ID", ...platforms.filter((p) => !ID.test(env[ENV[p]] ?? "")).map((p) => ENV[p])].filter(Boolean);
    throw new Error(`a real layout needs numeric ${missing.join(", ")}`);
  }
  const all = [ids.app, ...Object.values(ids.depots)];
  if (new Set(all).size !== all.length) throw new Error("the app and depot ids must all differ");
  return ids;
}

function filesOf(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) throw new Error(`${relative(root, abs)} is a link: a depot holds files only`);
      if (st.isDirectory()) walk(abs);
      else out.push({ path: relative(root, abs).split(sep).join("/"), bytes: st.size });
    }
  };
  walk(root);
  return out;
}

/**
 * Writes the SteamPipe layout into `out` (emptied first). Returns layout.json's content.
 * o: { builds, out, env = process.env, real = false, setLive }
 */
export function layout(o) {
  const env = o.env ?? process.env;
  const real = !!o.real;
  if (o.setLive !== undefined && (!BRANCH.test(o.setLive) || o.setLive === "default")) throw new Error("--set-live takes a beta branch name (letters, digits, _ -), never default");
  const m = readManifest(o.builds);
  const platforms = m.platforms.map((p) => p.id);
  const ids = steamIds(platforms, env, real);
  const out = resolve(o.out);
  if (resolve(o.builds).startsWith(`${out}${sep}`) || resolve(o.builds) === out) throw new Error("--out must not hold the builds");
  rmSync(out, { recursive: true, force: true });
  for (const d of ["content", "scripts", "output"]) mkdirSync(join(out, d), { recursive: true });
  const depots = [];
  for (const p of m.platforms) {
    const content = join(out, "content", p.id);
    cpSync(join(o.builds, p.dir), content, { recursive: true, verbatimSymlinks: true });
    const file = `depot_build_${p.id}.vdf`;
    writeFileSync(
      join(out, "scripts", file),
      `// T-45: ${oneLine(p.label)} depot of ${oneLine(m.title)}${ids.placeholders ? " (placeholder id: dry layout)" : ""}\n` +
        vdf([
          [
            "DepotBuild",
            [
              ["DepotID", ids.depots[p.id]],
              ["ContentRoot", `../content/${p.id}/`],
              [
                "FileMapping",
                [
                  ["LocalPath", "*"],
                  ["DepotPath", "."],
                  ["Recursive", "1"],
                ],
              ],
              ["FileExclusion", "*.pdb"],
            ],
          ],
        ]),
    );
    depots.push({ platform: p.id, label: p.label, depotId: ids.depots[p.id], script: `scripts/${file}`, signed: !!p.signed, files: filesOf(content) });
  }
  const preview = !real;
  // Free text from the game: no quotes, backslashes or braces at all, so no KeyValues parser (escapes on or off) can read new keys out of it.
  const plain = (s) => oneLine(s).replace(/"/g, "'").replace(/[\\{}]/g, " ");
  const desc = `${plain(m.title)}${m.version ? ` ${plain(m.version)}` : ""} (BuildParty${preview ? " dry run" : ""})`.slice(0, 200);
  const app = [
    ["AppID", ids.app],
    ["Desc", desc],
    ["Preview", preview ? "1" : "0"],
    ["ContentRoot", "../content/"],
    ["BuildOutput", "../output/"],
    ...(o.setLive && real ? [["SetLive", o.setLive]] : []),
    ["Depots", depots.map((d) => [d.depotId, d.script.replace(/^scripts\//, "")])],
  ];
  writeFileSync(join(out, "scripts", "app_build.vdf"), `// T-45: SteamPipe app build for ${oneLine(m.title)}${preview ? " (Preview: nothing is uploaded)" : ""}\n${vdf([["AppBuild", app]])}`);
  const summary = { format: 1, title: m.title, version: m.version ?? null, slug: m.slug, appId: ids.app, preview, placeholders: ids.placeholders, setLive: (real && o.setLive) || null, appBuild: "scripts/app_build.vdf", depots };
  writeFileSync(join(out, "layout.json"), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

function cli(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--real") flags.real = true;
    else if (a.startsWith("--")) flags[a.slice(2)] = rest[++i];
  }
  if (cmd !== "layout" || !flags.builds || !flags.out) {
    console.error("usage: steampipe.mjs layout --builds <desktop export dir> --out <dir> [--real] [--set-live <branch>]");
    return 2;
  }
  try {
    const s = layout({ builds: flags.builds, out: flags.out, real: flags.real, setLive: flags["set-live"] });
    const files = s.depots.reduce((n, d) => n + d.files.length, 0);
    console.log(`${s.preview ? "DRY" : "REAL"}: SteamPipe layout for ${s.title} in ${flags.out}: app ${s.appId}, ${s.depots.length} depots (${s.depots.map((d) => `${d.platform} ${d.depotId}`).join(", ")}), ${files} files${s.placeholders ? ", placeholder ids" : ""}`);
    return 0;
  } catch (e) {
    console.error(`FAIL: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = cli(process.argv.slice(2));
