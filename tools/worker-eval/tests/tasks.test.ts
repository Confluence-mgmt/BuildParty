// The task set itself (dry): shape, coverage, and nothing a worker could read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { acceptanceLines, KINDS, loadBases, loadTasks } from "../src/tasks.ts";

const tasks = loadTasks();
const bases = loadBases();

test("20 to 30 tasks, unique ids, every base and every kind used", () => {
  assert.ok(tasks.length >= 20 && tasks.length <= 30, `${tasks.length} tasks`);
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length);
  for (const b of Object.keys(bases)) assert.ok(tasks.some((t) => t.base === b), `no task on base ${b}`);
  for (const k of KINDS) assert.ok(tasks.filter((t) => t.kind === k).length >= 2, `fewer than 2 ${k} tasks`);
  for (const b of ["platformer", "arena", "open-world", "grid-puzzle", "brario"]) assert.ok(bases[b], `base ${b} missing`);
});

test("the T-08c fixtures are in the set (double jump, coin, critter stomp)", () => {
  const origins = tasks.map((t) => t.origin).join("\n");
  for (const f of ["P-01", "P-02", "P-03"]) assert.match(origins, new RegExp(`T-08c fixture ${f}`));
});

test("every acceptance criterion carries an evidence type (T-47's contract)", () => {
  for (const t of tasks) {
    const lines = acceptanceLines(t);
    assert.ok(lines.length >= 1);
    for (const l of lines) assert.match(l, /^(demo|shot|probe|test|visible): \S/);
  }
});

test("mechanic tasks ask for demo evidence; bug fixes ship their bug as setup.diff", () => {
  for (const t of tasks) {
    if (t.mechanic) assert.ok(t.acceptance.some((a) => a.evidence === "demo"), `${t.id}: mechanic without demo evidence`);
    if (t.kind === "bugfix") assert.ok(t.setup, `${t.id}: no setup.diff`);
  }
});

test("references and setups are git diffs inside the game folder; checks use the API only", () => {
  for (const t of tasks) {
    for (const f of [t.reference, ...(t.setup ? [t.setup] : [])]) {
      const d = readFileSync(f, "utf8");
      assert.match(d, /^diff --git a\//, `${f} is not a git diff`);
      for (const m of d.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)) {
        for (const p of [m[1], m[2]]) assert.ok(!p.startsWith("/") && !p.split("/").includes(".."), `${f}: path ${p} leaves the game`);
      }
    }
    const check = readFileSync(t.check, "utf8");
    assert.match(check, /v\.expect\(/, `${t.id}: the check records nothing`);
    assert.doesNotMatch(check, /OS\.(execute|shell_open|create_process)|HTTPRequest|FileAccess\.open\([^)]*WRITE/, `${t.id}: the check reaches outside the game`);
  }
});

test("the request text never quotes the hidden check", () => {
  for (const t of tasks) {
    const check = readFileSync(t.check, "utf8");
    for (const m of check.matchAll(/v\.expect\("([^"]{20,})"/g)) assert.ok(!t.request.includes(m[1]), `${t.id} leaks: ${m[1]}`);
  }
});
