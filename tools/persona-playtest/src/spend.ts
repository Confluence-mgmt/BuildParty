// The $200 live line (STANDING-RULES 4): every paid run is logged in
// docs/spend-log.md, and a run may not start if the logged spend plus this
// run's cap would pass the $180 stop.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./config.ts";

export const SPEND_LOG = join(REPO_ROOT, "docs/spend-log.md");
/** PERSONA_SPEND_LOG points tests (and dry rehearsals) at a copy of the log; read at call time. */
export const spendLogPath = (): string => process.env.PERSONA_SPEND_LOG || SPEND_LOG;
/** A pending row with no stated cap counts as this much until it reports. */
export const PENDING_DEFAULT_USD = 15;
export const STOP_AT_USD = 180;

const ROW = /^\|\s*\d{4}-\d\d-\d\d\s*\|/;

/**
 * Logged spend: the larger of the summed cost cells and the log's own
 * "Total metered" / "treat as about $N" lines. A pending row counts at its
 * stated cap ("cap about $15"), else at PENDING_DEFAULT_USD, so a run still in
 * flight is never free.
 */
export function loggedSpend(text: string): number {
  let sum = 0;
  for (const line of text.split("\n")) {
    if (!ROW.test(line)) continue;
    const cells = line.split("|").map((c) => c.trim());
    const m = /(\d+(?:\.\d+)?)/.exec(cells[4] ?? "");
    if (m) sum += Number(m[1]);
    else if (/pending/i.test(cells[4] ?? "")) {
      const cap = /cap (?:about |of )?\$(\d+(?:\.\d+)?)/i.exec(line);
      sum += cap ? Number(cap[1]) : PENDING_DEFAULT_USD;
    }
  }
  const stated = [...text.matchAll(/(?:cumulative spend as about|Total metered:)\s*\**\$(\d+(?:\.\d+)?)/gi)].map((m) => Number(m[1]));
  return Math.max(sum, ...stated, 0);
}

export function spendGuard(capUsd: number, file = spendLogPath()): { ok: boolean; spent: number; why?: string } {
  if (!existsSync(file)) return { ok: false, spent: NaN, why: `${file} is missing: live runs must be logged there (T-49)` };
  const spent = loggedSpend(readFileSync(file, "utf8"));
  if (spent + capUsd > STOP_AT_USD) {
    return { ok: false, spent, why: `logged live spend is $${spent.toFixed(2)}; this run's cap of $${capUsd} would pass the $${STOP_AT_USD} stop. Tell the coordinator.` };
  }
  return { ok: true, spent };
}

/** Adds a row to the spend table, right after its last row. */
export function logSpend(row: { date: string; suite: string; task: string; cost: number; result: string }, file = spendLogPath()): void {
  const lines = readFileSync(file, "utf8").split("\n");
  let last = -1;
  lines.forEach((l, i) => {
    if (ROW.test(l)) last = i;
  });
  if (last < 0) throw new Error(`${file}: no spend table rows found to append after`);
  const cell = (s: string) => s.replace(/\|/g, "/");
  lines.splice(last + 1, 0, `| ${row.date} | ${cell(row.suite)} | ${row.task} | ${row.cost.toFixed(2)} | ${cell(row.result)} |`);
  // Keep the stated totals in step, so they never hide the new row.
  const bump = (_: string, pre: string, n: string) => `${pre}${(Number(n) + row.cost).toFixed(2)}`;
  const text = lines
    .join("\n")
    .replace(/(Total metered:\s*\**\$)(\d+(?:\.\d+)?)/i, bump)
    .replace(/(cumulative spend as about\s*\**\$)(\d+(?:\.\d+)?)/i, bump);
  writeFileSync(file, text);
}
