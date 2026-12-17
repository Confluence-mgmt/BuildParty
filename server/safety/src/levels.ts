// Content levels (T-31): everyone / teen / mature, per party, per game and per
// viewer. No dependencies, so the buddy (T-12) and the asset router (T-25) can
// import the wording without pulling in this package's modules.

export const LEVELS = ["everyone", "teen", "mature"] as const;
export type ContentLevel = (typeof LEVELS)[number];

/** The level when nothing was chosen: parties, games and logged-out viewers. */
export const DEFAULT_LEVEL: ContentLevel = "everyone";

export function isLevel(x: unknown): x is ContentLevel {
  return typeof x === "string" && (LEVELS as readonly string[]).includes(x);
}

/** A level from untrusted input; anything unknown is the default. */
export function parseLevel(x: unknown): ContentLevel {
  return isLevel(x) ? x : DEFAULT_LEVEL;
}

export function rank(level: ContentLevel): number {
  return LEVELS.indexOf(level);
}

/** The higher of two levels. */
export function maxLevel(a: ContentLevel, b: ContentLevel): ContentLevel {
  return rank(a) >= rank(b) ? a : b;
}

/** True when content rated `needed` fits a game or party set to `level`. */
export function fits(needed: ContentLevel, level: ContentLevel): boolean {
  return rank(needed) <= rank(level);
}

/** A viewer set to `viewer` sees games at these levels (gallery filter; T-29). */
export function allowedLevels(viewer: ContentLevel = DEFAULT_LEVEL): ContentLevel[] {
  return LEVELS.filter((l) => fits(l, viewer));
}

/** True when a viewer at `viewer` sees a game at `game` by default. */
export function viewerSees(viewer: ContentLevel | undefined, game: ContentLevel): boolean {
  return fits(game, viewer ?? DEFAULT_LEVEL);
}

export const LEVEL_LABEL: Record<ContentLevel, string> = { everyone: "Everyone", teen: "Teen", mature: "Mature" };

/** One line of what fits, for people (publish form, party picker). */
export const LEVEL_SUMMARY: Record<ContentLevel, string> = {
  everyone: "Cartoon action, no blood, no swearing, nothing scary beyond a spooky ghost.",
  teen: "Fantasy or sci-fi violence with a little blood, mild swearing, spooky themes, light romance.",
  mature: "Strong violence and gore, strong language, horror, mature themes.",
};

/**
 * The rule a model gets (buddy system prompt, image prompts). It never widens
 * the "never allowed" list: that holds at every level.
 */
export function levelRule(level: ContentLevel): string {
  const never =
    "Never, at any level: sexual content involving minors, explicit sexual content, hate, harassment, targeting real people, extremist content, or named commercial games, characters and brands.";
  return `Content level: ${LEVEL_LABEL[level]}. Keep everything you suggest or make within it: ${LEVEL_SUMMARY[level]} ${never}`;
}

/** A shorter line for image prompts. */
export function imageLevelRule(level: ContentLevel): string {
  const by: Record<ContentLevel, string> = {
    everyone: "Suitable for all ages: cartoon style, no blood, no gore, nothing frightening, no suggestive content.",
    teen: "Suitable for teens: fantasy violence and a little blood at most, no gore, no nudity or suggestive poses.",
    mature: "Mature game: strong violence is allowed, but no nudity, no sexual content and no real people.",
  };
  return by[level];
}
