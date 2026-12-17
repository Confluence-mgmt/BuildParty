// Shapes of the three output files. The JSON schemas in ../schema/ are the
// contract; these types mirror them.

export interface GameSoul {
  name: string;
  pitch: string;
  genre: string;
  coreLoop: string;
  mechanics: string[];
  tone: string;
  artDirection: string;
  audioMood: string;
  scope: { size: "tiny" | "one-sitting"; playMinutes: number; summary: string };
  winCondition: string;
  notThis: string;
  kit: { slug: string; label: string };
  camera: string;
  controls: string;
  /** max 1 = solo; up to 6 for a shared-world (multiplayer) kit. */
  playerCount: { min: 1; max: number };
  platforms: Platform[];
  later: string[];
}

export type Platform = "web" | "mobile-web" | "desktop";

export interface StyleBible {
  name: string;
  look: string;
  palette: { hex: string; role: string }[];
  shapes: string[];
  references: string[];
  do: string[];
  dont: string[];
  audioMood: string;
}

export interface PlanTask {
  id: string;
  title: string;
  /** Passed to `harness run --task`. */
  task: string;
  /** Passed to `harness run --accept`, one per criterion. Observable in a screenshot or the run log. */
  acceptance: string[];
  dependsOn: string[];
}

export interface BuildPlan {
  version: 1;
  game: string;
  gameSoul: ".buildparty/GameSoul.md";
  styleBible: ".buildparty/style-bible.md";
  kit: { slug: string; policy: "vendored" | "on-demand" | "multiplayer"; setup: string };
  tasks: PlanTask[];
}

export interface FlowOutputs {
  gameSoul: GameSoul;
  styleBible: StyleBible;
  plan: BuildPlan;
  /** File name in .buildparty/ -> contents. */
  files: Record<"GameSoul.md" | "style-bible.md" | "plan.json", string>;
}
