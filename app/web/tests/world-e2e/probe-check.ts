/**
 * T-26b: what the world e2e accepts from a WorldProbe snapshot
 * (server/app/tests/world-e2e/fixtures/world_probe.gd). "Each friend saw the
 * change" must hold for every hero and critter instance, not the last one
 * read: one node still on the old script fails.
 */
export type TuningKey = "player_speed" | "jump_velocity" | "critter_speed";

export interface ProbeTuning {
  tuning: Partial<Record<TuningKey, number | null>>;
  instances?: Partial<Record<TuningKey, (number | null)[]>>;
}

/** True when every instance reports the same value as `tuning` (and the probe reported instances at all). */
export function everyInstanceAgrees(p: ProbeTuning): boolean {
  if (!p.instances) return false;
  for (const [k, values] of Object.entries(p.instances) as [TuningKey, (number | null)[]][]) {
    if (!values.length) continue;
    const want = p.tuning[k];
    if (want === undefined || want === null) return false;
    if (values.some((v) => v !== want)) return false;
  }
  return true;
}

/** The instances that differ from `tuning`, for a failure message. */
export function disagreeing(p: ProbeTuning): string[] {
  const out: string[] = [];
  for (const [k, values] of Object.entries(p.instances ?? {}) as [TuningKey, (number | null)[]][]) {
    const distinct = [...new Set(values)];
    if (distinct.length > 1 || (distinct.length === 1 && distinct[0] !== p.tuning[k])) out.push(`${k}: ${JSON.stringify(values)}`);
  }
  return out;
}
