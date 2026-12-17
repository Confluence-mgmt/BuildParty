// Credits screen data, made from the manifest's library lines only (never
// typed by hand): class B lines must be shown; CC0 lines are a courtesy;
// source rules (Poly Haven) are listed once. Written to
// .buildparty/credits.json after every import so a game's credits screen,
// the recipe and the remix chain can read it.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readManifest } from "../src/manifest.ts";
import { creditsFromLines, type CreditLine, type CreditsData } from "./credit-lines.ts";

export type { CreditsData, CreditLine } from "./credit-lines.ts";

/** `inherited`: class B lines a remix was made with (remixOf.assetCredits, T-52b). */
export function credits(gameDir: string, inherited: CreditLine[] = []): CreditsData {
  return creditsFromLines(readManifest(gameDir).library ?? [], inherited);
}

export function creditsPath(gameDir: string): string {
  return join(gameDir, ".buildparty", "credits.json");
}

export function writeCredits(gameDir: string, inherited: CreditLine[] = []): CreditsData {
  const c = credits(gameDir, inherited);
  const p = creditsPath(gameDir);
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n");
  renameSync(tmp, p);
  return c;
}
