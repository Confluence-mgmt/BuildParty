// Credits screen data, made from the manifest's library lines only (never
// typed by hand): class B lines must be shown; CC0 lines are a courtesy;
// source rules (Poly Haven) are listed once. Written to
// .buildparty/credits.json after every import so a game's credits screen,
// the recipe and the remix chain can read it.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readManifest } from "../src/manifest.ts";

export interface CreditsData {
  version: 1;
  /** Must be shown wherever the game is shown (class B). */
  required: { id: string; line: string }[];
  /** Thanks for CC0 assets (not required). */
  thanks: { id: string; line: string }[];
  /** Source attribution rules, once each. */
  sources: string[];
}

export function credits(gameDir: string): CreditsData {
  const lib = readManifest(gameDir).library ?? [];
  const sorted = [...lib].sort((a, b) => a.id.localeCompare(b.id));
  return {
    version: 1,
    required: sorted.filter((l) => l.licenceClass === "B").map((l) => ({ id: l.id, line: l.credit })),
    thanks: sorted.filter((l) => l.licenceClass !== "B").map((l) => ({ id: l.id, line: l.credit })),
    sources: [...new Set(sorted.map((l) => l.attribution).filter((a): a is string => !!a))],
  };
}

export function creditsPath(gameDir: string): string {
  return join(gameDir, ".buildparty", "credits.json");
}

export function writeCredits(gameDir: string): CreditsData {
  const c = credits(gameDir);
  const p = creditsPath(gameDir);
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n");
  renameSync(tmp, p);
  return c;
}
