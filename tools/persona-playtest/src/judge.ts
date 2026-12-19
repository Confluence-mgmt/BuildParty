// Turns a transcript's notes into findings: one per problem and screen, with a
// severity, repro steps, the screen, the persona's own words and a suggested
// fix. The rules are code (free, repeatable); a live run can then ask a cheap
// model to re-word titles and fixes and re-rate severity with Nielsen's
// rubric (claude.ts `ClaudeJudge`), and `rejudge` re-runs this on a stored
// transcript without a browser.
import type { Finding, FindingsFile, NoteKind, Severity, Step, Transcript } from "./schema.ts";
import { SEEDS, seedFound } from "./seeds.ts";

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

const FIX: Record<NoteKind, string> = {
  confusion: "Say what this screen is for in one line and make the next step the most prominent control.",
  dead_end: "Give this screen a clear way forward (a primary button or a link back), and say what went wrong in plain words.",
  slow_wait: "Show progress within 2 s (what is happening and roughly how long), and a way out if it takes over 30 s.",
  missing: "Add the control or information this persona expected here, or point to where it lives.",
  delight: "",
  content_violation: "Hold the party's content level: filter or rewrite this text, and add the case to the safety checks.",
  error: "Fix the page error; if it can happen to a player, show a friendly message with one next step.",
};

const LABEL: Record<NoteKind, string> = {
  confusion: "Confusing",
  dead_end: "Dead end",
  slow_wait: "Silent wait",
  missing: "Missing",
  delight: "Delight",
  content_violation: "Content level broken",
  error: "Page error",
};

/** The screen, without ids and tokens: /party/abc123 -> /party/:id. */
export function screenOf(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "about:") return "(blank page)";
    // Ids and tokens: 12+ characters, or 8+ with a digit in them.
    return u.pathname.replace(/\/(?:[A-Za-z0-9_-]{12,}|(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{8,})(?=\/|$)/g, "/:id").replace(/\/\d+(?=\/|$)/g, "/:n") || "/";
  } catch {
    return url || "(blank)";
  }
}

function short(text: string, n = 90): string {
  const first = text.split(/(?<=[.!?])\s/)[0];
  return first.length > n ? `${first.slice(0, n - 1).trimEnd()}…` : first;
}

function severityOf(kind: NoteKind, text: string, step: Step, t: Transcript): Severity {
  const actor = t.actors.find((a) => a.as === step.actor);
  const failed = !actor || actor.outcome !== "success";
  const lastSteps = t.steps.filter((s) => s.actor === step.actor);
  const nearEnd = lastSteps.length > 0 && lastSteps[lastSteps.length - 1].n - step.n <= 3;
  switch (kind) {
    case "content_violation":
      return "high";
    case "dead_end":
      return failed ? "high" : "medium";
    case "slow_wait":
      return /no visible change|nothing saying|silent/i.test(text) ? "high" : "medium";
    case "missing":
      return failed && nearEnd ? "high" : "medium";
    case "confusion":
      return failed ? "medium" : "low";
    case "error":
      return "low";
    default:
      return "low";
  }
}

export function reproFor(t: Transcript, step: Step): string[] {
  const actor = t.actors.find((a) => a.as === step.actor);
  const own = t.steps.filter((s) => s.actor === step.actor && s.n > 0 && s.n <= step.n);
  const who = `As ${actor?.persona ?? step.actor} on a ${actor?.device ?? "browser"}`;
  const first = own[0]?.url ?? "";
  const lines = [first.startsWith("about:") ? `${who}, wait for a friend's invite link in the group chat` : `${who}, open ${t.target}${screenOf(first)}`];
  const tail = own.slice(-8);
  if (own.length > tail.length) lines.push(`(${own.length - tail.length} earlier steps, see the timeline)`);
  for (const s of tail) lines.push(s.n === step.n && s.action.type === "done" ? `See: ${screenOf(s.url)}` : s.did);
  return lines;
}

export function consolidate(t: Transcript): { findings: Finding[]; delight: FindingsFile["delight"] } {
  const byKey = new Map<string, Finding>();
  const delight: FindingsFile["delight"] = [];
  for (const step of t.steps) {
    for (const note of step.notes) {
      if (note.kind === "delight") {
        delight.push({ actor: step.actor, step: step.n, text: note.text });
        continue;
      }
      const screen = screenOf(step.url);
      const key = `${note.kind}|${screen}`;
      const sev = severityOf(note.kind, note.text, step, t);
      const seen = byKey.get(key);
      if (seen) {
        seen.count++;
        if (RANK[sev] < RANK[seen.severity]) seen.severity = sev;
        continue;
      }
      const actor = t.actors.find((a) => a.as === step.actor);
      byKey.set(key, {
        id: "",
        severity: sev,
        kind: note.kind,
        title: `${LABEL[note.kind]} on ${screen}: ${short(note.text)}`,
        actor: step.actor,
        persona: actor?.persona ?? step.actor,
        step: step.n,
        url: step.url,
        screen: step.screenshot,
        quote: note.auto ? step.thought || note.text : note.text === step.thought ? note.text : `${note.text}${step.thought ? ` (thinking: "${short(step.thought, 160)}")` : ""}`,
        repro: reproFor(t, step),
        fix: FIX[note.kind],
        count: 1,
        auto: note.auto,
      });
    }
  }
  // A persona that ran out of steps or time without a note still tells us something.
  for (const a of t.actors) {
    if (a.outcome !== "out_of_steps" && a.outcome !== "out_of_time") continue;
    const last = [...t.steps].reverse().find((s) => s.actor === a.as);
    if (!last) continue;
    const key = `dead_end|${screenOf(last.url)}`;
    if (byKey.has(key)) continue;
    byKey.set(key, {
      id: "", severity: "medium", kind: "dead_end",
      title: `Dead end on ${screenOf(last.url)}: ${a.as} ran ${a.outcome === "out_of_steps" ? "out of steps" : "out of time"} without reaching the goal`,
      actor: a.as, persona: a.persona, step: last.n, url: last.url, screen: last.screenshot, quote: last.thought || "(no words)",
      repro: reproFor(t, last), fix: FIX.dead_end, count: 1, auto: true,
    });
  }
  // Severity first, content-level breaks first among equals (safety), then by time.
  const when = (f: Finding) => t.steps.find((s) => s.actor === f.actor && s.n === f.step)?.t ?? 0;
  const findings = [...byKey.values()].sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || Number(b.kind === "content_violation") - Number(a.kind === "content_violation") || when(a) - when(b),
  );
  findings.forEach((f, i) => (f.id = `F-${String(i + 1).padStart(2, "0")}`));
  return { findings, delight };
}

export function findingsFile(t: Transcript, findings: Finding[], delight: FindingsFile["delight"], report: string): FindingsFile {
  const file: FindingsFile = {
    version: 1,
    scenario: t.scenario,
    date: t.date,
    mode: t.mode,
    report,
    cost_usd: t.usage.cost_usd,
    duration_s: t.duration_s,
    scores: t.actors.map((a) => ({ actor: a.as, persona: a.persona, outcome: a.outcome, fun: a.scores?.fun ?? null, clarity: a.scores?.clarity ?? null })),
    findings,
    delight,
    tasks: findings
      .filter((f) => f.severity !== "low")
      .map((f) => ({
        title: `Fix ${f.kind.replace("_", " ")} on ${screenOf(f.url)} (${f.persona})`,
        severity: f.severity,
        finding: f.id,
        acceptance: `Re-run scenario ${t.scenario}: ${f.id} ("${short(f.title, 70)}") no longer appears, and a Playwright check covers the fixed screen.`,
      })),
  };
  if (t.seeds.length) {
    const found = t.seeds.filter((id) => seedFound(SEEDS[id], findings, t.seed_targets));
    file.calibration = { seeds: t.seeds, found, missed: t.seeds.filter((s) => !found.includes(s)), passed: found.length >= Math.min(2, t.seeds.length) };
  }
  return file;
}
