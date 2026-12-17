/**
 * T-48: what hosts and players read about usage. Never money: no budget,
 * cost or dollars on player and host screens (the admin pages keep dollars).
 * The numbers come from the host's meter (lib/budget.ts, server/budget); only
 * the share used is shown, as "Building this month".
 */
import type { BudgetMeterView } from "./budget";

/** When this month's building allowance resets: the first of next month, e.g. "January 1". */
export function resetDate(now = Date.now()): string {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

/** Whole percent of this month's building used, 0 to 100. */
export const usedPct = (m: BudgetMeterView) => Math.max(0, Math.min(100, Math.round(m.used * 100)));

/** The meter's one line. */
export function usageHeadline(m: BudgetMeterView, now = Date.now()): string {
  if (m.budgetUsd <= 0 && m.spentUsd <= 0) return "Practice builds run now. Full building turns on with your plan.";
  if (m.level === "full") return `Building pauses until ${resetDate(now)}, or upgrade your plan.`;
  if (m.level === "warn") return `You're close to this month's building allowance; your plan resets on ${resetDate(now)}.`;
  return `Your plan covers it. ${usedPct(m)}% of this month's building used so far.`;
}

/** Rough wall-clock minutes for a build: lanes run side by side, each task a few minutes (same as server/budget words.ts). */
export const MINUTES_PER_TASK = 4;
export function buildMinutes(tasks: number, lanes = 1): number {
  const perLane = Math.ceil(Math.max(0, tasks) / Math.max(1, lanes));
  return Math.max(5, Math.ceil((perLane * MINUTES_PER_TASK) / 5) * 5);
}

/** "about 20 minutes", "about an hour", "about 2 hours". */
export function aboutTime(minutes: number): string {
  if (minutes < 55) return `about ${minutes} minutes`;
  const h = Math.round(minutes / 60);
  return h <= 1 ? "about an hour" : `about ${h} hours`;
}

/** Below this share a plan's usage is not worth a note. */
export const NOTE_FROM_PCT = 2;

/**
 * The plan approval's light usage note: "Uses about 3% of this month's
 * building", or undefined when the share is small or unknown.
 */
export function planUsageNote(m: BudgetMeterView | undefined, tasks: number): string | undefined {
  if (!m || m.budgetUsd <= 0 || !(m.taskUsd > 0) || tasks <= 0) return undefined;
  const pct = Math.round((100 * m.taskUsd * tasks) / m.budgetUsd);
  if (pct < NOTE_FROM_PCT) return undefined;
  return `Uses about ${Math.min(pct, 100)}% of this month's building.`;
}

/** Each lane's or agent's share of what was used, as a whole percent. */
export function shareOf(part: number, m: BudgetMeterView): number {
  return m.spentUsd > 0 ? Math.round((100 * part) / m.spentUsd) : 0;
}

/** Where "Upgrade your plan" points. Monetization is parked: a placeholder until plans exist. */
export const UPGRADE_URL = "/account#plan";
