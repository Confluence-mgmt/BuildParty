// T-40 retention: hourly backups for 48 hours, daily for 30 days, weekly for
// 12 weeks; everything else is pruned. The newest backup is always kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepSet, HOUR, DAY, WEEK } from "../src/retention.ts";

const NOW = Date.parse("2026-12-17T17:40:00Z");

/** A backup every 15 minutes for `days` days back from NOW. */
function every15(days: number): number[] {
  const out: number[] = [];
  for (let t = NOW - days * DAY; t <= NOW; t += 15 * 60_000) out.push(t);
  return out;
}

test("every-15-minute backups over 120 days keep one per hour, day and week, and no more", () => {
  const times = every15(120);
  const keep = keepSet(times, NOW);
  // At most 48 hourly + 30 daily + 12 weekly (overlaps make it fewer).
  assert.ok(keep.size <= 48 + 30 + 12, `kept ${keep.size}`);
  // Each of the last 48 hours has exactly one backup kept.
  for (let h = 0; h < 48; h++) {
    const start = Math.floor(NOW / HOUR) * HOUR - h * HOUR;
    const inHour = [...keep].filter((t) => t >= start && t < start + HOUR);
    assert.equal(inHour.length, 1, `hour ${h} keeps one`);
  }
  // Each of the last 30 days has at least one.
  for (let d = 0; d < 30; d++) {
    const start = Math.floor(NOW / DAY) * DAY - d * DAY;
    assert.ok([...keep].some((t) => t >= start && t < start + DAY), `day ${d} keeps one`);
  }
  // Nothing older than 12 weeks.
  assert.ok([...keep].every((t) => t > NOW - 12 * WEEK - WEEK), "nothing past 12 weeks");
  // Between 30 days and 12 weeks only weekly ones: at most one per week.
  const old = [...keep].filter((t) => t < NOW - 31 * DAY);
  const weeks = new Set(old.map((t) => Math.floor((t + 3 * DAY) / WEEK)));
  assert.equal(weeks.size, old.length, "one per week past 30 days");
  assert.ok(old.length >= 6, `weekly ones kept: ${old.length}`);
});

test("the newest backup is always kept, even when it is the only one and old", () => {
  const t = NOW - 400 * DAY;
  assert.deepEqual([...keepSet([t], NOW)], [t]);
});

test("in each hour the newest backup is the one kept", () => {
  const h = Math.floor(NOW / HOUR) * HOUR - 5 * HOUR;
  const times = [h + 60_000, h + 20 * 60_000, h + 50 * 60_000, NOW];
  const keep = keepSet(times, NOW);
  assert.ok(keep.has(h + 50 * 60_000));
  assert.ok(!keep.has(h + 60_000));
  assert.ok(!keep.has(h + 20 * 60_000));
});

test("a backup with a future time (clock skew) is kept, not pruned", () => {
  const keep = keepSet([NOW - DAY * 200, NOW + 10 * 60_000], NOW);
  assert.ok(keep.has(NOW + 10 * 60_000));
  assert.ok(!keep.has(NOW - DAY * 200));
});
