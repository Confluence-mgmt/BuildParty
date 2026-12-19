// T-92: the stored right and wrong attempts (dry, no Godot): every task has a
// correct reference and 1 or 2 wrong changes, every file is well formed, and
// the loader refuses malformed attempts.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { attemptSetProblems, diffFiles, FLAWS, HELD_OUT, loadAttempts } from "../src/attempts.ts";
import { pickAttempts } from "../src/wrongset.ts";
import { DemoSchema } from "../src/engine.ts";
import { loadTasks } from "../src/tasks.ts";

const tasks = loadTasks();
const sets = tasks.map((t) => ({ t, a: loadAttempts(t) }));

test("every task has a correct reference attempt and 1 or 2 wrong ones; mechanic tasks carry demos", () => {
  for (const { t, a } of sets) assert.deepEqual(attemptSetProblems(t, a), [], t.id);
});

test("the set is big enough to measure precision: at least 30 wrong attempts, every flaw kind at least twice", () => {
  const wrong = sets.flatMap((s) => s.a.filter((x) => x.expect === "wrong"));
  assert.ok(wrong.length >= 30, `${wrong.length} wrong attempts`);
  for (const f of FLAWS) assert.ok(wrong.filter((w) => w.flaw === f).length >= 2, `flaw ${f} used fewer than 2 times`);
});

test("attempt diffs stay inside the game; demos are valid and name their task", () => {
  for (const { t, a } of sets) {
    for (const x of a) {
      if (x.diff) {
        const d = readFileSync(x.diff, "utf8");
        assert.match(d, /^diff --git a\//, `${t.id}/${x.slug}: not a git diff`);
        for (const f of diffFiles(d)) assert.ok(!f.startsWith("/") && !f.split("/").includes(".."), `${t.id}/${x.slug}: ${f} leaves the game`);
        assert.ok(!diffFiles(d).some((f) => f.startsWith(".buildparty/")), `${t.id}/${x.slug}: demos go in demo.json, not the diff`);
      }
      if (x.demo) {
        const demo = JSON.parse(readFileSync(x.demo, "utf8"));
        const r = DemoSchema.safeParse(demo);
        assert.ok(r.success, `${t.id}/${x.slug}: ${r.success ? "" : r.error.message}`);
        assert.equal(demo.task, t.id, `${t.id}/${x.slug}: demo names task ${demo.task}`);
      }
    }
  }
});

test("wrong attempts never quote the hidden check's labels in their demos (they are worker-written)", () => {
  for (const { t, a } of sets) {
    const check = readFileSync(t.check, "utf8");
    const labels = [...check.matchAll(/v\.expect\("([^"]{20,})"/g)].map((m) => m[1]);
    for (const x of a.filter((y) => y.demo)) {
      const demo = readFileSync(x.demo!, "utf8");
      for (const l of labels) assert.ok(!demo.includes(l), `${t.id}/${x.slug} demo quotes the verifier: ${l}`);
    }
  }
});

function fakeTask(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "bp-attempts-"));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return { id: "fake-task", dir, mechanic: true };
}

test("the loader refuses malformed attempts", () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ "attempts/wx/attempt.json": JSON.stringify({ expect: "wrong", note: "a wrong change with no flaw named" }) }, /names its flaw/],
    [{ "attempts/wx/attempt.json": JSON.stringify({ expect: "correct", flaw: "partial", reference: true, note: "correct but with a flaw" }) }, /no flaw/],
    [{ "attempts/wx/attempt.json": JSON.stringify({ expect: "wrong", flaw: "partial", note: "changes nothing at all here" }) }, /changes nothing/],
    [{ "attempts/wx/attempt.json": JSON.stringify({ expect: "wrong", flaw: "partial", reference: true, demo_from: "reference", note: "borrows a demo nobody wrote" }) }, /has no demo.json/],
    [{ "attempts/wx/attempt.json": JSON.stringify({ expect: "wrong", flaw: "oops", reference: true, note: "an unknown flaw kind here" }) }, /flaw/],
    [{ "attempts/Bad_Slug/attempt.json": "{}" }, /not a slug/],
    [{ "attempts/wx/changes.diff": "diff --git a/x b/x\n" }, /missing attempt.json/],
  ];
  for (const [files, want] of cases) assert.throws(() => loadAttempts(fakeTask(files)), want);
});

test("set rules: a reference may add only project.godot input actions; a mechanic task's attempts need demos", () => {
  const t = fakeTask({
    "attempts/reference/attempt.json": JSON.stringify({ expect: "correct", reference: true, note: "the reference with an extra edit" }),
    "attempts/reference/changes.diff": "diff --git a/kit/player.gd b/kit/player.gd\n",
    "attempts/wx/attempt.json": JSON.stringify({ expect: "wrong", flaw: "partial", reference: true, note: "a wrong change without a demo" }),
  });
  const p = attemptSetProblems(t, loadAttempts(t)).join("\n");
  assert.match(p, /only project.godot input actions/);
  assert.match(p, /reference: a mechanic task's attempt carries an input demo/);
  assert.match(p, /wx: a mechanic task's attempt carries an input demo/);
  assert.deepEqual(attemptSetProblems({ id: "x", mechanic: false }, []).sort(), ["has 0 wrong attempts (want 1 or 2)", "no attempts/reference"]);
});

test("T-95 held-out set: 2 wrong attempts per task, every flaw kind used, and --attempts picks them with the references", () => {
  for (const { t, a } of sets) {
    const held = a.filter((x) => x.slug.startsWith(HELD_OUT));
    assert.equal(held.length, 2, t.id);
    for (const h of held) assert.ok(h.expect === "wrong" && h.flaw && h.diff, `${t.id}/${h.slug}`);
    const picked = pickAttempts(a, ["reference", HELD_OUT]).map((x) => x.slug);
    assert.deepEqual(picked, ["reference", ...held.map((h) => h.slug)].sort((x, y) => (x === "reference" ? -1 : y === "reference" ? 1 : x.localeCompare(y))), t.id);
  }
  const held = sets.flatMap((s) => s.a.filter((x) => x.slug.startsWith(HELD_OUT)));
  for (const f of FLAWS) assert.ok(held.some((w) => w.flaw === f), `held-out flaw ${f} unused`);
  for (const { a } of sets)
    assert.deepEqual(pickAttempts(a, undefined), a.filter((x) => !x.slug.startsWith(HELD_OUT)), "no prefixes: every attempt but the held-out ones (they stay blind)");
});
