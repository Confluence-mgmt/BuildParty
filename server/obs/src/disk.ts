// Disk use for the admin health page (T-39): the data volume (statfs) and the
// size of a few folders (database, game repos, screenshots, world saves,
// builds). Walking folders costs time, so results are cached and the walk
// stops after `maxEntries` files (then `partial: true`).
import { lstat, readdir, statfs } from "node:fs/promises";
import { join } from "node:path";

export interface FolderUse {
  name: string;
  path: string;
  bytes: number;
  files: number;
  /** The walk stopped early; bytes is a lower bound. */
  partial: boolean;
  /** The folder does not exist (yet). */
  missing: boolean;
}

export interface VolumeUse {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedRatio: number;
}

export interface DiskReport {
  at: number;
  volume?: VolumeUse;
  folders: FolderUse[];
}

export async function volumeUse(path: string): Promise<VolumeUse | undefined> {
  try {
    const s = await statfs(path);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    return { path, totalBytes: total, freeBytes: free, usedBytes: total - free, usedRatio: total ? (total - free) / total : 0 };
  } catch {
    return undefined;
  }
}

/** Size of a file or folder (symlinks are not followed). */
export async function folderUse(name: string, path: string, maxEntries = 200_000): Promise<FolderUse> {
  const out: FolderUse = { name, path, bytes: 0, files: 0, partial: false, missing: false };
  let top;
  try {
    top = await lstat(path);
  } catch {
    return { ...out, missing: true };
  }
  if (!top.isDirectory()) return { ...out, bytes: top.size, files: 1 };
  const stack = [path];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (++seen > maxEntries) {
        out.partial = true;
        return out;
      }
      const p = join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        try {
          out.bytes += (await lstat(p)).size;
          out.files++;
        } catch {
          /* gone meanwhile */
        }
      }
    }
  }
  return out;
}

export interface DiskWatchOptions {
  /** The data volume (statfs). */
  volume: string;
  folders: { name: string; paths: string[] }[];
  /** Cache for this long [guess: 60 s]. */
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/** Cached disk report; concurrent callers share one walk. */
export class DiskWatch {
  private last?: DiskReport;
  private running?: Promise<DiskReport>;
  constructor(private readonly o: DiskWatchOptions) {}

  async report(): Promise<DiskReport> {
    const now = (this.o.now ?? Date.now)();
    if (this.last && now - this.last.at < (this.o.ttlMs ?? 60_000)) return this.last;
    this.running ??= this.walk(now).finally(() => (this.running = undefined));
    return this.running;
  }

  private async walk(at: number): Promise<DiskReport> {
    const folders: FolderUse[] = [];
    for (const f of this.o.folders) {
      const parts = await Promise.all(f.paths.map((p) => folderUse(f.name, p, this.o.maxEntries)));
      folders.push({
        name: f.name,
        path: f.paths.join(", "),
        bytes: parts.reduce((t, p) => t + p.bytes, 0),
        files: parts.reduce((t, p) => t + p.files, 0),
        partial: parts.some((p) => p.partial),
        missing: parts.every((p) => p.missing),
      });
    }
    this.last = { at, volume: await volumeUse(this.o.volume), folders };
    return this.last;
  }
}
