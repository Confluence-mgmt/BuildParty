// UI-6: the six kit chips on the landing page and the gallery filter. Ids match
// server/gallery/src/kits.ts KIT_FAMILIES; the first three are T-19's shared
// worlds (real screenshots), the rest are drawn placeholders until their kits
// get shared worlds too.
export interface KitChip {
  id: string;
  label: string;
  /** A starter pitch the landing prompt fills in. */
  pitch: string;
  thumb: string;
}

export const KIT_CHIPS: KitChip[] = [
  { id: "platformer", label: "Platformer", pitch: "A co-op platformer where we race through levels and help each other over the gaps", thumb: "/landing/kit-platformer.jpg" },
  { id: "arena", label: "Arena", pitch: "An arena game where we hold off waves together, one upgrade each per round", thumb: "/landing/kit-arena.jpg" },
  { id: "open-world", label: "Open world", pitch: "A 3D world we explore together, grabbing beacons and dodging drones", thumb: "/landing/kit-open-world.jpg" },
  { id: "puzzle", label: "Puzzle", pitch: "A puzzle game where we push crates onto plates to open doors, but only together", thumb: "/landing/kit-puzzle.svg" },
  { id: "racing", label: "Racing", pitch: "A racing game with silly cars and shortcuts that only open for a team", thumb: "/landing/kit-racing.svg" },
  { id: "adventure", label: "Adventure", pitch: "A top-down adventure where we explore a village and help the people in it", thumb: "/landing/kit-adventure.svg" },
];

export const kitLabel = (id: string | undefined) => KIT_CHIPS.find((k) => k.id === id)?.label;

/** UI-10: the kit's thumbnail, the fallback cover for a game that has none yet. */
export const kitThumb = (id: string | undefined) => KIT_CHIPS.find((k) => k.id === id)?.thumb;
