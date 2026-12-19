/**
 * T-96: what tests/world-e2e/party-run.txt (or BP_PARTY_RUN) says. `<n>` runs
 * party run n with the scripted role models (T-94); `<n> live-models` runs it
 * with the real Director, Art Director, Producer, flow, call-out and buddy
 * models (BUILDPARTY_MODELS=live), so a series measures the whole party, not
 * only the workers.
 */
export type RoleModels = "fake" | "live";

export function partyRunMarker(text: string): { n: number; models: RoleModels } {
  const [first = "", ...rest] = text.trim().split(/\s+/);
  const n = /^\d+$/.test(first) ? Number(first) : 0;
  let models: RoleModels = "fake";
  for (const w of rest) {
    if (w === "live-models") models = "live";
    else throw new Error(`party-run marker: unknown word "${w}" (only "live-models" may follow the run number)`);
  }
  return { n, models: n ? models : "fake" };
}

/** Real role models spend, so only the live (Mike-funded) variant gets them. */
export function roleModels(o: { live: boolean; marker: RoleModels }): RoleModels {
  return o.live && o.marker === "live" ? "live" : "fake";
}
