// A party's image budget: every paid image is checked against it before the
// call and charged after. Placeholder images are free and always allowed.
export class AssetBudget {
  private spentUsd = 0;
  constructor(readonly limitUsd: number) {
    if (!(limitUsd >= 0)) throw new Error("budget must be 0 or more dollars");
  }

  get spent(): number {
    return this.spentUsd;
  }

  get left(): number {
    return Math.max(0, this.limitUsd - this.spentUsd);
  }

  canAfford(usd: number): boolean {
    return usd <= 0 || this.spentUsd + usd <= this.limitUsd + 1e-9;
  }

  charge(usd: number): void {
    if (usd > 0) this.spentUsd = Math.round((this.spentUsd + usd) * 1e6) / 1e6;
  }

  /**
   * Holds `usd` before a call so parallel images cannot overshoot together.
   * Returns false (and holds nothing) when it does not fit.
   */
  reserve(usd: number): boolean {
    if (!this.canAfford(usd)) return false;
    this.charge(usd);
    return true;
  }

  /** After the call: swap the held amount for what it really cost (0 on failure). */
  settle(reserved: number, actual: number): void {
    this.spentUsd = Math.max(0, Math.round((this.spentUsd - Math.max(0, reserved) + Math.max(0, actual)) * 1e6) / 1e6);
  }
}

/** Default party image budget in dollars (guess; T-15 should take it from the host's party budget). */
export const DEFAULT_PARTY_ASSET_BUDGET = Number(process.env.BP_ASSET_BUDGET_USD) > 0 ? Number(process.env.BP_ASSET_BUDGET_USD) : 1;
