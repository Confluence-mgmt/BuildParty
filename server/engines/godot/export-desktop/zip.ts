/**
 * T-45: a small ZIP writer for desktop builds. Node has no zip, and the
 * Linux executable and the macOS app's binary must keep their exec bit
 * (Unix mode in the external attributes, "made by" Unix), which a download
 * from the gallery and the SteamPipe content both rely on.
 *
 * Deflate runs on libuv's thread pool (zlib's async API) so a 200 MB build
 * does not stall the party server. Entries over 4 GiB are refused (no
 * ZIP64): a Godot desktop build is a few hundred MB.
 */
import { createWriteStream, lstatSync, openSync, readdirSync, type WriteStream } from "node:fs";
import { join, relative, sep } from "node:path";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

const deflate = promisify(deflateRaw);
const MAX = 0xffff_fffe;

export interface ZipEntryInfo {
  /** Path inside the zip, with `/`. */
  path: string;
  bytes: number;
  /** Unix mode bits (0o755 or 0o644; folders end with `/` and are 0o755). */
  mode: number;
}

/** Files and folders under `root`, sorted, as zip paths. Symlinks are refused (a build has none). */
export function zipEntries(root: string): { abs: string; info: ZipEntryInfo; dir: boolean }[] {
  const out: { abs: string; info: ZipEntryInfo; dir: boolean }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = lstatSync(abs);
      const rel = relative(root, abs).split(sep).join("/");
      if (st.isSymbolicLink()) throw new Error(`zip: ${rel} is a link`);
      if (st.isDirectory()) {
        out.push({ abs, info: { path: `${rel}/`, bytes: 0, mode: 0o755 }, dir: true });
        walk(abs);
      } else if (st.isFile()) {
        if (st.size > MAX) throw new Error(`zip: ${rel} is over 4 GiB`);
        out.push({ abs, info: { path: rel, bytes: st.size, mode: st.mode & 0o111 ? 0o755 : 0o644 }, dir: false });
      }
    }
  };
  walk(root);
  return out;
}

/** DOS date and time for the entries: a fixed 2026-01-01 00:00, so the same build gives the same zip. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function write(ws: WriteStream, b: Buffer): Promise<void> {
  return new Promise((ok, bad) => {
    ws.write(b, (e) => (e ? bad(e) : ok()));
  });
}

/** Writes every file under `root` into `outFile`; returns the entries. */
export async function writeZip(root: string, outFile: string): Promise<ZipEntryInfo[]> {
  const entries = zipEntries(root);
  // Opened here (not by the stream) so an existing file is a thrown EEXIST, never an unhandled stream error.
  const ws = createWriteStream("", { fd: openSync(outFile, "wx") });
  let failed: Error | undefined;
  ws.on("error", (e) => (failed = e));
  const central: Buffer[] = [];
  let offset = 0;
  try {
    for (const e of entries) {
      const name = Buffer.from(e.info.path, "utf8");
      const raw = e.dir ? Buffer.alloc(0) : await readFile(e.abs);
      const crc = e.dir ? 0 : crc32(raw);
      const packed = e.dir ? raw : await deflate(raw, { level: 6 });
      const method = e.dir ? 0 : 8;
      if (packed.length > MAX || offset > MAX) throw new Error("zip: over 4 GiB (no ZIP64)");
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4); // version needed
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(DOS_TIME, 10);
      local.writeUInt16LE(DOS_DATE, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(packed.length, 18);
      local.writeUInt32LE(raw.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);
      await write(ws, local);
      await write(ws, name);
      if (packed.length) await write(ws, packed);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, spec 2.0
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(method, 10);
      c.writeUInt16LE(DOS_TIME, 12);
      c.writeUInt16LE(DOS_DATE, 14);
      c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(packed.length, 20);
      c.writeUInt32LE(raw.length, 24);
      c.writeUInt16LE(name.length, 28);
      c.writeUInt16LE(0, 30); // extra
      c.writeUInt16LE(0, 32); // comment
      c.writeUInt16LE(0, 34); // disk
      c.writeUInt16LE(0, 36); // internal attrs
      const type = e.dir ? 0o040000 : 0o100000;
      c.writeUInt32LE((((type | e.info.mode) << 16) | (e.dir ? 0x10 : 0)) >>> 0, 38);
      c.writeUInt32LE(offset, 42);
      central.push(c, name);
      offset += local.length + name.length + packed.length;
    }
    const cd = Buffer.concat(central);
    if (entries.length > 0xffff || offset > MAX) throw new Error("zip: too many entries or too big (no ZIP64)");
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    await write(ws, cd);
    await write(ws, end);
  } finally {
    await new Promise<void>((ok) => ws.end(ok));
  }
  if (failed) throw failed;
  return entries.map((e) => e.info);
}
