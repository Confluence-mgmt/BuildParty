/**
 * Retention (T-40): hourly backups for 48 hours, daily for 30 days, weekly
 * for 12 weeks. In each hour, day (UTC) or week (Monday to Sunday, UTC) the
 * newest backup is the one kept. The newest backup overall is always kept, and
 * so is anything newer than `now` (a skewed clock never deletes data).
 */
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;

export const RULES = [
  { bucket: HOUR, offset: 0, keepFor: 48 * HOUR },
  { bucket: DAY, offset: 0, keepFor: 30 * DAY },
  // 1970-01-01 was a Thursday: +3 days makes weeks start on Monday.
  { bucket: WEEK, offset: 3 * DAY, keepFor: 12 * WEEK },
] as const;

/** The backup times to keep out of `times` (ms since epoch). */
export function keepSet(times: number[], now: number): Set<number> {
  const keep = new Set<number>();
  if (times.length === 0) return keep;
  const sorted = [...times].sort((a, b) => b - a);
  keep.add(sorted[0]);
  for (const t of sorted) if (t > now) keep.add(t);
  for (const r of RULES) {
    const seen = new Set<number>();
    for (const t of sorted) {
      if (t > now || now - t >= r.keepFor) continue;
      const b = Math.floor((t + r.offset) / r.bucket);
      if (seen.has(b)) continue;
      seen.add(b);
      keep.add(t);
    }
  }
  return keep;
}
