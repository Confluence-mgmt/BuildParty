/**
 * A small file-backed "is it published" record (T-30). It stands in for
 * T-29's gallery store until that merges (the party server then passes the
 * gallery's lookup instead). One JSON file next to the games.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Publication, Visibility } from "./remix.ts";

export class FilePublications {
  readonly file: string;
  constructor(dir: string) {
    this.file = join(dir, ".publications.json");
  }

  private all(): Record<string, Publication> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Publication>;
    } catch {
      return {};
    }
  }

  private save(all: Record<string, Publication>): void {
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n");
    renameSync(tmp, this.file);
  }

  get = (gameId: string): Publication | undefined => this.all()[gameId];

  publish(gameId: string, p: { version: string; title: string; pitch?: string; visibility?: Visibility }): Publication {
    const all = this.all();
    all[gameId] = { version: p.version, title: p.title, ...(p.pitch ? { pitch: p.pitch } : {}), visibility: p.visibility ?? "public" };
    this.save(all);
    return all[gameId];
  }

  unpublish(gameId: string): void {
    const all = this.all();
    delete all[gameId];
    this.save(all);
  }
}
