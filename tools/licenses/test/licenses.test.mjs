// T-42: tests for the third-party licence check and the licence page data.
// Run: node --test tools/licenses/test/ (make licenses-test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseVendor,
  collectNpm,
  verdict,
  assetLicences,
  kitAttributions,
  buildReport,
  checkRepo,
  loadPolicy,
  loadTools,
} from "../licenses.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "repo");
const repoRoot = join(here, "..", "..", "..");
const policy = loadPolicy();

test("vendor/LICENSES.md rows are read, the Left out table is not", () => {
  const rows = parseVendor(readFileSync(join(fixture, "vendor/LICENSES.md"), "utf8"));
  assert.deepEqual(
    rows.map((r) => [r.name, r.license, r.source]),
    [
      ["lib-a", "MIT", "https://example.com/a"],
      ["lib-b", "MIT + CC-BY-4.0", "https://example.com/b"],
    ],
  );
  assert.equal(rows[1].commit, "def");
});

test("the real vendor/LICENSES.md has rows and every licence is allowed", () => {
  const rows = parseVendor(readFileSync(join(repoRoot, "vendor/LICENSES.md"), "utf8"));
  assert.ok(rows.length >= 10, `only ${rows.length} vendor rows`);
  for (const r of rows) assert.equal(verdict(r.license, policy, r.name).ok, true, `${r.name}: ${r.license}`);
});

test("production npm packages only: dev deps and tests/ lockfiles are skipped, our own packages too", () => {
  const pkgs = collectNpm(fixture);
  const names = pkgs.map((p) => p.name).sort();
  assert.deepEqual(names, ["alias", "dual", "nested", "ok", "react"]);
  const ok = pkgs.find((p) => p.name === "ok");
  assert.deepEqual(ok.usedBy.sort(), ["app/web", "server/a"]);
});

test("licence expressions: AND needs all, OR needs one, aliases normalise", () => {
  assert.equal(verdict("MIT", policy, "x").ok, true);
  assert.equal(verdict("(MIT OR GPL-3.0)", policy, "x").ok, true);
  assert.equal(verdict("MIT AND GPL-3.0", policy, "x").ok, false);
  assert.equal(verdict("Apache-2", policy, "x").ok, true);
  assert.equal(verdict("Apache-2", policy, "x").license, "Apache-2.0");
  assert.equal(verdict("MIT + CC-BY-4.0", policy, "x").ok, true);
});

test("disallowed and unknown licences fail with a reason", () => {
  for (const bad of ["GPL-3.0", "AGPL-3.0-only", "SSPL-1.0", "CC-BY-NC-4.0", "", undefined, "SEE LICENSE IN LICENSE.md", "WTFPL-ish"]) {
    const v = verdict(bad, policy, "some-pkg");
    assert.equal(v.ok, false, String(bad));
    assert.ok(v.reason.length > 0);
  }
});

test("reviewed exceptions pass only for the package they name", () => {
  assert.equal(verdict("LGPL-3.0-or-later", policy, "@img/sharp-libvips-linux-x64").ok, true);
  assert.equal(verdict("LGPL-3.0-or-later", policy, "some-other-lib").ok, false);
  assert.equal(verdict("SEE LICENSE IN README.md", policy, "@anthropic-ai/claude-agent-sdk").ok, true);
  assert.equal(verdict("SEE LICENSE IN README.md", policy, "anthropic-lookalike").ok, false);
});

test("tool licences (MPL-2.0) are allowed for tools, not for npm packages", () => {
  assert.equal(verdict("MPL-2.0", policy, "rojo", { tool: true }).ok, true);
  assert.equal(verdict("MPL-2.0", policy, "some-npm-lib").ok, false);
});

test("CI fails when a production dependency has a disallowed or unknown licence", () => {
  const dir = mkdtempSync(join(tmpdir(), "lic-"));
  cpSync(fixture, dir, { recursive: true });
  // The fixture passes as is (dev GPL and tests/ GPL are skipped).
  assert.deepEqual(checkRepo(dir).problems, []);
  const lock = JSON.parse(readFileSync(join(dir, "server/a/package-lock.json"), "utf8"));
  lock.packages["node_modules/copyleft"] = { version: "1.0.0", license: "GPL-3.0-only" };
  lock.packages["node_modules/mystery"] = { version: "0.0.1" };
  writeFileSync(join(dir, "server/a/package-lock.json"), JSON.stringify(lock));
  const { problems } = checkRepo(dir);
  assert.equal(problems.length, 2);
  assert.match(problems.join("\n"), /copyleft@1\.0\.0.*GPL-3\.0-only/);
  assert.match(problems.join("\n"), /mystery@0\.0\.1.*no licence/);
});

test("an old v1 lockfile fails loudly instead of checking nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "lic-"));
  cpSync(fixture, dir, { recursive: true });
  writeFileSync(join(dir, "server/a/package-lock.json"), JSON.stringify({ lockfileVersion: 1, dependencies: { x: { version: "1.0.0" } } }));
  assert.throws(() => collectNpm(dir), /lockfile v1/);
});

test("bare BSD is not guessed to be a specific BSD licence", () => {
  assert.equal(verdict("BSD", policy, "x").ok, false);
});

test("asset manifests: licences grouped per game with their files", () => {
  const manifest = JSON.parse(readFileSync(join(fixture, "games/demo/.buildparty/assets.json"), "utf8"));
  const groups = assetLicences(manifest.assets);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].license, "CC0-1.0 (generated placeholder)");
  assert.deepEqual(groups[0].files, ["assets/coin.png", "assets/hero.png"]);
  assert.deepEqual(assetLicences([{ file: "x.png" }])[0].license, "Not recorded");
  assert.deepEqual(assetLicences(undefined), []);
});

test("kit attribution is read from KIT.md", () => {
  const kits = kitAttributions(fixture);
  assert.equal(kits.length, 1);
  assert.equal(kits[0].name, "k");
  assert.match(kits[0].text, /MIT licence/);
  assert.equal(kits[0].url, "https://github.com/SummerEngine/template-t");
});

test("the report has every section and sorts packages", () => {
  const r = buildReport(fixture, loadTools(repoRoot));
  assert.deepEqual(Object.keys(r).sort(), ["games", "kits", "npm", "tools", "vendor"]);
  assert.deepEqual(r.npm.map((p) => p.name), ["alias", "dual", "nested", "ok", "react"]);
  assert.equal(r.games[0].game, "demo");
  assert.ok(r.tools.some((t) => t.name === "Godot Engine"));
  assert.ok(r.tools.some((t) => t.name === "Rojo"));
});

test("a disallowed tool licence fails too", () => {
  const p = loadPolicy();
  assert.equal(verdict("GPL-3.0-only", p, "some-tool", { tool: true }).ok, false);
});

test("the real repo passes: every production licence is allowed", () => {
  const { problems, report } = checkRepo(repoRoot);
  assert.deepEqual(problems, []);
  assert.ok(report.npm.length > 100);
  assert.ok(report.tools.length >= 5);
});
