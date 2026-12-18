/**
 * UI-6: the kit family a published game started from, for the gallery's kit
 * filter chips and its Multiplayer shelf. Families group server/flow's KITS
 * slugs (T-03, T-19) into the six chips the landing page and gallery show.
 * A game with no recorded kit falls back to its GameSoul genre words.
 */
export const KIT_FAMILIES = ["platformer", "arena", "open-world", "puzzle", "racing", "adventure"] as const;
export type KitFamily = (typeof KIT_FAMILIES)[number];

const BY_SLUG: Record<string, KitFamily> = {
  "mp-platformer": "platformer",
  "2d-brario-platformer": "platformer",
  "2d-platformer": "platformer",
  "mp-arena": "arena",
  "2d-vampire-survivor-roguelike": "arena",
  "3d-fps-old-school": "arena",
  "mp-open-world": "open-world",
  "3d-procedural-road-world": "open-world",
  "3d-city-kit": "open-world",
  "3d-voxel-sandbox": "open-world",
  "2d-grid-puzzle": "puzzle",
  "3d-racing-game": "racing",
  "2d-rpg": "adventure",
  "3d-third-person-controller": "adventure",
  "2d-plants-and-zombies-tower-defense": "arena",
};

const BY_WORD: [RegExp, KitFamily][] = [
  [/platform/i, "platformer"],
  [/arena|survivor|shooter|defen[cs]e|brawl/i, "arena"],
  [/open[ -]?world|sandbox|explor/i, "open-world"],
  [/puzzle/i, "puzzle"],
  [/rac(e|ing)|kart|driv/i, "racing"],
  [/adventure|rpg|quest/i, "adventure"],
];

/** The family of a kit slug (or a kit folder name), else of the genre words. */
export function kitFamily(kit: string | undefined, genre?: string): KitFamily | undefined {
  const k = kit?.trim();
  if (k) {
    const hit = BY_SLUG[k] ?? BY_SLUG[`mp-${k}`];
    if (hit) return hit;
  }
  for (const [re, fam] of BY_WORD) if (genre && re.test(genre)) return fam;
  return undefined;
}

/** Started from a shared-world kit (T-19, `mp-*` or a games/_kits folder): friends play it together. */
export function isMultiplayerKit(kit: string | undefined): boolean {
  const k = kit?.trim() ?? "";
  return k.startsWith("mp-") || ["platformer", "arena", "open-world"].includes(k);
}

/** "**Kit:** `mp-platformer`" in GameSoul.md, when present. */
export function kitOfSoul(gameSoul: string | undefined): string | undefined {
  const m = /\*\*Kit:\*\*\s*`?([a-z0-9-]+)`?/i.exec(gameSoul ?? "");
  return m?.[1]?.toLowerCase();
}
