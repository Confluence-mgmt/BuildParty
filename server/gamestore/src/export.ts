/**
 * Export (T-28): a version of a game as a zip anyone can open in stock
 * Godot 4.6.3.
 *
 *   <gameId>/                 the Godot project at that tag
 *   <gameId>/README.md        kit, credits, licenses, asset list, how to open
 *                             (BUILDPARTY.md when the game has its own README.md)
 *   <gameId>/recipe/          GameSoul.md, style-bible.md, plan.json,
 *                             assets.json, style frames, demos, plan history,
 *                             prompts (with a .gdignore so Godot skips it)
 *
 * Left out: everything else in .buildparty/ (tokens, run logs, server state),
 * Godot's .godot/ cache and export credentials, .env files, keys and
 * certificates, and the CI-only addon. Built with `git archive` straight from
 * the tag, so files that were never committed cannot leak in.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { git, gitRawAsync } from "./git.ts";
import { MAIN, type CreditLink, type GameStore, type SnapshotSource } from "./store.ts";
import { creditsFromManifest, creditsMarkdown } from "../../assets/tools/credit-lines.ts";

/** Files under .buildparty/ that are the recipe (everything else there stays private). */
export const RECIPE = [
  "GameSoul.md",
  "style-bible.md",
  "plan.json",
  "assets.json",
  "style-frames/",
  "demos/",
  "plan-history/",
  "prompts/",
];

/** Folder names never exported, at any depth, in any case. */
const PRIVATE_DIRS = new Set([".buildparty", ".godot", ".git", ".import"]);
/** Secret-looking file names (matched on the lower-cased name). */
const SECRET_NAME = [/^\.env$/, /^\.env\./, /\.(pem|key|p12|pfx|keystore|jks)$/, /^id_(rsa|ed25519|ecdsa|dsa)/, /^export_credentials\.cfg$/, /^\.npmrc$/, /^\.netrc$/];

function secretName(name: string): boolean {
  const n = name.toLowerCase();
  return SECRET_NAME.some((r) => r.test(n));
}

/** True for a .buildparty/ file that is part of the recipe (and not secret-looking). */
export function isRecipe(path: string): boolean {
  if (!path.startsWith(".buildparty/")) return false;
  const rest = path.slice(".buildparty/".length);
  const parts = rest.split("/");
  if (parts.some((p) => PRIVATE_DIRS.has(p.toLowerCase()) || secretName(p))) return false;
  return RECIPE.some((r) => (r.endsWith("/") ? rest.startsWith(r) : rest === r));
}

/** True when a path is in the export's project part: an allow-list check on every committed file. */
export function isExported(path: string): boolean {
  const parts = path.split("/");
  if (parts.some((p) => PRIVATE_DIRS.has(p.toLowerCase()))) return false;
  if (parts.some(secretName)) return false;
  if (path.toLowerCase().startsWith("addons/buildparty_ci/")) return false;
  return true;
}

/**
 * T-30b: what a remix starts from = what the public export of that version
 * holds. Project files that pass `isExported` as they are, recipe files
 * (`isRecipe`) rewritten by `scrub`, the same function the export uses for
 * people outside the party (the gallery's scrubFile), so the two can never
 * drift apart. Everything else stays behind.
 */
export function publicSnapshot(scrub: (path: string, body: Buffer) => Buffer): Pick<SnapshotSource, "select" | "rewrite"> {
  return {
    select: (path) => (isRecipe(path) ? "rewrite" : isExported(path) ? "keep" : undefined),
    rewrite: scrub,
  };
}

export interface ExportResult {
  filename: string;
  zip: Buffer;
  version: string;
  commit: string;
  /** Paths in the zip (for tests and logs). */
  recipe: string[];
}

interface AssetLine {
  file?: string;
  provider?: string;
  model?: string;
  license?: string;
}

/**
 * Builds the export zip for `version` (a tag, or "main" for the last commit).
 * Only files that pass `isExported` go in, each named as a literal pathspec,
 * so nothing is included by a pattern that missed a case.
 */
export interface ExportOptions {
  /**
   * T-30: is an ancestor in a remix's credit chain still live (the same game,
   * still published)? Default: it still exists. A link that isn't live is
   * marked "(original removed)" in the README.
   */
  creditLive?: (link: CreditLink) => boolean;
  /** T-29: rewrites each recipe file (a download by someone outside the party gets the scrubbed recipe). */
  recipeFile?: (path: string, body: Buffer) => Buffer;
  /**
   * T-38: builds extra files into the zip's top folder from the project at
   * that version (a Roblox game's .rbxl). Gets a folder holding exactly the
   * exported project files and a scratch folder; returns files to add (name
   * in the zip, absolute path), or none.
   */
  extra?: (project: string, scratch: string) => Promise<{ name: string; path: string }[]>;
}

export async function exportGame(store: GameStore, id: string, version: string = MAIN, o: ExportOptions = {}): Promise<ExportResult> {
  const commit = store.resolve(id, version);
  const files = store.files(id, version);
  const recipe = files.filter(isRecipe);
  const tmp = mkdtempSync(join(tmpdir(), "bp-export-"));
  try {
    const add: string[] = [];
    // Recipe files, each under recipe/<its path inside .buildparty>.
    for (const f of recipe) {
      const rel = f.slice(".buildparty/".length);
      const local = join(tmp, "recipe", rel);
      mkdirSync(dirname(local), { recursive: true });
      const body = store.read(id, f, version);
      writeFileSync(local, o.recipeFile ? o.recipeFile(f, body) : body);
      const dir = posix.dirname(rel);
      add.push(`--prefix=${id}/recipe/${dir === "." ? "" : dir + "/"}`, `--add-file=${local}`);
    }
    writeFileSync(join(tmp, ".gdignore"), "");
    add.push(`--prefix=${id}/recipe/`, `--add-file=${join(tmp, ".gdignore")}`);
    const readmeName = files.includes("README.md") ? "BUILDPARTY.md" : "README.md";
    const readmeDir = join(tmp, "readme");
    mkdirSync(readmeDir);
    writeFileSync(join(readmeDir, readmeName), readme(store, id, version, commit, files, recipe, o));
    add.push(`--prefix=${id}/`, `--add-file=${join(readmeDir, readmeName)}`);
    if (o.extra) {
      // The project as exported (no .buildparty, no secrets), so a build sees exactly what the zip holds.
      const project = join(tmp, "project", id);
      for (const f of files.filter(isExported)) {
        mkdirSync(dirname(join(project, f)), { recursive: true });
        writeFileSync(join(project, f), store.read(id, f, version));
      }
      for (const x of await o.extra(project, join(tmp, "extra"))) {
        if (!/^[A-Za-z0-9._-]+$/.test(x.name)) throw new Error(`bad extra file name ${x.name}`);
        const dir = join(tmp, "extra-files", x.name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, x.name), readFileSync(x.path));
        add.push(`--prefix=${id}/`, `--add-file=${join(dir, x.name)}`);
      }
    }
    const keep = files.filter(isExported).map((f) => `:(literal)${f}`);
    if (keep.reduce((n, f) => n + f.length + 1, 0) > 1_500_000) throw new Error(`${id} has too many files to export`);
    const zip = (
      await gitRawAsync(["archive", "--format=zip", ...add, `--prefix=${id}/`, commit, "--", ...keep], { gitDir: store.repoDir(id) })
    ).stdout;
    const vname = version === MAIN ? commit.slice(0, 10) : version;
    return { filename: `${id}-${vname}.zip`, zip, version, commit, recipe: recipe.map((f) => `${id}/recipe/${f.slice(".buildparty/".length)}`) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function section(md: string, heading: RegExp): string | undefined {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => /^##\s/.test(l) && heading.test(l));
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^##?\s/.test(l));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

function readme(store: GameStore, id: string, version: string, commit: string, files: string[], recipe: string[], o: ExportOptions): string {
  const meta = store.meta(id);
  const text = (f: string) => (files.includes(f) ? store.read(id, f, version).toString("utf8") : undefined);
  const date = git(["show", "-s", "--format=%cI", commit], { gitDir: store.repoDir(id) });
  // T-30: a remix's history starts with the original's commits; only work after the remix point is credited here
  // (the original's makers are in the "Remix of" section).
  const since = meta.remixOf?.commit && /^[0-9a-f]{40,64}$/.test(meta.remixOf.commit) ? meta.remixOf.commit : undefined;
  const authors = git(["log", "--format=%aN", since ? `${since}..${commit}` : commit], { gitDir: store.repoDir(id) })
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && s !== "BuildParty");
  const credits = [...new Set([...meta.credits, ...authors])];
  const kitMd = text("KIT.md");
  const attribution = kitMd ? section(kitMd, /attribution/i) : undefined;
  const licenses = files.filter((f) => isExported(f) && /(^|\/)(LICEN[CS]E|COPYING|NOTICE)(\.[a-z]+)?$/i.test(f));
  let assets: AssetLine[] = [];
  const manifest = text(".buildparty/assets.json");
  if (manifest) {
    try {
      assets = ((JSON.parse(manifest) as { assets?: AssetLine[] }).assets ?? []).filter((a) => a && typeof a === "object");
    } catch {
      assets = [];
    }
  }
  const cell = (s: unknown) => String(s ?? "").replace(/[|\n\r]/g, " ").slice(0, 200);
  const out: string[] = [];
  out.push(`# ${id}`, "");
  out.push(`Exported from BuildParty: version \`${version === MAIN ? "latest" : version}\` (commit \`${commit.slice(0, 12)}\`, ${date}).`, "");
  out.push("## Open it", "");
  out.push("1. Install Godot 4.6.3 (standard build, not .NET) from <https://godotengine.org/download/archive/4.6.3-stable/>.");
  out.push("2. In the Project Manager, choose Import and pick `project.godot` in this folder.");
  out.push("3. Press Play (F5). Multiplayer games start offline when no server is given.", "");
  out.push("## Kit", "");
  out.push(meta.kit ? `Started from the \`${meta.kit.name}\` kit.` : "No kit recorded.");
  // A remix's origin is in "Remix of" below, which hides a removed original's name.
  if (meta.fromTag && !meta.remixOf) out.push("", `Made from \`${meta.fromTag.gameId}\` version \`${meta.fromTag.version}\`.`);
  if (attribution) out.push("", attribution);
  if (meta.remixOf) {
    // T-30: the credit chain, frozen when the remix was made (nearest first).
    out.push("", "## Remix of", "");
    for (const [i, l] of [meta.remixOf, ...meta.remixOf.chain].entries()) {
      const by = l.authors.length ? ` by ${l.authors.map(cell).join(", ")}` : "";
      let live = false;
      try {
        live = o.creditLive ? o.creditLive(l) : store.exists(l.gameId);
      } catch {
        live = false;
      }
      const lead = i === 0 ? "- Remix of" : "- which remixed";
      // Decision 0030: a removed original keeps its makers' credit but loses its title, id and version (it may have been taken down).
      out.push(live ? `${lead} "${cell(l.title)}"${by} (\`${cell(l.gameId)}\` version \`${cell(l.version)}\`)` : `${lead} a game that was removed${by} (original removed)`);
    }
  }
  out.push("", "## Credits", "");
  out.push(credits.length ? credits.map((c) => `- ${cell(c)}`).join("\n") : "- The party that made it with BuildParty.");
  // T-52b: library asset credits (CC-BY lines required), plus the ones a remix inherited from its original.
  const assetCredits = creditsMarkdown(creditsFromManifest(manifest, meta.remixOf?.assetCredits ?? []));
  if (assetCredits) out.push("", "## Asset credits", "", assetCredits);
  out.push("", "## Licenses", "");
  out.push(licenses.length ? `License files in this project: ${licenses.map((l) => `\`${l}\``).join(", ")}.` : "No license file in this project.");
  if (assets.length) {
    out.push("", "Generated and placeholder assets (from `recipe/assets.json`):", "", "| File | Provider | Model | License |", "|---|---|---|---|");
    for (const a of assets) out.push(`| ${cell(a.file)} | ${cell(a.provider)} | ${cell(a.model)} | ${cell(a.license)} |`);
  } else {
    out.push("", "No generated assets are listed for this version.");
  }
  out.push("", "## Recipe", "");
  out.push(recipe.length ? "How the game was made, in `recipe/`:" : "No recipe files in this version.");
  for (const f of recipe) out.push(`- \`recipe/${f.slice(".buildparty/".length)}\``);
  out.push("");
  return out.join("\n");
}
