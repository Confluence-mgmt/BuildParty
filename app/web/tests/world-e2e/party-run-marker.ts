/**
 * T-96: what tests/world-e2e/party-run.txt (or BP_PARTY_RUN) says. `<n>` runs
 * party run n with the scripted role models (T-94); `<n> live-models` runs it
 * with the real Director, Art Director, Producer, flow, call-out and buddy
 * models (BUILDPARTY_MODELS=live), so a series measures the whole party, not
 * only the workers. `s<n>` picks T-96's stricter scenario set (party-runs-strict.json).
 */
export type RoleModels = "fake" | "live";

/** t94: T-94's ten scenarios (party-runs.json, now a regression set); strict: T-96's ten (party-runs-strict.json, `s<n>`). */
export type RunSet = "t94" | "strict";

export function partyRunMarker(text: string): { n: number; models: RoleModels; set: RunSet } {
  const [first = "", ...rest] = text.trim().split(/\s+/);
  const m = /^(s?)(\d+)$/.exec(first);
  const n = m ? Number(m[2]) : 0;
  const set: RunSet = m?.[1] ? "strict" : "t94";
  let models: RoleModels = "fake";
  for (const w of rest) {
    if (w === "live-models") models = "live";
    else throw new Error(`party-run marker: unknown word "${w}" (only "live-models" may follow the run number)`);
  }
  return { n, models: n ? models : "fake", set };
}

/** Real role models spend, so only the live (Mike-funded) variant gets them. */
export function roleModels(o: { live: boolean; marker: RoleModels }): RoleModels {
  return o.live && o.marker === "live" ? "live" : "fake";
}
