import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldStore } from "../src/store.ts";
import { makeSave, type SaveReason } from "../src/save.ts";

export function tempStore(opts: { keep?: number; now?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bp-worlds-"));
  const store = new WorldStore({ dataDir: dir, ...opts });
  return {
    dir,
    store,
    done() {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let fileSeq = 0;
/** Writes a save file into the world's live/out/ as the game would. */
export function gameWrites(store: WorldStore, worldId: string, state: Record<string, unknown>, o: { stateVersion?: number; gameVersion?: string; reason?: SaveReason; savedAt?: number } = {}): string {
  const out = store.outDir(worldId);
  mkdirSync(out, { recursive: true });
  fileSeq += 1;
  const name = `save-${Date.now()}-${fileSeq}.json`;
  writeFileSync(join(out, name), makeSave(state, o));
  return name;
}

/** A tiny valid PNG header (store only checks magic and size). */
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
