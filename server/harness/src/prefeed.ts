// T-54b debug protocol up front (research R7, OpenGame's pre-execution
// checks): before attempt 1, the worker gets the docs/debug-log.md entries
// most likely to bite this task, not only the ones matching a failure after a
// rejection. Signatures are error-line regexes, so they rarely match a task's
// words; entries are ranked by shared words between the task (text, plan,
// kit card) and the entry (stage, signature, cause, fix), then by how often
// they were seen. With no overlap at all, the most-seen build and playtest
// entries go (the failures every task can hit).
import { DEBUG_LOG, formatEntries, readEntries, type DebugEntry } from "../../gates/src/debuglog.ts";

export const PREFEED_MAX = 4;

const STOP = new Set(
  "the and for with that this from into when then than your their there what which while where have has had not but are was were will would can could should must make makes made does doing done game games player players change changes changed file files task tasks after before only also just more most less some each every them they its it's use uses used".split(" "),
);

export function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/\\[a-z]/g, " ")
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

/** The entries to feed before attempt 1, best first. */
export function upfrontEntries(entries: DebugEntry[], context: string, max = PREFEED_MAX): DebugEntry[] {
  const want = words(context);
  const scored = entries.map((e) => {
    const have = words(`${e.stage} ${e.signature} ${e.cause} ${e.fix}`);
    let overlap = 0;
    for (const w of have) if (want.has(w)) overlap++;
    return { e, overlap };
  });
  const hits = scored.filter((s) => s.overlap > 0).sort((a, b) => b.overlap - a.overlap || b.e.count - a.e.count);
  if (hits.length) return hits.slice(0, max).map((s) => s.e);
  return entries
    .filter((e) => ["build", "playtest", "import", "check", "run"].includes(e.stage.toLowerCase()))
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.min(2, max));
}

/** The prompt block, or "" when the log has nothing. */
export function upfrontKnownFixes(context: string, file = DEBUG_LOG): { text: string; ids: string[] } {
  const picked = upfrontEntries(readEntries(file), context);
  if (!picked.length) return { text: "", ids: [] };
  const text = formatEntries(picked).replace(
    "Known fixes from docs/debug-log.md that match this failure (try these first):",
    "Known traps from docs/debug-log.md (the team's debug log) worth checking before you start:",
  );
  return { text, ids: picked.map((e) => e.id) };
}
