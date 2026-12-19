// Genre anchors and genre kits. A kit is a Summer template we vendored in T-03
// that runs on our pinned stock Godot (vendor/summer/TEMPLATES.md). Labels are
// our own words: they never name the commercial games the templates imitate.
// tests/kits.test.ts checks every slug against TEMPLATES.md and sources.json.
// Multiplayer kits (T-19, policy "multiplayer") are Summer templates we made
// into shared worlds in games/_kits/<name>/: a party (T-14, T-15) is offered
// these first, so the first build is already played together.

export type Dim = "2d" | "3d";
export type KitPolicy = "vendored" | "on-demand" | "multiplayer";

export interface Kit {
  slug: string;
  label: string;
  dim: Dim;
  camera: string;
  controls: string;
  /** From TEMPLATES.md: committed in the repo, or fetched with scripts/vendor/sync.sh;
   * "multiplayer": a shared-world kit in games/_kits/<slug without "mp-">/ (T-19). */
  policy: KitPolicy;
  /** Multiplayer kits: the Summer template they were made from. */
  base?: string;
  note?: string;
  /** T-38: the engine the kit is for (missing: Godot). Roblox kits are Rojo projects in games/_roblox/<slug>/. */
  engine?: "roblox";
}

export const KITS: Kit[] = [
  {
    slug: "mp-platformer", label: "Shared side-scrolling platformer: friends run, jump and stomp in one level together", dim: "2d",
    camera: "Side view that follows your hero", controls: "Arrow keys or A/D to move, Space to jump; stick and Jump button on phones",
    policy: "multiplayer", base: "2d-brario-platformer",
  },
  {
    slug: "mp-arena", label: "Shared arena survivor: friends hold off one swarm together, saws spin on their own", dim: "2d",
    camera: "Top-down view centred on your hero", controls: "Arrow keys or WASD to move, attacks are automatic; stick on phones",
    policy: "multiplayer", base: "2d-vampire-survivor-roguelike",
  },
  {
    slug: "mp-open-world", label: "Shared 3D road world: friends explore together, grab beacons, dodge drones", dim: "3d",
    camera: "Third-person camera behind your explorer", controls: "WASD to move, Space to jump, mouse to look, V to switch view; stick and buttons on phones",
    policy: "multiplayer", base: "3d-procedural-road-world",
  },
  {
    slug: "2d-brario-platformer", label: "Side-scrolling platformer (stomp enemies, hazards, a boss, text-file levels)", dim: "2d",
    camera: "Side view that follows the player", controls: "Arrow keys or A/D to move, Space to jump; on-screen buttons on phones", policy: "on-demand",
  },
  {
    slug: "2d-platformer", label: "Room-to-room action platformer (abilities open new paths)", dim: "2d",
    camera: "Side view, one room at a time", controls: "Arrow keys or A/D to move, Space to jump, J to attack; on-screen buttons on phones", policy: "on-demand",
    note: "Two unused legacy scenes fail to parse upstream; the main game is clean.",
  },
  {
    slug: "2d-rpg", label: "Top-down adventure with characters to talk to", dim: "2d",
    camera: "Top-down view that follows the player", controls: "Arrow keys or WASD to move, E to talk or use; tap to move on phones", policy: "on-demand",
  },
  {
    slug: "2d-vampire-survivor-roguelike", label: "Arena survivor: auto-attacks against a growing swarm, upgrades each level", dim: "2d",
    camera: "Top-down view centred on the player", controls: "Arrow keys or WASD to move, attacks are automatic; virtual stick on phones", policy: "on-demand",
  },
  {
    slug: "2d-grid-puzzle", label: "Grid puzzle with crates, plates, keys and doors", dim: "2d",
    camera: "Fixed top-down view of the whole level", controls: "Arrow keys or WASD to step one tile, R to restart; swipe on phones", policy: "on-demand",
  },
  {
    slug: "2d-plants-and-zombies-tower-defense", label: "Lane defense: place defenders, hold back waves", dim: "2d",
    camera: "Fixed view of all the lanes", controls: "Click or tap a card, then a tile to place it", policy: "on-demand",
  },
  {
    slug: "3d-fps-old-school", label: "Retro first-person shooter", dim: "3d",
    camera: "First person", controls: "WASD to move, mouse to aim, click to shoot", policy: "vendored",
  },
  {
    slug: "3d-racing-game", label: "Lap racer with a drivable car and a track", dim: "3d",
    camera: "Chase camera behind the car", controls: "W/S or arrow keys to drive and brake, A/D to steer", policy: "on-demand",
    note: "Car repaint is broken upstream; driving and laps work.",
  },
  {
    slug: "3d-procedural-road-world", label: "Generated road world to drive or walk around", dim: "3d",
    camera: "Third-person camera behind the player", controls: "WASD to move or drive, mouse to look", policy: "vendored",
  },
  {
    slug: "3d-third-person-controller", label: "Third-person run, jump and fight", dim: "3d",
    camera: "Third-person camera over the shoulder", controls: "WASD to move, Space to jump, click to attack, mouse to look", policy: "on-demand",
  },
  {
    slug: "3d-voxel-sandbox", label: "Block sandbox: mine and build in a generated world", dim: "3d",
    camera: "First person", controls: "WASD to move, mouse to look, left click to mine, right click to place", policy: "on-demand",
  },
  {
    slug: "3d-city-kit", label: "Walkable 3D city to build a game inside", dim: "3d",
    camera: "Third-person camera behind the player", controls: "WASD to move, mouse to look", policy: "vendored",
  },
];

export interface Genre {
  id: string;
  label: string;
  /** Lower-case words or phrases that signal this genre in a pitch. Checked in GENRES order. */
  anchors: string[];
  kit: string;
  /** The multiplayer kit a party gets first for this genre (T-19), if any. */
  partyKit?: string;
  /** Other kits worth offering for this genre. */
  alternatives: string[];
  coreLoop: string;
  mechanics: [string, string, string];
  tone: string;
  winCondition: string;
}

export const GENRES: Genre[] = [
  {
    id: "towerdefense", label: "Tower or lane defense", anchors: ["tower defense", "tower defence", "lane defense", "lanes", "defend the", "defenders", "place towers"],
    kit: "2d-plants-and-zombies-tower-defense", alternatives: ["2d-grid-puzzle", "2d-vampire-survivor-roguelike"],
    coreLoop: "Spend what you earned on defenders, watch the wave hit, patch the weakest lane, repeat.",
    mechanics: ["Place defenders on a tile grid", "Earn currency from each wave you hold", "Each lane gets a different enemy type"],
    tone: "playful", winCondition: "Hold out through the final wave.",
  },
  {
    id: "metroidvania", label: "Metroidvania (explore rooms, earn abilities)", anchors: ["metroidvania", "abilities", "ability", "backtrack", "interconnected"],
    kit: "2d-platformer", alternatives: ["2d-brario-platformer", "3d-third-person-controller"], partyKit: "mp-platformer",
    coreLoop: "Explore a room, hit a blocked path, earn a new move, come back and open it.",
    mechanics: ["A new move that opens old paths", "Quick melee combo against room enemies", "Rest spots that heal and save"],
    tone: "tense", winCondition: "Beat the guardian at the end of the last room.",
  },
  {
    id: "platformer", label: "Platformer (jump, dodge, reach the goal)", anchors: ["platformer", "platforming", "platform", "jump", "jumps", "side-scroll", "side scroll", "rooftop"],
    kit: "2d-brario-platformer", alternatives: ["2d-platformer", "3d-third-person-controller"], partyKit: "mp-platformer",
    coreLoop: "See the obstacle, try it, fail, learn, retry, clear it, on to the next.",
    mechanics: ["Jump and stomp enemies", "Dodge hazards to reach the flag", "Collect coins for an extra life"],
    tone: "playful", winCondition: "Reach the flag at the end of the level.",
  },
  {
    id: "survivor", label: "Arena survivor (hold out against a swarm)", anchors: ["survivor", "survive", "swarm", "horde", "hordes", "bullet heaven", "waves", "arena", "roguelike", "roguelite"],
    kit: "2d-vampire-survivor-roguelike", alternatives: ["2d-rpg", "3d-third-person-controller"], partyKit: "mp-arena",
    coreLoop: "Move to dodge, let your attacks hit the swarm, grab the drops, pick an upgrade, last longer.",
    mechanics: ["Attacks fire on their own; you only move", "Pick one of three upgrades each level", "The swarm grows every minute"],
    tone: "chaotic", winCondition: "Survive until the timer runs out.",
  },
  {
    id: "puzzle", label: "Puzzle (push, slide, solve)", anchors: ["puzzle", "puzzles", "sokoban", "grid", "crate", "crates", "logic", "sliding", "switches"],
    kit: "2d-grid-puzzle", alternatives: ["2d-plants-and-zombies-tower-defense", "2d-rpg"],
    coreLoop: "Look at the board, form a theory, push and test, solve it or rethink.",
    mechanics: ["Push crates onto pressure plates", "Keys open matching doors", "A slow chaser forces you to plan ahead"],
    tone: "calm", winCondition: "Clear the last puzzle room.",
  },
  {
    id: "racing", label: "Racing (drive, beat the clock)", anchors: ["racing", "race", "racer", "drive", "driving", "car", "cars", "kart", "drift"],
    kit: "3d-racing-game", alternatives: ["3d-procedural-road-world", "3d-city-kit"],
    coreLoop: "Drive a lap, find a faster line, beat your best time.",
    mechanics: ["Drift around corners to build boost", "Checkpoints add time to the clock", "Ghost of your best lap to race against"],
    tone: "playful", winCondition: "Finish three laps under the target time.",
  },
  {
    id: "shooter", label: "First-person shooter", anchors: ["shooter", "fps", "first-person", "first person", "shoot", "shooting", "gun", "guns", "boomer shooter"],
    kit: "3d-fps-old-school", alternatives: ["3d-third-person-controller", "3d-city-kit"],
    coreLoop: "Enter a room, read the enemies, shoot, grab pickups, push on.",
    mechanics: ["Fast strafing and a single trusty weapon", "Enemies telegraph each attack", "Health and ammo pickups placed as rewards"],
    tone: "tense", winCondition: "Reach the exit of the last arena.",
  },
  {
    id: "sandbox", label: "Block sandbox (mine and build)", anchors: ["sandbox", "voxel", "voxels", "blocks", "mine", "mining", "build anything"],
    kit: "3d-voxel-sandbox", alternatives: ["3d-city-kit", "3d-procedural-road-world"],
    coreLoop: "Mine blocks, build something, explore a bit further, repeat.",
    mechanics: ["Mine blocks to collect them", "Place blocks to build", "A goal block hidden somewhere in the world"],
    tone: "calm", winCondition: "Find and reach the goal block.",
  },
  {
    id: "action3d", label: "3D action (run, jump, fight)", anchors: ["3d", "third-person", "third person", "action", "brawler", "combat", "fight", "fighting"],
    kit: "3d-third-person-controller", alternatives: ["3d-fps-old-school", "3d-city-kit"], partyKit: "mp-open-world",
    coreLoop: "Run, jump and fight through an area to reach the exit.",
    mechanics: ["Combo melee attacks", "Double jump to reach high ledges", "Enemies drop health when beaten"],
    tone: "tense", winCondition: "Beat the last group of enemies and reach the exit.",
  },
  {
    id: "adventure", label: "Top-down adventure or story", anchors: ["adventure", "rpg", "story", "narrative", "dialogue", "quest", "cozy", "explore", "exploration", "village", "creature", "creatures", "collect"],
    kit: "2d-rpg", alternatives: ["2d-grid-puzzle", "2d-vampire-survivor-roguelike"],
    coreLoop: "Walk to a character, talk, take on a small task, see the world change.",
    mechanics: ["Talk to characters with simple choices", "Find items and bring them to the right person", "Finishing a task opens a new area"],
    tone: "calm", winCondition: "Help everyone in the village and see the ending.",
  },
];

export const DEFAULT_GENRE = "platformer";

export function kitBySlug(slug: string): Kit | undefined {
  return KITS.find((k) => k.slug === slug);
}

export function genreById(id: string): Genre | undefined {
  return GENRES.find((g) => g.id === id);
}

/** The kit for a genre. In a party (T-15) the genre's multiplayer kit comes first. */
export function kitFor(genreId: string, opts: { party?: boolean } = {}): Kit {
  const g = genreById(genreId) ?? genreById(DEFAULT_GENRE)!;
  const slug = opts.party && g.partyKit ? g.partyKit : g.kit;
  return kitBySlug(slug) ?? kitBySlug(genreById(DEFAULT_GENRE)!.kit)!;
}

/** The kits to offer for a genre, recommended first (a party gets its multiplayer kit first). */
export function kitOptions(genreId: string, opts: { party?: boolean } = {}): Kit[] {
  const g = genreById(genreId) ?? genreById(DEFAULT_GENRE)!;
  const slugs = [kitFor(g.id, opts).slug, g.kit, ...(opts.party && g.partyKit ? [g.partyKit] : []), ...g.alternatives];
  return [...new Set(slugs)].map((s) => kitBySlug(s)).filter((k): k is Kit => Boolean(k));
}

/**
 * T-38: Roblox starter kits (T-36, games/_roblox/<slug>/), offered after the
 * group picks Roblox as the target. The slugs must match the multiplayer kits
 * RobloxAdapter.kits() lists (server/app/tests/roblox-flow.test.ts checks).
 * Every Roblox kit runs many players in one Roblox server, played in Roblox
 * (Studio or a published place), not in a BuildParty live world.
 */
export const ROBLOX_KITS: Kit[] = [
  {
    slug: "obby", label: "Roblox obby: checkpoints in order, a timer, best times", dim: "3d", engine: "roblox",
    camera: "Roblox's own third-person camera", controls: "WASD to move, Space to jump; Roblox's thumbstick and jump button on phones", policy: "vendored",
  },
  {
    slug: "arena", label: "Roblox arena: rounds, a melee starter weapon, kills and a winner", dim: "3d", engine: "roblox",
    camera: "Roblox's own third-person camera", controls: "WASD to move, Space to jump, click to swing; Roblox's touch controls on phones", policy: "vendored",
  },
  {
    slug: "tycoon", label: "Roblox tycoon: a plot each, income, upgrades in order, rebirths", dim: "3d", engine: "roblox",
    camera: "Roblox's own third-person camera", controls: "WASD to move, walk onto a button to buy; Roblox's touch controls on phones", policy: "vendored",
  },
];

/** Which Roblox kit a genre starts from. */
const ROBLOX_KIT_FOR: Record<string, string> = {
  platformer: "obby", metroidvania: "obby", action3d: "obby", racing: "obby", puzzle: "obby",
  survivor: "arena", shooter: "arena",
  towerdefense: "tycoon", sandbox: "tycoon", adventure: "tycoon",
};

export function robloxKitBySlug(slug: string): Kit | undefined {
  return ROBLOX_KITS.find((k) => k.slug === slug);
}

/** The recommended Roblox kit for a genre. */
export function robloxKitFor(genreId: string): Kit {
  return robloxKitBySlug(ROBLOX_KIT_FOR[genreId] ?? "obby") ?? ROBLOX_KITS[0];
}

/** games/_kits/<name> for a multiplayer kit, games/_roblox/<slug> for a Roblox kit, undefined for the others. */
export function kitFolder(kit: Kit): string | undefined {
  if (kit.engine === "roblox") return `games/_roblox/${kit.slug}`;
  return kit.policy === "multiplayer" ? `games/_kits/${kit.slug.replace(/^mp-/, "")}` : undefined;
}

function hasAnchor(text: string, anchor: string): boolean {
  const esc = anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(text);
}

/** The first genre whose anchor appears in the text, or undefined. */
export function detectGenre(text: string): Genre | undefined {
  const t = text.toLowerCase();
  return GENRES.find((g) => g.id === t || g.anchors.some((a) => hasAnchor(t, a)));
}
