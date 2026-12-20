// Acceptance 4: findings, report sections and findings.json from a fixture transcript.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { finish } from "../src/finish.ts";
import { consolidate, findingsFile, screenOf } from "../src/judge.ts";
import { renderReport } from "../src/report.ts";
import { FindingsFile, Transcript } from "../src/schema.ts";
import { tmp } from "./helpers.ts";

const fixture = () => Transcript.parse(JSON.parse(readFileSync(new URL("./fixtures/transcript.json", import.meta.url), "utf8")));

test("findings: one per problem and screen, by severity, with repro, screen, quote and fix", () => {
  const t = fixture();
  const { findings, delight } = consolidate(t);
  assert.deepEqual(findings.map((f) => [f.id, f.severity, f.kind]), [
    ["F-01", "high", "content_violation"],
    ["F-02", "high", "missing"],
    ["F-03", "high", "slow_wait"],
    ["F-04", "low", "confusion"],
  ]);
  const wait = findings[2];
  assert.equal(wait.screen, "shots/host-004.jpg");
  assert.equal(wait.quote, "Is it doing anything?");
  assert.match(wait.fix, /progress within 2 s/);
  assert.match(wait.repro[0], /party-host on a desktop, open http:\/\/localhost:2567\//);
  assert.deepEqual(wait.repro.slice(1), ['click button "Start a party"', 'type "Priya" into textbox "Your name"', 'click button "Open my lobby"', "wait 30 s"]);
  assert.match(findings[3].title, /^Confusing on \/party\/:id:/);
  assert.equal(delight.length, 1);
  assert.equal(screenOf("http://x/party/AbCdEfGhIjKlMn?token=1"), "/party/:id");
});

test("the report has every section, and findings.json validates", () => {
  const t = fixture();
  const { findings, delight } = consolidate(t);
  const ff = FindingsFile.parse(findingsFile(t, findings, delight, "2026-12-17-fixture-party-dry.md"));
  const md = renderReport(t, ff);
  const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ["Summary", "Scores", "Findings", "High severity", "Low severity", "Delight", "Journey timeline", "Group chat", "Cost", "Tasks for the coordinator"]);
  assert.match(md, /^# Persona playtest: Fixture party/m);
  assert.match(md, /\| host \| party-host \| success \| 4 \/ 5 \| 3 \/ 5 \|/);
  assert.match(md, /\| max \| kid-everyone \| gave up \| not given \| not given \|/);
  assert.match(md, /### F-03 Silent wait on \//);
  assert.match(md, /!\[F-03 screen\]\(2026-12-17-fixture-party-dry\/shots\/host-004\.jpg\)/);
  assert.match(md, /Persona says: "Is it doing anything\?"/);
  assert.match(md, /^1\. As party-host on a desktop/m);
  assert.match(md, /### host \(party-host, desktop\)/);
  assert.match(md, /\$0\.00 \(1000 input, 500 cached, 200 output tokens\)\. Dry runs are not logged\./);
  assert.equal(ff.tasks.length, 3, "high and medium findings become tasks");
  assert.match(ff.tasks[0].acceptance, /Re-run scenario fixture-party: F-01 \("Content level broken/);
  assert.equal(ff.calibration, undefined);
  // make lint (markdownlint): no bare URLs, no trailing punctuation in headings.
  assert.equal(md.match(/(?<![`(<])https?:\/\//g), null, "URLs are in backticks");
  assert.equal(md.match(/^#+ .*[.!?:;,]$/gm), null);
});

test("finish writes the report, findings.json and transcript, and keeps only useful screenshots", async () => {
  const t = fixture();
  const run = tmp();
  mkdirSync(join(run, "shots"));
  for (const s of t.steps) writeFileSync(join(run, s.screenshot), "jpg");
  const out = tmp();
  writeFileSync(join(out, "README.md"), "# UX findings\n\nIntro.\n\n## Reports\n\n- [older](older.md)\n");
  const done = await finish(t, run, out);
  assert.equal(
    readFileSync(join(out, "README.md"), "utf8"),
    "# UX findings\n\nIntro.\n\n## Reports\n\n- [2026-12-17 Fixture party, dry](2026-12-17-fixture-party-dry.md)\n- [older](older.md)\n",
    "the report is listed in the folder index, newest first",
  );
  assert.equal(done.name, "2026-12-17-fixture-party-dry");
  assert.ok(existsSync(join(out, "2026-12-17-fixture-party-dry.md")));
  const ff = FindingsFile.parse(JSON.parse(readFileSync(done.findingsPath, "utf8")));
  assert.equal(ff.findings.length, 4);
  Transcript.parse(JSON.parse(readFileSync(join(out, done.name, "transcript.json"), "utf8")));
  const kept = readdirSync(join(out, done.name, "shots")).sort();
  // Findings' screens, each actor's first and last step, and step 5.
  assert.deepEqual(kept, ["host-001.jpg", "host-004.jpg", "host-005.jpg", "host-006.jpg", "max-001.jpg", "max-002.jpg"]);
  for (const link of done.markdown.matchAll(/\]\((2026-12-17-fixture-party-dry\/[^)]+)\)/g)) {
    assert.ok(existsSync(join(out, link[1])), `report links a missing file: ${link[1]}`);
  }
  // Re-judging a stored run in place works (no browser).
  cpSync(join(out, done.name), join(out, "again"), { recursive: true });
  const again = await finish(Transcript.parse(JSON.parse(readFileSync(join(out, done.name, "transcript.json"), "utf8"))), join(out, done.name), out);
  assert.equal(again.findings.findings.length, 4);
});
