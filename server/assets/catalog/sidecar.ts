// T-52c: the licence sidecar. Every file the T-52 catalog imports into a
// game gets `<file>.licence.json` next to it, in the spirit of REUSE's
// `<file>.license` files (fsfe.org) and SPDX file-level licence info, with
// one addition: the file's sha256, so the licence is bound to these exact
// bytes. A sidecar whose hash doesn't match its file is ignored by the
// publish check (and that is reported), so copying a CC0 sidecar next to a
// paid model does nothing.
import type { LicenceClass, SourceId } from "./types.ts";

export const SIDECAR_SUFFIX = ".licence.json";

export interface LicenceSidecar {
  version: 1;
  /** The file it describes, relative to the game folder. */
  file: string;
  sha256: string;
  class: Exclude<LicenceClass, "X">;
  /** SPDX id (CC0-1.0, CC-BY-4.0) or LicenseRef-*. */
  spdx: string;
  /** Catalog id, "<source>/<pack>/<name>". */
  id: string;
  source: SourceId;
  /** The page a person opens to see the asset or its pack. */
  sourceUrl: string;
  author: string;
  /** The credit line (required for class B). */
  credit: string;
  /** Other files the asset needs (a glTF's .bin, its textures), each bound by hash. */
  dependencies?: { file: string; sha256: string }[];
}

const HEX = /^[0-9a-f]{64}$/;
const s = (v: unknown, n = 400) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim().slice(0, n) : "");

/** Sidecar path of a file. */
export const sidecarOf = (file: string) => `${file}${SIDECAR_SUFFIX}`;

export function sidecarJson(sc: LicenceSidecar): string {
  return `${JSON.stringify(sc, null, 2)}\n`;
}

/** Parse a sidecar; undefined when it isn't one (bad JSON, missing fields, no hash). */
export function parseSidecar(text: string | undefined): LicenceSidecar | undefined {
  if (!text) return undefined;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!o || typeof o !== "object" || o.version !== 1) return undefined;
  const sha = s(o.sha256, 64).toLowerCase();
  const cls = o.class;
  if (!HEX.test(sha) || (cls !== "A" && cls !== "B" && cls !== "C")) return undefined;
  const deps = Array.isArray(o.dependencies)
    ? o.dependencies
        .map((d) => ({ file: s((d as { file?: unknown })?.file), sha256: s((d as { sha256?: unknown })?.sha256, 64).toLowerCase() }))
        .filter((d) => d.file && HEX.test(d.sha256))
    : undefined;
  return {
    version: 1,
    file: s(o.file),
    sha256: sha,
    class: cls,
    spdx: s(o.spdx, 80),
    id: s(o.id, 200),
    source: s(o.source, 40) as SourceId,
    sourceUrl: s(o.sourceUrl),
    author: s(o.author, 160),
    credit: s(o.credit),
    ...(deps ? { dependencies: deps } : {}),
  };
}
