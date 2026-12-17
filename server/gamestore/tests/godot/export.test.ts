// T-28 acceptance: an exported zip opens in stock Godot 4.6.3. Each export is
// unzipped into an empty folder and imported headless (`godot --headless
// --import`); the import must exit 0 with no ERROR lines, the same rule as
// scripts/ci/import.sh. GODOT = the pinned binary (scripts/ci/install-godot.sh).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exportGame } from "../../src/export.ts";
import { newStore, REPO, tmp, unzipTo, write } from "../helpers.ts";

const GODOT = process.env.GODOT;
/** Godot's exit leak report is not an import error (scripts/ci/lib.sh BP_EXIT_LEAK). */
const LEAK = /ERROR: [0-9]+ resources still in use at exit( \(run with --verbose for details\)\.)?$/;
const ERR = /(^|\s)(ERROR|SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|Parse Error):/;

function importErrors(dir: string): { code: number | null; errors: string[]; log: string } {
  const home = tmp("bp-godot-home-");
  const r = spawnSync(GODOT!, ["--headless", "--path", dir, "--import"], {
    encoding: "utf8",
    timeout: 300_000,
    env: { ...process.env, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache") },
  });
  const log = `${r.stdout}\n${r.stderr}`;
  return { code: r.status, errors: log.split("\n").filter((l) => ERR.test(l) && !LEAK.test(l)), log };
}

for (const [name, kit] of [
  ["smoke", "games/smoke"],
  ["mp-platformer", "games/_kits/platformer"],
] as const) {
  test(`export of a ${name} game imports headless in Godot 4.6.3 with 0 errors`, { skip: !GODOT && "GODOT not set" }, async () => {
    const { store } = newStore();
    const id = `${name}-export`;
    store.create(id, { fromKit: join(REPO, kit), kitName: name }, { credits: ["Ana"] });
    const ws = store.workspace(id);
    write(ws, ".buildparty/GameSoul.md", `# ${name}\n`);
    write(ws, ".buildparty/tokens.json", '{"secret":"x"}');
    store.commit(id, "recipe");
    store.tag(id, "v1");
    const r = await exportGame(store, id, "v1");
    const out = join(tmp("bp-export-godot-"), "unzipped");
    unzipTo(r.zip, out);
    const project = join(out, id);
    assert.ok(existsSync(join(project, "project.godot")));
    assert.ok(!existsSync(join(project, ".godot")), "a clean project: no import cache in the zip");
    assert.ok(existsSync(join(project, "recipe", "GameSoul.md")));
    assert.ok(!existsSync(join(project, ".buildparty")));
    const imp = importErrors(project);
    assert.equal(imp.code, 0, imp.log.slice(-3000));
    assert.deepEqual(imp.errors, [], imp.log.slice(-3000));
    assert.ok(existsSync(join(project, ".godot")), "Godot imported it");
    const ours = existsSync(join(project, "BUILDPARTY.md")) ? "BUILDPARTY.md" : "README.md";
    assert.match(readFileSync(join(project, ours), "utf8"), /Godot 4\.6\.3/);
  });
}
