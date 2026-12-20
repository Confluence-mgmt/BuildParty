// T-26 review round 1: the merge queue's parse gate (src/queue.ts rebaseGate)
// on real Godot. `--check-only` needs Godot's global class cache, which a
// fresh worker copy lacks, so valid edits of scripts that use a class_name
// were rejected.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { rebaseGate } from "../../src/queue.ts";

const root = mkdtempSync(join(tmpdir(), "bp-rebase-gate-"));
after(() => rmSync(root, { recursive: true, force: true }));
const GODOT = process.env.GODOT ?? process.env.BP_GODOT;

/** T-97: Godot once segfaulted here on CI (SIGSEGV, output thrown away); a failure now shows Godot's own last lines and backtrace. */
function importBuild(dir: string): void {
  try {
    execFileSync(GODOT!, ["--headless", "--path", dir, "--import"], { stdio: ["ignore", "pipe", "pipe"], timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    const x = e as { message: string; signal?: string; status?: number; stdout?: Buffer; stderr?: Buffer };
    const tail = (b?: Buffer) => (b ? b.toString("utf8").split("\n").slice(-40).join("\n") : "");
    throw new Error(`Godot --import failed (status ${x.status}, signal ${x.signal}):\n--- stdout\n${tail(x.stdout)}\n--- stderr\n${tail(x.stderr)}`);
  }
}
test("the parse gate accepts a valid edit of a script that uses a class_name (with and without the live build's cache)", { skip: !GODOT && "needs GODOT" }, async () => {
  const kit = join(import.meta.dirname, "../../../../games/_kits/platformer");
  const liveDir = join(root, "gate", "live");
  const built = join(root, "gate", "build");
  cpSync(kit, liveDir, { recursive: true, filter: (p) => !p.includes("/.godot") });
  cpSync(liveDir, built, { recursive: true });
  importBuild(built);
  const cache = join(built, ".godot", "global_script_class_cache.cfg");
  assert.ok(existsSync(cache), "the imported build has a class cache");
  for (const [name, classCache] of [["imports the copy", undefined], ["uses the live build's cache", () => cache]] as const) {
    const copyDir = join(root, "gate", `copy-${name.replace(/\W+/g, "-")}`);
    cpSync(liveDir, copyDir, { recursive: true });
    writeFileSync(join(copyDir, "scripts/block.gd"), `${readFileSync(join(copyDir, "scripts/block.gd"), "utf8")}\n# a lane's comment\n`);
    const r = await rebaseGate(GODOT, liveDir, classCache).run({ copyDir, outDir: join(copyDir, "..", `out-${name.replace(/\W+/g, "-")}`) } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
    assert.equal(r.accepted, true, `${name}: ${"reason" in r ? r.reason : ""}`);
  }
  const broken = join(root, "gate", "copy-broken");
  cpSync(liveDir, broken, { recursive: true });
  writeFileSync(join(broken, "scripts/block.gd"), `${readFileSync(join(broken, "scripts/block.gd"), "utf8")}\nfunc oops(:\n`);
  const bad = await rebaseGate(GODOT, liveDir, () => cache).run({ copyDir: broken, outDir: join(root, "gate", "out-broken") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(bad.accepted, false, "a real parse error is still caught");
});

test("T-94: an arena edit of a script that preloads textured resources passes with the live build's cache", { skip: !GODOT && "needs GODOT" }, async () => {
  // Live party run (Dec 19): every arena change was rejected at merge, because kit/world.gd
  // preloads weapons whose .tres use textures, and a copy with only the class cache has none imported.
  const kit = join(import.meta.dirname, "../../../../games/_kits/arena");
  const liveDir = join(root, "arena", "live");
  const built = join(root, "arena", "build");
  cpSync(kit, liveDir, { recursive: true, filter: (p) => !p.includes("/.godot") && !/\/(tests|addons\/gut)(\/|$)/.test(p) });
  cpSync(liveDir, built, { recursive: true });
  importBuild(built);
  const cache = join(built, ".godot", "global_script_class_cache.cfg");
  const copyDir = join(root, "arena", "copy");
  cpSync(liveDir, copyDir, { recursive: true });
  writeFileSync(join(copyDir, "kit/world.gd"), `${readFileSync(join(copyDir, "kit/world.gd"), "utf8")}\n# a lane's comment\n`);
  const r = await rebaseGate(GODOT, liveDir, () => cache).run({ copyDir, outDir: join(root, "arena", "out") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(r.accepted, true, "reason" in r ? r.reason : "");
  const broken = join(root, "arena", "broken");
  cpSync(liveDir, broken, { recursive: true });
  writeFileSync(join(broken, "kit/world.gd"), `${readFileSync(join(broken, "kit/world.gd"), "utf8")}\nfunc oops(:\n`);
  const bad = await rebaseGate(GODOT, liveDir, () => cache).run({ copyDir: broken, outDir: join(root, "arena", "out-broken") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(bad.accepted, false, "a real parse error is still caught");
});

test("T-94: an edit of a kit's GUT test passes in a game without addons/gut; a broken game script still fails", { skip: !GODOT && "needs GODOT" }, async () => {
  // Live party runs 1 and 4 (Dec 19): a first-version task updated tests/test_platformer_kit.gd and passed
  // its gates, then the merge queue refused it: "Could not find base class GutTest" (the party game has no GUT).
  const kit = join(import.meta.dirname, "../../../../games/_kits/platformer");
  const liveDir = join(root, "gut", "live");
  const built = join(root, "gut", "build");
  cpSync(kit, liveDir, { recursive: true, filter: (p) => !p.includes("/.godot") && !/\/addons\/gut(\/|$)/.test(p) });
  cpSync(liveDir, built, { recursive: true });
  importBuild(built);
  const cache = join(built, ".godot", "global_script_class_cache.cfg");
  const copyDir = join(root, "gut", "copy");
  cpSync(liveDir, copyDir, { recursive: true });
  writeFileSync(join(copyDir, "tests/test_platformer_kit.gd"), `${readFileSync(join(copyDir, "tests/test_platformer_kit.gd"), "utf8")}\n# a lane's new check\n`);
  const r = await rebaseGate(GODOT, liveDir, () => cache).run({ copyDir, outDir: join(root, "gut", "out") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(r.accepted, true, "reason" in r ? r.reason : "");
  const broken = join(root, "gut", "broken");
  cpSync(copyDir, broken, { recursive: true });
  writeFileSync(join(broken, "scripts/block.gd"), `${readFileSync(join(broken, "scripts/block.gd"), "utf8")}\nfunc oops(:\n`);
  const bad = await rebaseGate(GODOT, liveDir, () => cache).run({ copyDir: broken, outDir: join(root, "gut", "out-broken") } as Parameters<ReturnType<typeof rebaseGate>["run"]>[0]);
  assert.equal(bad.accepted, false, "a real parse error is still caught");
});
