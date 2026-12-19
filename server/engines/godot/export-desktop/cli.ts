/**
 * T-45: export a game for desktop from the command line, through the same
 * GodotAdapter path the party server uses (scripts/ci/export-desktop.sh).
 *
 *   node --import tsx godot/export-desktop/cli.ts <gameDir> <outDir> [--platforms windows,linux,macos] [--slug id] [--version v] [--title name]
 *
 * Needs GODOT (or BP_GODOT) and the desktop templates
 * (scripts/ci/install-godot.sh --desktop-templates). Prints desktop.json.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { godotEngine } from "../adapter.ts";
import { DESKTOP_PLATFORMS, isDesktopPlatform, type DesktopPlatform } from "./presets.ts";

function main(argv: string[]): number {
  const pos: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) flags[a.slice(2)] = argv[++i] ?? "";
    else pos.push(a);
  }
  if (pos.length !== 2) {
    console.error("usage: cli.ts <gameDir> <outDir> [--platforms windows,linux,macos] [--slug id] [--version v] [--title name]");
    return 2;
  }
  const platforms = (flags.platforms ?? DESKTOP_PLATFORMS.join(",")).split(",").map((s) => s.trim());
  const bad = platforms.find((p) => !isDesktopPlatform(p));
  if (bad) {
    console.error(`unknown platform ${bad} (${DESKTOP_PLATFORMS.join(", ")})`);
    return 2;
  }
  const [game, out] = [resolve(pos[0]!), resolve(pos[1]!)];
  const t0 = Date.now();
  void godotEngine().desktop(game, out, { platforms: platforms as DesktopPlatform[], slug: flags.slug, version: flags.version, title: flags.title, log: (l) => console.error(l) }).then(
    (r) => {
      if (!r.ok) {
        console.error(`FAIL: desktop export: ${r.detail}`);
        try {
          console.error(readFileSync(`${out}.export.log`, "utf8").slice(-20_000));
        } catch {
          /* no log */
        }
        process.exitCode = 1;
        return;
      }
      console.log(readFileSync(join(out, "desktop.json"), "utf8"));
      console.error(`PASS: desktop export in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${out}`);
    },
    (e) => {
      console.error(`FAIL: ${(e as Error).message}`);
      process.exitCode = 1;
    },
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
