// Call-out screenshots on disk (T-21). The game sends a JPEG or PNG data URL;
// only real JPEG or PNG bytes are kept, one file per call-out, served by the
// party server at `<urlBase>/<file>`. File names are the call-out's random id,
// so a link is only known to the party.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_SHOT_BYTES = 1_000_000;

export interface ShotStore {
  /** Saves a screenshot for call-out `id`; returns its URL and file path. Throws on a bad image. */
  save(id: string, dataUrl: string): { url: string; path: string };
}

/** JPEG starts FF D8 FF; PNG starts 89 50 4E 47 0D 0A 1A 0A. */
export function imageKind(bytes: Uint8Array): "jpg" | "png" | undefined {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 8 && png.every((b, i) => bytes[i] === b)) return "png";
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
    const kind = imageKind(bytes);
    if (!kind) throw new Error("the screenshot is not a JPEG or PNG");
    mkdirSync(this.dir, { recursive: true });
    const file = `${id}.${kind}`;
    const path = join(this.dir, file);
    writeFileSync(path, bytes);
    return { url: `${this.urlBase.replace(/\/+$/, "")}/${file}`, path };
  }
}
