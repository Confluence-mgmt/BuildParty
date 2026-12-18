import { suggestName } from "../../lib/firstRun";

/** UI-2: the dice next to the name field: a fun name that differs from the one showing (Kahoot-style). */
export function rollName(current: string, rand: () => number = Math.random): string {
  for (let i = 0; i < 8; i++) {
    const name = suggestName(rand);
    if (name !== current.trim()) return name;
  }
  return suggestName(rand);
}
