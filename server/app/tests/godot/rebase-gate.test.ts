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
test("the parse gate accepts a valid edit of a script that uses a class_name (with and without the live build's cache)", { skip: !GODOT && "needs GODOT" }, async () => {
  const kit = join(import.meta.dirname, "../../../../games/_kits/platformer");
  const liveDir = join(root, "gate", "live");
  const built = join(root, "gate", "build");
  cpSync(kit, liveDir, { recursive: true, filter: (p) => !p.includes("/.godot") });
  cpSync(liveDir, built, { recursive: true });
  execFileSync(GODOT!, ["--headless", "--path", built, "--import"], { stdio: "ignore", timeout: 180_000 });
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
  execFileSync(GODOT!, ["--headless", "--path", built, "--import"], { stdio: "ignore", timeout: 180_000 });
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
