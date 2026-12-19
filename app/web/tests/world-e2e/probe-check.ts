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

/**
 * T-15f: how far inside the game window (window pixels) a critter must be
 * before the e2e clicks it. A click outside the window never reaches the
 * picker and blurs the canvas, so the next key press is lost too.
 */
export const CLICK_MARGIN_PX = 40;

export interface ProbeCritters {
  /** The game window's size in pixels (DisplayServer.window_get_size). */
  window?: [number, number];
  /** Every live critter's click point in window pixels: [x, y, bp_id]. */
  critters_at?: [number, number, string][];
}

/**
 * What to do to call out a critter: click `at` (inside the window, with a
 * margin), or `walk` toward the nearest one (1 right, -1 left; right when
 * none is level with the window; 0 when there is no live critter). Never a point the click cannot reach: the
 * picker's own screen_pos_of counts points up to its pick radius past the
 * edge as on screen, which is right for picking but not for aiming.
 */
export function critterTarget(p: ProbeCritters): { at: [number, number, string] } | { walk: -1 | 0 | 1 } {
  const [w, h] = p.window ?? [0, 0];
  const all = p.critters_at ?? [];
  const inside = (x: number, lo: number, hi: number) => x >= lo + CLICK_MARGIN_PX && x <= hi - CLICK_MARGIN_PX;
  const hit = all.find(([x, y]) => inside(x, 0, w) && inside(y, 0, h));
  if (hit) return { at: hit };
  let best: { d: number; walk: -1 | 1 } | null = null;
  for (const [x, y] of all) {
    if (!inside(y, 0, h)) continue;
    const walk = x > w / 2 ? 1 : -1;
    const d = walk === 1 ? x - (w - CLICK_MARGIN_PX) : CLICK_MARGIN_PX - x;
    if (!best || d < best.d) best = { d, walk };
  }
  // Live critters but none level with the window: walk right (the kits' levels run left to right).
  return { walk: best?.walk ?? (all.length ? 1 : 0) };
}
