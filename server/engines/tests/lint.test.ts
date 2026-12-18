// T-34 lint: the harness, gates, live reload, studio and party server reach
// Godot only through the engine adapter, and the adapter never starts a
// process itself (Godot runs only through the launchers it hands off to,
// which T-26c puts behind server/sandbox runGodot).
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { REPO_ROOT } from "../../harness/src/checks.ts";

const SERVER = join(REPO_ROOT, "server");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "tests" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

/** Godot's implementation entry points, and the only files allowed to use them besides server/engines/godot/. */
const ENTRY = /\bnew GodotChecks\s*\(|\bnew GodotPlaytester\s*\(|\b(exportWeb|exportDesktop|buildPack|importGame|checkChangedScripts)\s*\(/;
/** Importing an entry point (an alias or subclass would get past ENTRY). */
const IMPORTS = /\bimport\b[^;]*\b(GodotChecks|GodotPlaytester|exportWeb|exportDesktop|buildPack|importGame|checkChangedScripts)\b[^;]*\bfrom\b/s;
const DEFINED_IN = new Set(["harness/src/checks.ts", "gates/src/playtest.ts", "livereload/src/pack.ts"]);
/** Only the launchers may start processes: the two T-34 moved here verbatim (T-26c makes them call runGodot), the desktop export's (T-45) and Roblox's (T-35, sandboxed check.sh). */
const LAUNCHERS = new Set(["engines/godot/webexport.ts", "engines/godot/filecheck.ts", "engines/godot/export-desktop/run.ts", "engines/roblox/run.ts"]);

describe("engine adapter lint", () => {
  it("no caller outside server/engines/godot/ builds Godot checks, playtests, exports or patches directly", () => {
    const bad: string[] = [];
    for (const f of sources(SERVER)) {
      const rel = relative(SERVER, f);
      if (rel.startsWith("engines/godot/") || DEFINED_IN.has(rel)) continue;
      const text = readFileSync(f, "utf8");
      // webbuild.ts re-exports exportWeb for its old importers (export ... from, not an import).
      for (const m of text.matchAll(/^import\b[^;]*?;/gms)) if (IMPORTS.test(m[0])) bad.push(`${rel}: ${m[0].replace(/\s+/g, " ")}`);
      text
        .split("\n")
        .forEach((line, i) => {
          // A method of the same name on another class (LiveWorlds' private exportWeb) is not Godot's entry point.
          if (ENTRY.test(line) && !/\bthis\.exportWeb\s*\(|private async exportWeb\s*\(/.test(line)) bad.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    assert.deepEqual(bad, [], "use the engine adapter (server/engines) instead");
  });

  it("the engine adapter code starts no process of its own", () => {
    const bad = sources(join(SERVER, "engines"))
      .map((f) => relative(SERVER, f))
      .filter((rel) => !LAUNCHERS.has(rel) && /["'](node:)?child_process["']|(?<![.\w])(spawn|spawnSync|execFile|execFileSync|exec|execSync|fork)\s*\(/.test(readFileSync(join(SERVER, rel), "utf8")));
    assert.deepEqual(bad, []);
  });
});
