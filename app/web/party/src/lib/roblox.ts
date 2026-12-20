// T-38: Roblox games in the party page. A Roblox game has no live shared
// world and no web build: it is played from a downloaded .rbxl in Roblox
// Studio, or as a published place. The server's copy of the guide is in
// server/app/src/robloxbuild.ts (OPEN_STEPS); keep the two in step.
import type { Session } from "@buildparty/protocol";

export const ROBLOX_OPEN_STEPS = [
  "Install Roblox Studio (free) from create.roblox.com and sign in.",
  "Open the downloaded .rbxl file in Studio (File, then Open from File, or double-click it).",
  "Press Play to try it, or in the Test tab pick 2 or more players and press Start to test it together. To play it online with friends, publish it to Roblox and share the place link.",
] as const;

/** The party's game is a Roblox game (the realize target), so live-world controls stay hidden. */
export function isRobloxSession(session?: Session): boolean {
  return session?.engine === "roblox" || session?.build?.engine === "roblox";
}
