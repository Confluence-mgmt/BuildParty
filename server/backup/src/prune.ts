/**
 * Prune (T-40): drops backups outside retention (retention.ts), then the
 * blobs no kept backup lists. Blob clean-up is skipped while another backup
 * is in progress (a pending marker under an hour old), so its new blobs are
 * never deleted before its manifest is written.
 */
import type { ObjectStore } from "../../gamestore/src/objects.ts";
import { BLOB_PREFIX, listBackups, MANIFEST_PREFIX, PENDING_PREFIX, readManifest, timeOf } from "./manifest.ts";
import { HOUR, keepSet } from "./retention.ts";

export interface PruneResult {
  kept: string[];
  removed: string[];
  blobsDeleted: number;
  blobsSkipped: boolean;
}

export async function prune(o: { objects: ObjectStore; now?: () => number; log?: (l: string) => void }): Promise<PruneResult> {
  const now = (o.now ?? Date.now)();
  const all = await listBackups(o.objects);
  const keep = keepSet(
    all.map((b) => b.time),
    now,
  );
  const kept: string[] = [];
  const removed: string[] = [];
  for (const b of all) {
    if (keep.has(b.time)) kept.push(b.id);
    else {
      await o.objects.delete(`${MANIFEST_PREFIX}${b.id}.json`);
      removed.push(b.id);
    }
  }

  let busy = false;
  for (const k of await o.objects.list(PENDING_PREFIX)) {
    const t = timeOf(k.slice(PENDING_PREFIX.length).replace(/\.json$/, ""));
    if (t !== undefined && now - t < HOUR) busy = true;
    else await o.objects.delete(k); // a backup that died long ago
  }

  let blobsDeleted = 0;
  if (!busy) {
    const used = new Set<string>();
    for (const id of kept) {
      // A kept backup that cannot be read: keep every blob rather than guess.
      const m = await readManifest(o.objects, id).catch(() => undefined);
      if (!m) return { kept, removed, blobsDeleted, blobsSkipped: true };
      for (const e of m.entries) used.add(e.sha256);
    }
    for (const k of await o.objects.list(BLOB_PREFIX)) {
      if (used.has(k.slice(k.lastIndexOf("/") + 1))) continue;
      await o.objects.delete(k);
      blobsDeleted++;
    }
  }
  if (removed.length || blobsDeleted) o.log?.(`[backup] pruned ${removed.length} backups and ${blobsDeleted} unused files; ${kept.length} backups kept`);
  return { kept, removed, blobsDeleted, blobsSkipped: busy };
}
