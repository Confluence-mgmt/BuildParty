// Types for licenses.mjs (used by app/web's Vite plugin).
export { assetLicences, type AssetLicenceGroup } from "./assets.mjs";

export interface VendorRow {
  name: string;
  source: string;
  commit: string;
  license: string;
  use: string;
}
export interface NpmEntry {
  name: string;
  version: string;
  license: string;
  usedBy: string[];
}
export interface ToolEntry {
  name: string;
  license: string;
  url: string;
  use: string;
  status: string;
  version?: string;
  platform?: boolean;
}
export interface KitEntry {
  name: string;
  text: string;
  url: string;
}
export interface GameEntry {
  game: string;
  assets: import("./assets.mjs").AssetLicenceGroup[];
}
export interface LicenceReport {
  vendor: VendorRow[];
  npm: NpmEntry[];
  tools: ToolEntry[];
  kits: KitEntry[];
  games: GameEntry[];
}
export const REPO: string;
export function buildReport(root?: string): LicenceReport;
export function render(report: LicenceReport): string;
export function checkRepo(root?: string): { problems: string[]; report: LicenceReport };
