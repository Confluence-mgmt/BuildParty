#!/usr/bin/env node
// T-42: third-party licences. One place that knows every licence we depend on:
// - vendor/LICENSES.md (borrowed code and art),
// - production npm packages (every package-lock.json outside tests/ and tools/, dev deps skipped),
// - engines and build tools (tools/licenses/tools.json: Godot, GUT, the Roblox toolchain),
// - kit attribution (games/_kits/*/KIT.md) and game asset manifests (games/*/.buildparty/assets.json).
//
//   node tools/licenses/licenses.mjs check    fails on a disallowed or unknown licence (make licenses-test, in CI)
//   node tools/licenses/licenses.mjs report   prints the report as JSON
//
// The /legal/licenses page gets the same report at build time: app/web's Vite
// plugin (app/web/legal/vite-plugin.ts) calls buildReport(), so the page can
// never go stale and nothing generated is committed.
//
// No dependencies: plain Node 20+.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { assetLicences } from "./assets.mjs";

export { assetLicences };

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = join(here, "..", "..");

export function loadPolicy(dir = here) {
  return JSON.parse(readFileSync(join(dir, "policy.json"), "utf8"));
}

export function loadTools(repo = REPO) {
  const { tools } = JSON.parse(readFileSync(join(repo, "tools/licenses/tools.json"), "utf8"));
  return tools.map((t) => {
    const out = { name: t.name, license: t.license, url: t.url, use: t.use, status: t.status };
    if (t.version) out.version = t.version;
    if (t.versionFile && existsSync(join(repo, t.versionFile))) out.version = readFileSync(join(repo, t.versionFile), "utf8").trim();
    if (t.platform) out.platform = true;
    return out;
  });
}

/** Rows of the first table in vendor/LICENSES.md (the "Left out" table is not a source we use). */
export function parseVendor(md) {
  const rows = [];
  let header;
  for (const line of md.split("\n")) {
    if (line.startsWith("## ") && header) break;
    if (!line.startsWith("|")) continue;
    const cells = line.slice(1, line.endsWith("|") ? -1 : undefined).split("|").map((c) => c.trim());
    if (!header) {
      header = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (cells.every((c) => /^-+$/.test(c))) continue;
    const get = (k) => cells[header.indexOf(k)] ?? "";
    const tick = (s) => (s.match(/`([^`]+)`/) ?? [, s])[1];
    rows.push({
      name: tick(get("name")),
      source: get("source").replace(/^<(.*)>$/, "$1"),
      commit: tick(get("commit")),
      license: get("license"),
      use: get("what we use"),
    });
  }
  return rows;
}

function lockfiles(root, policy) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (policy.skipDirs.includes(e.name)) continue;
        walk(join(dir, e.name));
      } else if (e.name === "package-lock.json") out.push(join(dir, e.name));
    }
  };
  walk(root);
  return out.sort();
}

/** Production packages from every lockfile, one entry per name@version with where it is used. */
export function collectNpm(root, policy = loadPolicy()) {
  const byKey = new Map();
  const skip = new RegExp(policy.skipPackages);
  for (const file of lockfiles(root, policy)) {
    const where = relative(root, dirname(file)).split(sep).join("/") || "root";
    const lock = JSON.parse(readFileSync(file, "utf8"));
    if (!lock.packages || (lock.lockfileVersion ?? 1) < 2)
      throw new Error(`${relative(root, file)}: lockfile v1 has no per-package licences; run npm install with npm 7+ to upgrade it`);
    for (const [path, p] of Object.entries(lock.packages ?? {})) {
      if (!path.includes("node_modules/") || p.dev || p.link) continue;
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      if (skip.test(name)) continue;
      const key = `${name}@${p.version}`;
      const entry = byKey.get(key) ?? { name, version: p.version ?? "", license: p.license ?? "", usedBy: [] };
      if (!entry.usedBy.includes(where)) entry.usedBy.push(where);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/**
 * Is this licence expression fine for `name`? SPDX-style AND / OR (and the
 * vendor table's "A + B"), aliases normalised, per-package exceptions from the
 * policy. Returns { ok, license (as shown), reason }.
 */
export function verdict(raw, policy, name, o = {}) {
  const text = String(raw ?? "").trim();
  for (const ex of policy.exceptions) {
    if (new RegExp(ex.packages).test(name) && ex.licenses.includes(text)) return { ok: true, license: ex.shownAs, reason: ex.why };
  }
  if (!text) return { ok: false, license: "", reason: "no licence in its package.json" };
  if (/^SEE LICEN[CS]E IN /i.test(text)) return { ok: false, license: text, reason: "custom licence file: needs a review and a policy exception" };
  const allowed = new Set([...policy.allowed, ...(o.tool ? policy.toolsOnly : [])]);
  const norm = (id) => policy.aliases[id] ?? id;
  const strip = (s) => s.replace(/^\(+|\)+$/g, "").trim();
  // OR of ANDs; brackets around the whole thing or a term are dropped (good enough for npm's expressions).
  const anyOf = strip(text).split(/\s+OR\s+/i).map((alt) =>
    strip(alt)
      .split(/\s+AND\s+|\s*\+\s*/i)
      .map((id) => norm(strip(id))),
  );
  const okAlt = anyOf.find((ids) => ids.every((id) => allowed.has(id)));
  if (okAlt) return { ok: true, license: anyOf.length > 1 ? text : okAlt.join(" AND "), reason: "" };
  const bad = [...new Set(anyOf.flat().filter((id) => !allowed.has(id)))];
  const known = bad.every((id) => /^(A?GPL|LGPL|SSPL|CC-BY-NC|CC-BY-ND|CC-BY-SA|EUPL|OSL|MPL|CPAL|Commons-Clause|BUSL)/i.test(id));
  return { ok: false, license: text, reason: known ? `not allowed: ${bad.join(", ")}` : `unknown licence: ${bad.join(", ")}` };
}

/** The Attribution paragraph of each kit's KIT.md. */
export function kitAttributions(root) {
  const dir = join(root, "games/_kits");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, "KIT.md");
    if (!existsSync(file)) continue;
    const md = readFileSync(file, "utf8");
    const m = md.match(/## Attribution\s*\n([\s\S]*?)(\n## |$)/);
    if (!m) continue;
    const text = m[1].trim().replace(/\s*\n\s*/g, " ");
    out.push({ name, text, url: (text.match(/<(https?:\/\/[^>]+)>/) ?? [])[1] ?? "" });
  }
  return out;
}

function gameManifests(root) {
  const dir = join(root, "games");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, ".buildparty/assets.json");
    if (!existsSync(file) || !statSync(file).isFile()) continue;
    const m = JSON.parse(readFileSync(file, "utf8"));
    out.push({ game: name, assets: assetLicences(m.assets) });
  }
  return out;
}

export function buildReport(root = REPO, tools = loadTools(root), policy = loadPolicy()) {
  const vendorFile = join(root, "vendor/LICENSES.md");
  return {
    vendor: existsSync(vendorFile) ? parseVendor(readFileSync(vendorFile, "utf8")) : [],
    npm: collectNpm(root, policy).map((p) => {
      const v = verdict(p.license, policy, p.name);
      return { name: p.name, version: p.version, license: v.ok ? v.license : p.license, usedBy: p.usedBy };
    }),
    tools,
    kits: kitAttributions(root),
    games: gameManifests(root),
  };
}

export function render(report) {
  return JSON.stringify(report, null, 1) + "\n";
}

/** Problems that fail CI: a production package, vendored source or tool whose licence is not allowed or unknown. */
export function checkRepo(root = REPO) {
  const policy = loadPolicy();
  const problems = [];
  for (const p of collectNpm(root, policy)) {
    const v = verdict(p.license, policy, p.name);
    if (!v.ok) problems.push(`${p.name}@${p.version} (${p.usedBy.join(", ")}): ${v.reason}${p.license ? ` [${p.license}]` : ""}`);
  }
  const vendorFile = join(root, "vendor/LICENSES.md");
  if (existsSync(vendorFile))
    for (const r of parseVendor(readFileSync(vendorFile, "utf8"))) {
      const v = verdict(r.license, policy, r.name);
      if (!v.ok) problems.push(`vendor ${r.name}: ${v.reason}`);
    }
  const tools = existsSync(join(root, "tools/licenses/tools.json")) ? loadTools(root) : loadTools(REPO);
  for (const t of tools) {
    if (t.platform) continue;
    const v = verdict(t.license, policy, t.name, { tool: true });
    if (!v.ok) problems.push(`tool ${t.name}: ${v.reason}`);
  }
  return { problems, report: buildReport(root, tools, policy) };
}

function main(cmd) {
  if (cmd === "report") {
    process.stdout.write(render(buildReport()));
    return 0;
  }
  if (cmd === "check") {
    const { problems, report } = checkRepo();
    if (problems.length) {
      console.error(`Licence check failed (${problems.length}):`);
      for (const p of problems) console.error(`  - ${p}`);
      console.error("Allowed licences and reviewed exceptions: tools/licenses/policy.json");
      return 1;
    }
    console.log(`Licence check passed: ${report.npm.length} production npm packages, ${report.vendor.length} vendored sources, ${report.tools.length} tools.`);
    return 0;
  }
  console.error("usage: licenses.mjs check|report");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv[2]));
