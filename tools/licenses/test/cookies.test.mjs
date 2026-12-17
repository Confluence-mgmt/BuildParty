// T-42: the cookie page must name every cookie the server sets, so the lawyer's
// list never drifts (the first review found one missing).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "tests" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p);
  }
  return out;
}

test("every bp_* cookie the server sets is listed in docs/legal/cookies.md", () => {
  const names = new Set();
  for (const file of sources(join(repo, "server"))) {
    const src = readFileSync(file, "utf8");
    if (!/set-cookie/i.test(src)) continue;
    for (const m of src.matchAll(/["'`](bp_[a-z_]+)["'`=]/g)) names.add(m[1]);
    for (const m of src.matchAll(/`(bp_[a-z_]+)=/g)) names.add(m[1]);
  }
  assert.ok(names.has("bp_session"), "scanner found no cookies");
  const page = readFileSync(join(repo, "docs/legal/cookies.md"), "utf8");
  const missing = [...names].filter((n) => !page.includes(`\`${n}\``));
  assert.deepEqual(missing, [], `add these to docs/legal/cookies.md (and QUESTIONS.md Q21): ${missing.join(", ")}`);
});
