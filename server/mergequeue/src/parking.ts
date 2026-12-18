/**
 * T-51: the parking lot. A version that loses a lane disagreement is parked
 * here, never deleted: the losing owner's buddy can offer to rework it as a
 * new task, and a decision can be undone with one tap by sending the parked
 * version back through the queue (MergeQueue.restore).
 *
 * With `dir`, every parked version is also written to disk as JSON (bytes in
 * base64), so a restart keeps it.
 *
 * T-51c: a file that does not parse (a torn write, a disk error) is moved
 * aside as `<name>.corrupt-<time>` and logged; it never takes the party's
 * resolver down. The lot also keeps each open case's files (`cases/`), so
 * a restarted party can finish the case and undo its decision.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConflictCase, FileMap, Parked } from "./types.ts";

/** T-51c: what a restart needs to finish a case or undo its decision. */
export interface SavedCase {
  case: ConflictCase;
  /** The Director's merged version, when it offered one. */
  merged?: FileMap;
}

interface StoredCase {
  case: Omit<ConflictCase, "files" | "changeFiles" | "changeBase"> & {
    files: { path: string; base: string | null; live: string | null; change: string | null }[];
    changeFiles?: [string, string | null][];
    changeBase?: [string, string | null][];
  };
  merged?: [string, string | null][];
}

interface Stored extends Omit<Parked, "files" | "base"> {
  files: [string, string | null][];
  base?: [string, string | null][];
}

const enc = (m: FileMap): [string, string | null][] => [...m].map(([f, b]) => [f, b === null ? null : b.toString("base64")]);
const dec = (a: [string, string | null][]): FileMap => new Map(a.map(([p, b]) => [p, b === null ? null : Buffer.from(b, "base64")]));
const b64 = (b: Buffer | null) => (b === null ? null : b.toString("base64"));
const unb64 = (s: string | null) => (s === null ? null : Buffer.from(s, "base64"));
/** Case files are named by card id; anything else is refused (no path tricks). */
const safeKey = (k: string) => /^[A-Za-z0-9_-]{1,128}$/.test(k);

export class ParkingLot {
  private byId = new Map<string, Parked>();
  private cases = new Map<string, SavedCase>();
  private n = 0;
  /** Files moved aside because they did not parse (T-51c). */
  readonly corrupt: string[] = [];

  constructor(
    private readonly dir?: string,
    private readonly now: () => number = Date.now,
    private readonly log: (line: string) => void = () => undefined,
  ) {
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const loaded: Stored[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      try {
        const s = JSON.parse(readFileSync(join(dir, f), "utf8")) as Stored;
        if (!s || typeof s.id !== "string" || !Array.isArray(s.files)) throw new Error("not a parked version");
        dec(s.files);
        loaded.push(s);
      } catch (e) {
        this.aside(join(dir, f), e);
      }
    }
    loaded.sort((a, b) => a.parkedAt - b.parkedAt);
    for (const s of loaded) {
      const { base, ...rest } = s;
      this.byId.set(s.id, { ...rest, files: dec(s.files), ...(base ? { base: dec(base) } : {}) });
      this.n = Math.max(this.n, Number(s.id.replace(/^park-/, "")) || 0);
    }
  }

  /** Parks a version. Returns the parked entry (its id goes into the decision record). */
  park(p: Omit<Parked, "id" | "parkedAt">): Parked {
    // T-51c: another lot on the same folder (a party recreated in this process) may have parked since: never reuse its number.
    let id = `park-${++this.n}`;
    while (this.dir && existsSync(join(this.dir, `${id}.json`))) id = `park-${++this.n}`;
    const entry: Parked = { ...p, files: new Map(p.files), ...(p.base ? { base: new Map(p.base) } : {}), id, parkedAt: this.now() };
    this.byId.set(entry.id, entry);
    this.save(entry);
    return entry;
  }

  get(id: string): Parked | undefined {
    const had = this.byId.get(id);
    if (had || !this.dir || !/^park-\d+$/.test(id)) return had;
    // T-51c: parked since this lot loaded (by another lot on the same folder).
    const f = join(this.dir, `${id}.json`);
    if (!existsSync(f)) return undefined;
    try {
      const { base, ...rest } = JSON.parse(readFileSync(f, "utf8")) as Stored;
      const p: Parked = { ...rest, files: dec(rest.files), ...(base ? { base: dec(base) } : {}) };
      this.byId.set(id, p);
      return p;
    } catch (e) {
      this.aside(f, e);
      return undefined;
    }
  }

  /** Every parked version, oldest first (recovered ones too: nothing is ever removed). */
  list(): Parked[] {
    return [...this.byId.values()];
  }

  /** Marks a parked version as brought back (it stays listed). Throws for an unknown id. */
  recover(id: string, how: "undo" | "rework" | "restore" = "restore"): Parked {
    const p = this.byId.get(id);
    if (!p) throw new Error(`no parked change ${id}`);
    p.recovered = { at: this.now(), how };
    this.save(p);
    return p;
  }

  /** T-51c: keeps a case's files (by its card id) until `dropCase`. */
  saveCase(key: string, s: SavedCase): void {
    if (!safeKey(key)) throw new Error(`bad case key ${key}`);
    this.cases.set(key, s);
    if (!this.dir) return;
    const { changeFiles: _f, changeBase: _b, files: _x, ...c0 } = s.case;
    const c = s.case;
    const stored: StoredCase = {
      case: {
        ...c0,
        files: c.files.map((f) => ({ path: f.path, base: b64(f.base), live: b64(f.live), change: b64(f.change) })),
        ...(c.changeFiles ? { changeFiles: enc(c.changeFiles) } : {}),
        ...(c.changeBase ? { changeBase: enc(c.changeBase) } : {}),
      },
      ...(s.merged ? { merged: enc(s.merged) } : {}),
    };
    const dir = join(this.dir, "cases");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key}.json`), JSON.stringify(stored));
  }

  /** A saved case (from memory, else from disk after a restart); a corrupt file is moved aside. */
  loadCase(key: string): SavedCase | undefined {
    if (!safeKey(key)) return undefined;
    const had = this.cases.get(key);
    if (had || !this.dir) return had;
    const f = join(this.dir, "cases", `${key}.json`);
    if (!existsSync(f)) return undefined;
    try {
      const s = JSON.parse(readFileSync(f, "utf8")) as StoredCase;
      const c = s.case;
      if (!c || !Array.isArray(c.files) || !c.change || !c.live) throw new Error("not a saved case");
      const out: SavedCase = {
        case: {
          ...c,
          files: c.files.map((x) => ({ path: x.path, base: unb64(x.base), live: unb64(x.live), change: unb64(x.change) })),
          ...(c.changeFiles ? { changeFiles: dec(c.changeFiles) } : {}),
          ...(c.changeBase ? { changeBase: dec(c.changeBase) } : {}),
        } as ConflictCase,
        ...(s.merged ? { merged: dec(s.merged) } : {}),
      };
      this.cases.set(key, out);
      return out;
    } catch (e) {
      this.aside(f, e);
      return undefined;
    }
  }

  /** Forgets a saved case (its decision can no longer be undone or finished). */
  dropCase(key: string): void {
    if (!safeKey(key)) return;
    this.cases.delete(key);
    if (this.dir) rmSync(join(this.dir, "cases", `${key}.json`), { force: true });
  }

  private aside(file: string, e: unknown): void {
    const to = `${file}.corrupt-${this.now()}`;
    try {
      renameSync(file, to);
    } catch {
      // Could not move it: it is still skipped.
    }
    this.corrupt.push(to);
    this.log(`[parking] ${file} is not readable (${(e as Error)?.message ?? e}); moved aside to ${to}`);
  }

  private save(p: Parked): void {
    if (!this.dir) return;
    const { base, ...rest } = p;
    const s: Stored = { ...rest, files: enc(p.files), ...(base ? { base: enc(base) } : {}) };
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, `${p.id}.json`), JSON.stringify(s));
  }
}
