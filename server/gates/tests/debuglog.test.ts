// docs/debug-log.md: parse, match by gate and signature, append, bump.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendEntry, formatEntries, matchEntries, parseDebugLog, readEntries, signatureOf } from "../src/debuglog.ts";
import { REPO } from "./fixtures.ts";

function tempLog(): string {
  const f = join(mkdtempSync(join(tmpdir(), "bp-debuglog-")), "debug-log.md");
  copyFileSync(join(REPO, "docs/debug-log.md"), f);
  return f;
}

const base = {
  kind: "reactive",
  stage: "build",
  cause: "A script no longer parses.",
  fix: "Fix the syntax at the line in the error.",
  verifiedBy: "test",
  projects: ["smoke"],
};

test("the repo's debug log parses, and every seeded entry's signature is a valid regex", () => {
  const entries = readEntries(join(REPO, "docs/debug-log.md"));
  for (const e of entries) {
    assert.doesNotThrow(() => new RegExp(e.signature), e.id);
    assert.ok(["build", "playtest", "reviewer", "import", "check", "run", "export"].includes(e.stage), `${e.id} stage ${e.stage}`);
  }
});

test("append a new entry, then the same signature bumps count and adds the project", () => {
  const f = tempLog();
  const before = readEntries(f).length;
  const sig = signatureOf("SCRIPT ERROR: Parse Error: Expected parameter name. (at res://player.gd:19)");
  const a = appendEntry({ ...base, signature: sig }, f);
  assert.match(a.id, /^D-\d{3}$/);
  assert.equal(readEntries(f).length, before + 1);
  const b = appendEntry({ ...base, signature: sig, projects: ["other"] }, f);
  assert.equal(b.id, a.id);
  assert.equal(b.count, 2);
  assert.deepEqual(b.projects, ["smoke", "other"]);
  assert.equal(readEntries(f).length, before + 1, "no second row");
  // The Rules section is untouched.
  assert.match(readFileSync(f, "utf8"), /## Rules\n/);
});

test("signatures generalise paths, numbers and quoted text, and match the same error elsewhere", () => {
  const sig = signatureOf('SCRIPT ERROR: Invalid access to property or key "position" on a base object of type "Nil". (at res://player.gd:22)');
  const other = 'SCRIPT ERROR: Invalid access to property or key "rotation" on a base object of type "Nil". (at res://enemy.gd:7)';
  const [e] = parseDebugLog(`## Entries\n\n| Id | Kind | Stage | Signature | Cause | Fix | Verified by | Count | Projects |\n|---|---|---|---|---|---|---|---|---|\n| D-001 | reactive | playtest | \`${sig}\` | c | f | t | 1 | smoke |\n`);
  assert.equal(matchEntries([e], "playtest", other).length, 1);
  assert.equal(matchEntries([e], "build", other).length, 0, "only entries for the failing gate");
});

test("pipes inside a signature survive a round trip", () => {
  const f = tempLog();
  appendEntry({ ...base, signature: "(crashed|stopped responding)" }, f);
  const e = readEntries(f).find((x) => x.signature === "(crashed|stopped responding)");
  assert.ok(e);
  assert.equal(matchEntries([e!], "build", "The game crashed after 5 s").length, 1);
  assert.match(formatEntries([e!]), /Known fixes/);
});
