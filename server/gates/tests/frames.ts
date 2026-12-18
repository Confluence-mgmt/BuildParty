// Test frames for T-54c: tiny RGB PNGs made of colour bands, so palette and
// blank checks run on real PNG bytes (read back by src/png.ts) with no Godot.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import type { Pixels, Rgb } from "../src/png.ts";

export function rgb(hex: string): Rgb {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A frame of horizontal bands: [colour, share of the height]. */
export function bands(spec: [string, number][], width = 64, height = 48): Pixels {
  const px = new Uint8Array(width * height * 3);
  const total = spec.reduce((s, [, w]) => s + w, 0);
  let y = 0;
  spec.forEach(([c, w], i) => {
    const rows = i === spec.length - 1 ? height - y : Math.round((w / total) * height);
    const [r, g, b] = rgb(c);
    for (let yy = y; yy < Math.min(height, y + rows); yy++) {
      for (let x = 0; x < width; x++) px.set([r, g, b], (yy * width + x) * 3);
    }
    y += rows;
  });
  return { width, height, rgb: px };
}

let crcTable: Uint32Array | undefined;
function crc32(buf: Buffer): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(kind: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const kb = Buffer.from(kind, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([kb, body])));
  return Buffer.concat([len, kb, body, crc]);
}

/** 8-bit RGB PNG, filter 0 on every row. */
export function encodePng(px: Pixels): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(px.width, 0);
  ihdr.writeUInt32BE(px.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((px.width * 3 + 1) * px.height);
  for (let y = 0; y < px.height; y++) {
    raw[y * (px.width * 3 + 1)] = 0;
    Buffer.from(px.rgb.buffer, px.rgb.byteOffset + y * px.width * 3, px.width * 3).copy(raw, y * (px.width * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function writeFrame(file: string, px: Pixels): string {
  writeFileSync(file, encodePng(px));
  return file;
}
