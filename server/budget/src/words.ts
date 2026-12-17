// T-48: what players and hosts read about usage. Never money: no budget,
// cost or dollars (those stay on the admin pages). The accounting in this
// package is unchanged; this file only words it.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** When this month's building allowance resets: the first of next month (UTC), e.g. "January 1". */
export function resetDate(now = Date.now()): string {
  const d = new Date(now);
  return `${MONTHS[(d.getUTCMonth() + 1) % 12]} 1`;
}

/** Rough wall-clock minutes for a build: lanes run side by side, each task a few minutes. */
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

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
