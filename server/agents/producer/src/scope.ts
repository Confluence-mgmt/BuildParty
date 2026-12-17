// Scope creep after ideate (T-32b, spec "Edge cases: Scope creep"): a
// friend asks for something bigger than the GameSoul's scope ("add an MMO");
// the Producer flags it with T-06's rules and offers a smaller version now or
// a later sprint, and records the choice in `.buildparty/scope.json`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findCreep, laterOf, trimCreep } from "../../../flow/src/guard.ts";
import type { GameSoul } from "../../../flow/src/types.ts";

export interface ScopeFlag {
  /** What the friend asked for, as written (one line). */
  ask: string;
  /** The items T-06 parks in Later. */
  items: string[];
  /** The smaller version we can build now. */
  smaller: string;
  /** The game's scope in plain words ("one sitting, about 10 minutes"). */
  scope: string;
}

export type ScopeChoice = "smaller" | "later" | "dropped";

export interface ScopeRecord {
  at: number;
  memberId: string;
  ask: string;
  items: string[];
  choice: ScopeChoice;
  /** The smaller version taken now (choice smaller). */
  smaller?: string;
}

/** A smaller version per T-06 Later item [guess at what fits one sitting in one kit]. */
const SMALLER: Record<string, string> = {
  "MMO-sized online world": "a shared world just for this party (up to 6 friends), not thousands of strangers",
  "Open world": "one small hand-made area with a few places worth exploring",
  Crafting: "one simple recipe: combine two things you find into one useful item",
  "Skill tree": "3 upgrades to pick from between rounds",
  "Endless generated world": "one level that reshuffles a little each run",
  "Branching story": "one choice near the end with two different endings",
  "Voice acting": "short text lines with a sound blip per character",
  "Player economy and trading": "one shop with 3 things to buy",
  "A full campaign": "one complete level with a win screen",
  "Level editor": "one extra level that a friend designs with us",
};

function smallerFor(text: string, items: string[]): string {
  for (const i of items) if (SMALLER[i]) return SMALLER[i];
  // "100 levels", "50 weapons": three of them.
  const many = /\b(\d{2,})\+?\s*(levels?|hours?|maps?|worlds?|stages?|characters?|weapons?|bosses|quests?)\b/i.exec(text);
  if (many) {
    const what = many[2].toLowerCase().replace(/^bosses$/, "boss").replace(/s$/, "");
    return what === "hour" ? "about 10 minutes of play" : `3 ${what === "boss" ? "bosses" : `${what}s`}`;
  }
  const kept = trimCreep(text, { party: true }).kept;
  return kept && kept.length >= 8 ? kept : "a small version that fits one sitting";
}

/** null when the request fits the game's scope (multiplayer inside a party always does). */
export function scopeFlag(text: string, soul?: Pick<GameSoul, "scope">): ScopeFlag | null {
  const hits = findCreep(text, { party: true });
  if (!hits.length) return null;
  const items = laterOf(hits);
  const s = soul?.scope;
  const scope = s?.playMinutes ? `${s.size === "tiny" ? "a tiny game" : "one sitting"}, about ${s.playMinutes} minutes` : "one sitting";
  return { ask: text.replace(/\s+/g, " ").trim().slice(0, 200), items, smaller: smallerFor(text, items), scope };
}

/** The Producer's words to the friend: the flag and the two options. */
export function scopeQuestion(f: ScopeFlag): string {
  return `The Producer flags that one: ${f.items.join(" and ")} is bigger than this game's scope (${f.scope}). a) a smaller version now: ${f.smaller}; or b) park it for a later sprint. Which one?`;
}

/** a / smaller / now, b / later / sprint, or no / drop. */
export function readScopeChoice(text: string): ScopeChoice | undefined {
  const t = text.trim().toLowerCase();
  if (/^(a\b|a\)|option a\b)|\b(smaller|small version|now|let'?s do (the )?small|mini)\b/.test(t)) return "smaller";
  if (/^(b\b|b\)|option b\b)|\b(later|park|next sprint|sprint|another time)\b/.test(t)) return "later";
  if (/^(no|nope|nah|neither|forget it|never ?mind|drop it|skip)\b/.test(t)) return "dropped";
  return undefined;
}

// ---------------------------------------------------------------- the record

interface PartyScope {
  gameDir: string;
  soul?: () => Pick<GameSoul, "scope"> | undefined;
}

const parties = new Map<string, PartyScope>();
const memory = new Map<string, ScopeRecord[]>();

export const scopeLog = {
  /** RealizeSession registers its game folder (and GameSoul) when it starts. */
  register(partyId: string, p: PartyScope): void {
    parties.set(partyId, p);
  },
  soul(partyId: string): Pick<GameSoul, "scope"> | undefined {
    return parties.get(partyId)?.soul?.();
  },
  file(partyId: string): string | undefined {
    const p = parties.get(partyId);
    return p ? join(p.gameDir, ".buildparty", "scope.json") : undefined;
  },
  /** Appends a choice: to `.buildparty/scope.json` once the party has a game, else in memory. */
  record(partyId: string, r: ScopeRecord): void {
    const file = this.file(partyId);
    if (!file) {
      memory.set(partyId, [...(memory.get(partyId) ?? []), r]);
      return;
    }
    const all = [...(memory.get(partyId) ?? []), ...this.list(partyId), r];
    memory.delete(partyId);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ version: 1, choices: all }, null, 2)}\n`);
  },
  list(partyId: string): ScopeRecord[] {
    const file = this.file(partyId);
    if (file && existsSync(file)) {
      try {
        return (JSON.parse(readFileSync(file, "utf8")) as { choices: ScopeRecord[] }).choices ?? [];
      } catch {
        return [];
      }
    }
    return memory.get(partyId) ?? [];
  },
  clear(partyId: string): void {
    parties.delete(partyId);
    memory.delete(partyId);
  },
};
