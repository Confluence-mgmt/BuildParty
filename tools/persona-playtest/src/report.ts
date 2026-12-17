// Writes docs/ux-findings/<date>-<scenario>.md: summary, scores, findings by
// severity (repro, screen, quote, fix), the journey timeline with screenshots,
// the group chat, cost and calibration. Links are relative to the report, so
// screenshots live in docs/ux-findings/<date>-<scenario>/shots/.
import type { Finding, FindingsFile, Transcript } from "./schema.ts";
import { screenOf } from "./judge.ts";

const SEV_TITLE = { high: "High", medium: "Medium", low: "Low" } as const;

/** URLs in backticks (markdownlint MD034), so reports pass `make lint`. */
export function noBare(s: string): string {
  return s.replace(/`?(https?:\/\/[^\s"'`<>)]+)`?/g, "`$1`");
}

function cell(s: string): string {
  return noBare(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function stars(n: number | null): string {
  return n == null ? "not given" : `${n} / 5`;
}

export function reportName(t: Transcript): string {
  return `${t.date.slice(0, 10)}-${t.scenario}${t.seeds.length ? `-seeded-${t.seeds.join("-")}` : ""}${t.mode === "dry" ? "-dry" : ""}`;
}

function findingBlock(f: Finding, shotDir: string): string {
  const lines = [
    `### ${f.id} ${noBare(f.title).replace(/[.!?:;,]+$/, "")}`,
    "",
    `- Persona: ${f.persona} (${f.actor}), step ${f.step}${f.count > 1 ? `, seen ${f.count} times` : ""}${f.auto ? ", flagged automatically" : ""}`,
    `- Screen: \`${screenOf(f.url)}\``,
    `- Persona says: "${noBare(f.quote)}"`,
    `- Suggested fix: ${noBare(f.fix)}`,
    "",
    "Repro:",
    "",
    ...f.repro.map((r, i) => `${i + 1}. ${noBare(r)}`),
    "",
  ];
  if (f.screen) lines.push(`![${f.id} screen](${shotDir}/${f.screen})`, "");
  return lines.join("\n");
}

export function renderReport(t: Transcript, ff: FindingsFile): string {
  const name = reportName(t);
  const shotDir = `${name}`;
  const count = (s: string) => ff.findings.filter((f) => f.severity === s).length;
  const out: string[] = [];
  out.push(`# Persona playtest: ${t.title}`, "");
  out.push(
    `Scenario \`${t.scenario}\` · ${t.date.slice(0, 16).replace("T", " ")} UTC · ${t.mode === "dry" ? "dry run (no model, $0)" : "live run"} · ` +
      `${t.actors.length} persona${t.actors.length > 1 ? "s" : ""} · ${Math.round(t.duration_s / 60)} min · content level ${t.content_level}` +
      (t.seeds.length ? ` · seeded bugs: ${t.seeds.join(", ")}` : ""),
    "",
  );
  out.push("## Summary", "");
  out.push(`${count("high")} high, ${count("medium")} medium and ${count("low")} low findings; ${ff.delight.length} moments of delight.`, "");
  for (const a of t.actors) out.push(`- **${a.as}** (${a.persona}, ${a.device}): ${a.outcome.replace(/_/g, " ")} after ${a.steps} steps.`);
  out.push("");

  out.push("## Scores", "", "| Actor | Persona | Outcome | Fun | Clarity |", "|---|---|---|---|---|");
  for (const s of ff.scores) out.push(`| ${s.actor} | ${s.persona} | ${s.outcome.replace(/_/g, " ")} | ${stars(s.fun)} | ${stars(s.clarity)} |`);
  out.push("");

  out.push("## Findings", "");
  if (!ff.findings.length) out.push("No findings.", "");
  for (const sev of ["high", "medium", "low"] as const) {
    const fs = ff.findings.filter((f) => f.severity === sev);
    if (!fs.length) continue;
    out.push(`## ${SEV_TITLE[sev]} severity`, "");
    for (const f of fs) out.push(findingBlock(f, shotDir));
  }

  out.push("## Delight", "");
  if (!ff.delight.length) out.push("None noted.");
  for (const d of ff.delight) out.push(`- ${d.actor}, step ${d.step}: "${noBare(d.text)}"`);
  out.push("");

  out.push("## Journey timeline", "");
  for (const a of t.actors) {
    out.push(`### ${a.as} (${a.persona}, ${a.device})`, "", "| Step | Time | Screen | Thought | Did | Notes |", "|---|---|---|---|---|---|");
    for (const s of t.steps.filter((x) => x.actor === a.as)) {
      const shot = s.screenshot ? `[${screenOf(s.url)}](${shotDir}/${s.screenshot})` : screenOf(s.url);
      const notes = s.notes.map((n) => `${n.kind}${n.auto ? " (auto)" : ""}: ${n.text}`).join("; ");
      out.push(`| ${s.n} | ${Math.round(s.t)} s | ${cell(shot)} | ${cell(s.thought)} | ${cell(s.did)}${s.ok ? "" : ` (refused: ${cell(s.error ?? "")})`} | ${cell(notes)} |`);
    }
    out.push("");
  }

  out.push("## Group chat", "");
  if (!t.chat.length) out.push("Nobody posted.");
  for (const m of t.chat) out.push(`- ${Math.round(m.t)} s, ${m.from}: ${noBare(m.text)}`);
  out.push("");

  out.push("## Cost", "");
  out.push(
    `$${t.usage.cost_usd.toFixed(2)} (${t.usage.input_tokens} input, ${t.usage.cache_read_input_tokens} cached, ${t.usage.output_tokens} output tokens).` +
      (t.mode === "live" ? " Logged in [docs/spend-log.md](../spend-log.md)." : " Dry runs are not logged."),
    "",
  );

  if (ff.calibration) {
    const c = ff.calibration;
    out.push("## Calibration", "");
    out.push(`Seeded: ${c.seeds.join(", ")}. Found: ${c.found.join(", ") || "none"}. Missed: ${c.missed.join(", ") || "none"}. ${c.passed ? "Pass." : "Fail: tune the persona prompts."}`, "");
  }

  out.push("## Tasks for the coordinator", "");
  if (!ff.tasks.length) out.push("None.");
  for (const task of ff.tasks) out.push(`- [${task.severity}] ${noBare(task.title)} (${task.finding}). Done when: ${noBare(task.acceptance)}`);
  out.push("");
  return out.join("\n");
}
