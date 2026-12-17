// T-54c: stored bundles with known labels give the expected verdicts (mocked
// reviewer: each bundle's recorded judge.json), and code-decided ones never
// reach the reviewer.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { findBundles, loadBundle, RecordedJudge, recordedJudgeFor, rejudge } from "../src/rejudge.ts";

const ROOT = resolve(fileURLToPath(new URL("./fixtures/bundles", import.meta.url)));

const EXPECT: Record<string, { pass: boolean; by: "code" | "reviewer"; note?: RegExp }> = {
  "b6-art-pass-on-palette": { pass: true, by: "reviewer" },
  "b6-kit-shades": { pass: true, by: "reviewer" },
  "b6-pixel-font-class": { pass: true, by: "reviewer", note: /font/i },
  "b6-demo-off-by-a-cell": { pass: false, by: "code" },
  "neon-pink": { pass: false, by: "code" },
  "mutant-demo-passes-on-base": { pass: false, by: "code" },
  "unsupported-claim": { pass: false, by: "reviewer" },
  "should-miss": { pass: true, by: "reviewer", note: /dust/i },
  "must-miss": { pass: false, by: "reviewer" },
  "blank-frames": { pass: false, by: "code" },
  "error-spam": { pass: false, by: "code" },
  "palette-drift-good-play": { pass: true, by: "reviewer", note: /palette/i },
};

test("the fixture bundles give the expected verdicts, and precision and recall are 1", async () => {
  const dirs = findBundles(ROOT);
  assert.equal(dirs.length, Object.keys(EXPECT).length);
  const judges = new Map<string, RecordedJudge>();
  const report = await rejudge(dirs, (b) => {
    const j = recordedJudgeFor(b);
    judges.set(b.bundle.id, j);
    return j;
  });
  for (const r of report.rows) {
    const want = EXPECT[r.id];
    assert.ok(want, r.id);
    assert.equal(r.pass, want.pass, `${r.id}: ${r.reasons.join(" ")}`);
    assert.equal(r.decidedBy, want.by, r.id);
    assert.equal(r.pass, r.verifier, `${r.id}: gate and hidden verifier agree`);
    if (want.by === "code") assert.equal(judges.get(r.id)!.calls.length, 0, `${r.id}: no reviewer call`);
    if (want.note) assert.ok(r.notes.some((n) => want.note!.test(n)), `${r.id}: ${r.notes.join(" | ")}`);
  }
  assert.equal(report.precision, 1);
  assert.equal(report.recall, 1);
  assert.equal(report.judged, dirs.length - Object.values(EXPECT).filter((e) => e.by === "code").length);
});

test("a bundle cannot point at files outside itself", () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-bundle-"));
  cpSync(join(ROOT, "must-miss"), dir, { recursive: true });
  const b = JSON.parse(JSON.stringify(loadBundle(dir).bundle));
  b.frames[0].file = "../../etc/passwd";
  writeFileSync(join(dir, "bundle.json"), JSON.stringify(b));
  assert.throws(() => loadBundle(dir), /outside the bundle/);
});

test("a symlinked frame pointing outside the bundle is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "bp-bundle-"));
  cpSync(join(ROOT, "must-miss"), dir, { recursive: true });
  rmSync(join(dir, "frames/1.png"));
  symlinkSync("/etc/hostname", join(dir, "frames/1.png"));
  assert.throws(() => loadBundle(dir), /outside the bundle/);
});
