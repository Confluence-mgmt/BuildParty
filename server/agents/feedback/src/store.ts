// Version history and playtest notes per game (T-16). Kept outside the game's
// git repo (a rollback must never roll the notes back), as one JSON file per
// game, behind an interface so tests and a database can swap in.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Note {
  /** Unique in the game: `v<version>-<memberId>`. */
  id: string;
  version: number;
  memberId: string;
  fun?: number;
  /** "One thing to change", in their words; empty when they skipped it or did not share it. */
  text: string;
  /** UI-5: the fun card's tag chips (too-hard, too-easy, confusing, more). */
  tags?: string[];
  at: number;
}

export interface Version {
  n: number;
  tag: string;
  commit: string;
  buildId: string;
  playUrl: string;
  at: number;
  notes: Note[];
  /** Set on a rollback version: the version it went back to. */
  rolledBackTo?: number;
  /** UI-5: who froze it (the member who started the playtest). */
  by?: string;
  /** UI-5: what changed since the version before, in plain words (the Board tasks done since). */
  what?: string;
  /** UI-5: the Board tasks done when it was frozen (to tell the next version what is new). */
  done?: string[];
}

export interface History {
  versions: Version[];
  /** The version whose files the game has now (after a freeze or a rollback). */
  current?: number;
}

export interface FeedbackStore {
  load(): History;
  save(h: History): void;
}

export class MemoryFeedbackStore implements FeedbackStore {
  h: History = { versions: [] };
  load(): History {
    return structuredClone(this.h);
  }
  save(h: History): void {
    this.h = structuredClone(h);
  }
}

/** One JSON file, written atomically (write then rename). */
export class FileFeedbackStore implements FeedbackStore {
  constructor(readonly path: string) {}
  load(): History {
    if (!existsSync(this.path)) return { versions: [] };
    try {
      const h = JSON.parse(readFileSync(this.path, "utf8")) as History;
      return Array.isArray(h.versions) ? h : { versions: [] };
    } catch {
      return { versions: [] };
    }
  }
  save(h: History): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(h, null, 2) + "\n");
    renameSync(tmp, this.path);
  }
}

/** Average fun of a version's notes (one decimal), or undefined without scores. */
export function avgFun(v: Version): number | undefined {
  const s = v.notes.map((n) => n.fun).filter((f): f is number => typeof f === "number");
  if (!s.length) return undefined;
  return Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10;
}
