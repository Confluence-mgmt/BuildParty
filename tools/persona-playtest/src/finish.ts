// After a run: findings (code rules, then the optional model judge), the
// report, findings.json and the transcript, and only the screenshots worth
// keeping in the repo (each finding's screen, every 5th step, each actor's
// first and last step), so a report stays a few MB at most.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ClaudeJudge } from "./claude.ts";
import { consolidate, findingsFile } from "./judge.ts";
import { renderReport, reportName } from "./report.ts";
import type { FindingsFile, Transcript } from "./schema.ts";

export interface Finished {
  name: string;
  reportPath: string;
  findingsPath: string;
  findings: FindingsFile;
  markdown: string;
}

export function keptShots(t: Transcript, ff: FindingsFile): Set<string> {
  const keep = new Set(ff.findings.map((f) => f.screen).filter(Boolean));
  for (const a of t.actors) {
    const own = t.steps.filter((s) => s.actor === a.as && s.screenshot);
    own.forEach((s, i) => {
      if (i === 0 || i === own.length - 1 || s.n % 5 === 0) keep.add(s.screenshot);
    });
  }
  return keep;
}

/**
 * Lists a report in `<outRoot>/README.md` (the docs index check wants every
 * page linked), newest first under "## Reports". No README, no change.
 */
export function indexReport(outRoot: string, file: string, title: string): void {
  const readme = join(outRoot, "README.md");
  if (!existsSync(readme)) return;
  const text = readFileSync(readme, "utf8");
  if (text.includes(`](${file})`)) return;
  const line = `- [${title}](${file})`;
  const at = text.indexOf("## Reports\n");
  const next = at < 0 ? `${text.trimEnd()}\n\n## Reports\n\n${line}\n` : `${text.slice(0, at)}## Reports\n\n${line}\n${text.slice(at + "## Reports\n".length).replace(/^\n/, "")}`;
  writeFileSync(readme, next);
}

/**
 * `runDir` holds the run's shots/ while it runs. The report goes to
 * `<outRoot>/<name>.md`, everything else to `<outRoot>/<name>/`.
 */
export async function finish(t: Transcript, runDir: string, outRoot: string, judge?: ClaudeJudge): Promise<Finished> {
  mkdirSync(outRoot, { recursive: true });
  // Re-judging a stored run works in place; a new run never overwrites an
  // older one with the same name (it gets its time, then a counter).
  const inPlace = resolve(join(runDir, "..")) === resolve(outRoot) && existsSync(join(runDir, "transcript.json"));
  let name = inPlace ? basename(resolve(runDir)) : reportName(t);
  if (!inPlace) {
    const base = name;
    for (let i = 1; existsSync(join(outRoot, name)) || existsSync(join(outRoot, `${name}.md`)); i++) {
      name = `${base}-${t.date.slice(11, 16).replace(":", "")}${i > 1 ? `-${i}` : ""}`;
    }
    renameSync(runDir, join(outRoot, name));
  }
  const dest = join(outRoot, name);
  let { findings, delight } = consolidate(t);
  if (judge) {
    try {
      const refined = await judge.refine(t, findings);
      findings = refined.findings;
      // t.usage is the run's meter: the spend log reads the judge's cost from here.
      for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "cost_usd"] as const) t.usage[k] += refined.usage[k];
    } catch (e) {
      console.error(`[persona] the judge failed, keeping the code's findings: ${(e as Error).message}`);
    }
  }
  const reportPath = join(outRoot, `${name}.md`);
  const ff = findingsFile(t, findings, delight, `${name}.md`);
  const keep = keptShots(t, ff);
  const shots = join(dest, "shots");
  if (existsSync(shots)) {
    for (const f of readdirSync(shots)) if (!keep.has(`shots/${f}`)) rmSync(join(shots, f), { force: true });
  }
  for (const s of t.steps) if (s.screenshot && !keep.has(s.screenshot)) s.screenshot = "";
  const markdown = renderReport(t, ff, name);
  writeFileSync(reportPath, markdown);
  indexReport(outRoot, `${name}.md`, `${t.date.slice(0, 10)} ${t.title}${t.seeds.length ? ` (seeded: ${t.seeds.join(", ")})` : ""}, ${t.mode}`);
  const findingsPath = join(dest, "findings.json");
  writeFileSync(findingsPath, `${JSON.stringify(ff, null, 2)}\n`);
  writeFileSync(join(dest, "transcript.json"), `${JSON.stringify(t, null, 2)}\n`);
  return { name, reportPath, findingsPath, findings: ff, markdown };
}
