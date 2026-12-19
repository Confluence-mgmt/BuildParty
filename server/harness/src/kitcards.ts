// T-54b kit cheat-sheet cards (research R7): a short card per kit or template
// (scene tree, player node and group, input actions, grid cell, spawn
// points, where to add an enemy, pickup or UI element, engine traps) that the
// lead and every worker get in their prompt, so nobody spends turns
// rediscovering the kit (the batch-6 workers did, on templates with no card).
//
// Cards are read from the repo, never from the game folder: a game holds
// earlier worker output, and a card goes into the prompt as instructions.
// - shared-world kits (games/_kits/<kit>/, T-19): games/_kits/<kit>/KIT-CARD.md
// - vendored Summer templates: games/_shared/kit-cards/<template id>.md
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./checks.ts";

/** Summer template id (template.json) of each shared-world kit folder. */
export const KIT_FOLDERS: Record<string, string> = {
  "2d-brario-platformer": "platformer",
  "2d-survivors-roguelike": "arena",
  "3d-procedural-road-world": "open-world",
};

/** Cards are short by design; anything past this is cut. */
export const MAX_CARD_CHARS = 6000;

export interface KitCard {
  /** "kit:platformer" or "template:2d-grid-puzzle". */
  id: string;
  file: string;
  text: string;
}

function templateId(gameDir: string): string | undefined {
  try {
    const id = JSON.parse(readFileSync(join(gameDir, "template.json"), "utf8")).id;
    return typeof id === "string" && /^[a-z0-9-]{1,64}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** The card for a game, or undefined (a game made from no known kit). */
export function kitCardFor(gameDir: string, root = REPO_ROOT): KitCard | undefined {
  const id = templateId(gameDir);
  if (!id) return undefined;
  // A shared-world kit carries its network addon; the plain template does not.
  const shared = existsSync(join(gameDir, "addons/bp_kit")) && KIT_FOLDERS[id];
  const [cid, file] = shared
    ? [`kit:${shared}`, join(root, "games/_kits", shared, "KIT-CARD.md")]
    : [`template:${id}`, join(root, "games/_shared/kit-cards", `${id}.md`)];
  if (!existsSync(file)) return undefined;
  return { id: cid, file, text: readFileSync(file, "utf8").trim().slice(0, MAX_CARD_CHARS) };
}

/** The card as a prompt block. */
export function formatCard(card: KitCard | undefined): string {
  if (!card) return "";
  return `Kit card (${card.id}): read this before you open files; it is how this kit is built.\n<kit-card>\n${card.text}\n</kit-card>`;
}
