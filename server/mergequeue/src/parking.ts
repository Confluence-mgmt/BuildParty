/**
 * T-51: the parking lot. A version that loses a lane disagreement is parked
 * here, never deleted: the losing owner's buddy can offer to rework it as a
 * new task, and a decision can be undone with one tap by sending the parked
 * version back through the queue (MergeQueue.restore).
 *
 * With `dir`, every parked version is also written to disk as JSON (bytes in
 * base64), so a restart keeps it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FileMap, Parked } from "./types.ts";

interface Stored extends Omit<Parked, "files"> {
  files: [string, string | null][];
}

export class ParkingLot {
  private byId = new Map<string, Parked>();
  private n = 0;

  constructor(private readonly dir?: string, private readonly now: () => number = Date.now) {
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const loaded = readdirSync(dir)
      .filter((x) => x.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Stored)
      .sort((a, b) => a.parkedAt - b.parkedAt);
    for (const s of loaded) {
      const files: FileMap = new Map(s.files.map(([p, b]) => [p, b === null ? null : Buffer.from(b, "base64")]));
      this.byId.set(s.id, { ...s, files });
      this.n = Math.max(this.n, Number(s.id.replace(/^park-/, "")) || 0);
    }
  }

  /** Parks a version. Returns the parked entry (its id goes into the decision record). */
  park(p: Omit<Parked, "id" | "parkedAt">): Parked {
    const entry: Parked = { ...p, files: new Map(p.files), id: `park-${++this.n}`, parkedAt: this.now() };
    this.byId.set(entry.id, entry);
    this.save(entry);
    return entry;
  }

  get(id: string): Parked | undefined {
    return this.byId.get(id);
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

  private save(p: Parked): void {
    if (!this.dir) return;
    const s: Stored = { ...p, files: [...p.files].map(([f, b]) => [f, b === null ? null : b.toString("base64")]) };
    if (!existsSync(this.dir)) mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, `${p.id}.json`), JSON.stringify(s));
  }
}
