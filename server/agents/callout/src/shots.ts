// Call-out screenshots on disk (T-21). The game sends a JPEG or PNG data URL;
// only real JPEG or PNG bytes (magic bytes and a decoded header) are kept, one file per call-out, served by the
// party server at `<urlBase>/<file>`. File names are the call-out's random id,
// so a link is only known to the party.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_SHOT_BYTES = 1_000_000;

export interface ShotStore {
  /** Saves a screenshot for call-out `id`; returns its URL and file path. Throws on a bad image. */
  save(id: string, dataUrl: string): { url: string; path: string };
}

/** JPEG starts FF D8 FF; PNG starts 89 50 4E 47 0D 0A 1A 0A. Magic bytes only: use imageInfo() to accept a file. */
export function imageKind(bytes: Uint8Array): "jpg" | "png" | undefined {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 8 && png.every((b, i) => bytes[i] === b)) return "png";
  return undefined;
}

/** Largest side we believe for a game screenshot. */
export const MAX_SHOT_SIDE = 16384;

export interface ImageInfo {
  kind: "jpg" | "png";
  width: number;
  height: number;
}

/**
 * The magic bytes plus a decoded header: a PNG's IHDR chunk (first, 13 bytes,
 * sane bit depth and colour type) or a JPEG's frame header (SOFn, found by
 * walking the marker segments before the scan). Width and height must be 1 to
 * MAX_SHOT_SIDE. Undefined for anything else (T-24c: a fake image is refused).
 */
export function imageInfo(bytes: Uint8Array): ImageInfo | undefined {
  const kind = imageKind(bytes);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sane = (w: number, h: number) => w >= 1 && h >= 1 && w <= MAX_SHOT_SIDE && h <= MAX_SHOT_SIDE;
  if (kind === "png") {
    if (b.length < 33 || b.readUInt32BE(8) !== 13 || b.toString("latin1", 12, 16) !== "IHDR") return undefined;
    const width = b.readUInt32BE(16);
    const height = b.readUInt32BE(20);
    const depth = b[24];
    const color = b[25];
    const depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
    if (!depths[color]?.includes(depth) || !sane(width, height)) return undefined;
    return { kind, width, height };
  }
  if (kind === "jpg") {
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return undefined;
      let m = b[i + 1];
      while (m === 0xff && i + 2 < b.length) m = b[++i + 1]; // fill bytes
      i += 2;
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue; // no length
      if (m === 0xd8 || m === 0xd9 || m === 0xda) return undefined; // a second start, the end or the scan before any frame
      if (i + 2 > b.length) return undefined;
      const len = b.readUInt16BE(i);
      if (len < 2 || i + len > b.length) return undefined;
      const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
      if (sof) {
        if (len < 8) return undefined;
        const height = b.readUInt16BE(i + 3);
        const width = b.readUInt16BE(i + 5);
        const comps = b[i + 7];
        if (len !== 8 + 3 * comps || comps < 1 || comps > 4 || !sane(width, height)) return undefined;
        return { kind, width, height };
      }
      i += len;
    }
  }
  return undefined;
}

/** Why a screenshot data URL is refused, or undefined when it is a real JPEG or PNG within the size cap. */
export function screenshotProblem(dataUrl: string): string | undefined {
  const m = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return "the screenshot is not a JPEG or PNG data URL";
  const bytes = Buffer.from(m[1], "base64");
  if (bytes.length > MAX_SHOT_BYTES) return "the screenshot is over 1 MB";
  if (!imageInfo(bytes)) return "the screenshot is not a real JPEG or PNG image";
  return undefined;
}

export class FileShotStore implements ShotStore {
  constructor(
    private dir: string,
    private urlBase: string,
  ) {}

  save(id: string, dataUrl: string): { url: string; path: string } {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("bad call-out id");
    const m = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) throw new Error("not a JPEG or PNG data URL");
    const bytes = Buffer.from(m[1], "base64");
    if (bytes.length > MAX_SHOT_BYTES) throw new Error("screenshot is over 1 MB");
    const kind = imageInfo(bytes)?.kind;
    if (!kind) throw new Error("the screenshot is not a JPEG or PNG");
    mkdirSync(this.dir, { recursive: true });
    const file = `${id}.${kind}`;
    const path = join(this.dir, file);
    writeFileSync(path, bytes);
    return { url: `${this.urlBase.replace(/\/+$/, "")}/${file}`, path };
  }
}
