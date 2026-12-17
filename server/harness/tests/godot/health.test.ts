// Real Godot: the health check rejects a change that breaks loading the game.
// Runs when Godot is available (GODOT set) or may be installed (CI=true or
// BP_GODOT_TESTS=1; downloads the pinned Godot from GitHub). Otherwise skips.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GodotChecks } from "../../src/checks.ts";
import { createWorkerCopy } from "../../src/workspace.ts";
import { REPO, scratchGame } from "../helpers.ts";

const canInstall = process.env.CI === "true" || process.env.BP_GODOT_TESTS === "1";
if (!process.env.GODOT && process.env.GODOT_BIN) process.env.GODOT = process.env.GODOT_BIN;
const skip = !process.env.GODOT && !canInstall && "no Godot (set GODOT, or BP_GODOT_TESTS=1 to install it)";
const version = readFileSync(join(REPO, "scripts/ci/godot-version"), "utf8").trim();
const templates = existsSync(join(homedir(), ".local/share/godot/export_templates", `${version}.stable`, "web_nothreads_release.zip"));
const display = !!process.env.DISPLAY || spawnSync("which", ["xvfb-run"]).status === 0;

test("health check rejects a worker copy whose script no longer parses", { skip, timeout: 15 * 60_000 }, async () => {
  const g = scratchGame();
  const checks = new GodotChecks({ timeoutMs: 8 * 60_000, allowUnisolated: true });
  checks.prepare(g.game, { templates: false });
  const copy = createWorkerCopy(g.game, join(g.work, "broken", "smoke"));
  writeFileSync(join(copy, "player.gd"), readFileSync(join(copy, "player.gd"), "utf8") + "\nfunc broken(:\n");
  const r = await checks.run(copy, join(g.out, "broken"));
  console.log(r.steps, r.logTail.slice(-1500));
  assert.equal(r.ok, false);
  const failed = r.steps.filter((s) => !s.ok).map((s) => s.name);
  assert.ok(failed.some((n) => ["import", "genex-check", "test"].includes(n)), `failed steps: ${failed}`);
  assert.equal(r.steps.find((s) => s.name === "genex-check")?.ok, false, "Genex's whole-project load catches the parse error");
  assert.match(readFileSync(r.logPath, "utf8"), /\[sandbox\] run/);
});

test("health check passes an unchanged copy and produces a screenshot", { skip: skip || (!templates && "no web export templates") || (!display && "no display or xvfb-run"), timeout: 15 * 60_000 }, async () => {
  const g = scratchGame();
  const checks = new GodotChecks({ timeoutMs: 8 * 60_000, allowUnisolated: true });
  checks.prepare(g.game);
  const copy = createWorkerCopy(g.game, join(g.work, "ok", "smoke"));
  const r = await checks.run(copy, join(g.out, "ok"));
  assert.equal(r.ok, true, JSON.stringify(r.steps) + r.logTail);
  assert.ok(r.screenshot && existsSync(r.screenshot));
});
