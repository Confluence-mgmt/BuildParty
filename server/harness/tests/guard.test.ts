import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeWorkerGuard } from "../src/guard.ts";

const root = mkdtempSync(join(tmpdir(), "bp-guard-"));
const copy = join(root, "copy");
const skills = join(root, "skills");
mkdirSync(copy);
mkdirSync(skills);
symlinkSync(root, join(copy, "escape-link"));
const guard = makeWorkerGuard(copy, [skills]);

test("workers may read and write inside their copy", () => {
  assert.deepEqual(guard("Write", { file_path: join(copy, "player.gd") }), { allow: true });
  assert.deepEqual(guard("Edit", { file_path: "player.gd" }), { allow: true });
  assert.deepEqual(guard("Write", { file_path: join(copy, "new/dir/file.gd") }), { allow: true });
  assert.deepEqual(guard("Read", { file_path: join(copy, "main.tscn") }), { allow: true });
  assert.deepEqual(guard("Glob", { pattern: "**/*.gd" }), { allow: true });
  assert.deepEqual(guard("Read", { file_path: join(skills, "godot/SKILL.md") }), { allow: true });
});

test("workers cannot write outside their copy", () => {
  for (const p of [join(root, "outside.txt"), "../outside.txt", "/etc/passwd", join(copy, "../copy2/x"), join(copy, "escape-link/x.txt")]) {
    const d = guard("Write", { file_path: p });
    assert.equal(d.allow, false, `write to ${p} should be denied`);
  }
  assert.equal(guard("Write", { file_path: join(skills, "x") }).allow, false, "skill folders are read-only");
  assert.equal(guard("NotebookEdit", { notebook_path: "/tmp/x.ipynb" }).allow, false);
});

test("workers cannot read outside their copy and skill folders", () => {
  assert.equal(guard("Read", { file_path: "/etc/hostname" }).allow, false);
  assert.equal(guard("Grep", { pattern: "x", path: root }).allow, false);
});

test("shell, web and sub-agent tools are refused", () => {
  for (const t of ["Bash", "WebFetch", "WebSearch", "Task", "Agent", "mcp__x__y"]) {
    assert.equal(guard(t, { command: "echo hi > /tmp/x" }).allow, false, t);
  }
});

test("glob patterns cannot reach outside the copy", () => {
  for (const pattern of ["/home/**/*", "../../**", "src/../../x", "~/.ssh/*"]) {
    assert.equal(guard("Glob", { pattern }).allow, false, pattern);
  }
  assert.equal(guard("Grep", { pattern: "key", glob: "/etc/*" }).allow, false);
  assert.equal(guard("Grep", { pattern: "key", glob: "**/*.gd" }).allow, true);
  assert.equal(guard("Glob", { pattern: "scenes/**/*.tscn" }).allow, true);
});

test("names starting with two dots inside the copy are fine; missing paths at / resolve right", () => {
  assert.equal(guard("Write", { file_path: join(copy, "..hidden.gd") }).allow, true);
  assert.equal(guard("Write", { file_path: "/nonexistent-bp/x" }).allow, false);
});
