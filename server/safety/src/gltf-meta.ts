// T-52c: a small, strict glTF 2.0 / GLB reader for the licence check. It
// reads only what says who made a model and under which licence:
//
// - asset.copyright, asset.generator (glTF 2.0 spec, "asset" object);
// - asset.extras title, author, license, source (the Sketchfab export
//   convention, also used by Blender's glTF exporter custom properties);
// - the KHR_xmp_json_ld packet the asset points at (dc:rights, dc:creator,
//   dc:title, xmpRights:UsageTerms, xmpRights:WebStatement, cc:license).
//
// It also lists the pictures a GLB carries inside its binary chunk, so the
// content check can look at them. Bad bytes never throw: they come back as
// { ok: false, reason } and the check refuses the file.
const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
/** A JSON chunk bigger than this is not a model we read (real ones are kilobytes). */
const MAX_JSON = 8 * 1024 * 1024;

export interface ModelMeta {
  copyright: string;
  generator: string;
  title: string;
  author: string;
  /** Licence words, from extras.license, then XMP rights; copyright stays separate. */
  license: string;
  source: string;
}

export interface EmbeddedImage {
  /** "image 0", "image 1"... in the file's own order. */
  name: string;
  bytes: Buffer;
}

export type ReadResult =
  | { ok: true; meta: ModelMeta; json: GltfJson; images: EmbeddedImage[]; uris: string[] }
  | { ok: false; reason: string };

interface GltfJson {
  asset?: { version?: unknown; copyright?: unknown; generator?: unknown; extras?: unknown; extensions?: { KHR_xmp_json_ld?: { packet?: unknown } } };
  extensions?: { KHR_xmp_json_ld?: { packets?: unknown } };
  buffers?: { uri?: unknown; byteLength?: unknown }[];
  bufferViews?: { buffer?: unknown; byteOffset?: unknown; byteLength?: unknown }[];
  images?: { uri?: unknown; bufferView?: unknown; mimeType?: unknown }[];
}

const clip = (v: unknown, n = 300): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n) : "");

/** Every string inside an XMP value (plain, rdf:Alt / rdf:Seq / {"@value"} lists), joined. */
function xmpText(v: unknown, depth = 0): string {
  if (depth > 4 || v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => xmpText(x, depth + 1)).filter(Boolean).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("@value" in o) return xmpText(o["@value"], depth + 1);
    if ("@id" in o && typeof o["@id"] === "string") return o["@id"];
    return Object.entries(o)
      .filter(([k]) => k !== "@type" && k !== "@context")
      .map(([, x]) => xmpText(x, depth + 1))
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function meta(j: GltfJson): ModelMeta {
  const a = j.asset ?? {};
  const ex = a.extras && typeof a.extras === "object" && !Array.isArray(a.extras) ? (a.extras as Record<string, unknown>) : {};
  let xmp: Record<string, unknown> = {};
  const idx = a.extensions?.KHR_xmp_json_ld?.packet;
  const packets = j.extensions?.KHR_xmp_json_ld?.packets;
  if (typeof idx === "number" && Array.isArray(packets) && packets[idx] && typeof packets[idx] === "object") xmp = packets[idx] as Record<string, unknown>;
  const x = (k: string) => clip(xmpText(xmp[k]));
  return {
    copyright: clip(a.copyright),
    generator: clip(a.generator, 120),
    title: clip(ex.title, 120) || x("dc:title").slice(0, 120),
    author: clip(ex.author, 160) || x("dc:creator").slice(0, 160),
    license: clip(ex.license) || [x("xmpRights:UsageTerms"), x("dc:rights"), x("cc:license"), x("xmpRights:WebStatement")].filter(Boolean).join(" · ").slice(0, 300),
    source: clip(ex.source, 300) || x("xmpRights:WebStatement"),
  };
}

const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);

/** Pictures stored in the GLB's binary chunk (bufferView images of buffer 0). */
function embedded(j: GltfJson, bin: Buffer | undefined): EmbeddedImage[] {
  if (!bin) return [];
  const out: EmbeddedImage[] = [];
  (Array.isArray(j.images) ? j.images : []).forEach((im, n) => {
    const v = int(im?.bufferView);
    const view = v === undefined || !Array.isArray(j.bufferViews) ? undefined : j.bufferViews[v];
    if (!view || (int(view.buffer) ?? -1) !== 0) return;
    const off = int(view.byteOffset) ?? 0;
    const len = int(view.byteLength);
    if (len === undefined || off + len > bin.length) return;
    out.push({ name: `image ${n}`, bytes: bin.subarray(off, off + len) });
  });
  return out;
}

/** Relative files a .gltf loads (buffers and images by uri; data: uris are inside the file). */
function externalUris(j: GltfJson): string[] {
  const all = [...(Array.isArray(j.buffers) ? j.buffers : []), ...(Array.isArray(j.images) ? j.images : [])].map((b) => (typeof b?.uri === "string" ? b.uri : ""));
  const out = all.filter((u) => u && !u.startsWith("data:") && !/^[a-z][a-z0-9+.-]*:/i.test(u));
  return [...new Set(out.map((u) => {
    try {
      return decodeURIComponent(u);
    } catch {
      return u;
    }
  }))];
}

function fromJson(text: string): { j: GltfJson } | { reason: string } {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { reason: "its glTF JSON can't be read" };
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return { reason: "its glTF JSON is not an object" };
  const a = (j as GltfJson).asset;
  if (!a || typeof a !== "object" || String(a.version ?? "").split(".")[0] !== "2") return { reason: "it is not glTF 2.0 (no asset.version 2.x)" };
  return { j: j as GltfJson };
}

/** Read a .glb or .gltf file (decided by the bytes: a GLB starts with "glTF"). */
export function readModel(b: Buffer): ReadResult {
  if (b.length >= 4 && b.readUInt32LE(0) === GLB_MAGIC) {
    if (b.length < 20) return { ok: false, reason: "its GLB header is cut short" };
    if (b.readUInt32LE(4) !== 2) return { ok: false, reason: `it is GLB version ${b.readUInt32LE(4)}, not 2` };
    if (b.readUInt32LE(8) !== b.length) return { ok: false, reason: "its GLB header says a different length than the file has (truncated or padded)" };
    const jsonLen = b.readUInt32LE(12);
    if (b.readUInt32LE(16) !== CHUNK_JSON) return { ok: false, reason: "its first GLB chunk is not JSON" };
    if (jsonLen === 0 || jsonLen > MAX_JSON || 20 + jsonLen > b.length) return { ok: false, reason: "its GLB JSON chunk is truncated" };
    const r = fromJson(b.subarray(20, 20 + jsonLen).toString("utf8"));
    if ("reason" in r) return { ok: false, reason: r.reason };
    let bin: Buffer | undefined;
    const at = 20 + jsonLen + ((4 - (jsonLen % 4)) % 4);
    if (at + 8 <= b.length) {
      const binLen = b.readUInt32LE(at);
      if (b.readUInt32LE(at + 4) === CHUNK_BIN) {
        if (at + 8 + binLen > b.length) return { ok: false, reason: "its GLB binary chunk is truncated" };
        bin = b.subarray(at + 8, at + 8 + binLen);
      }
    }
    return { ok: true, meta: meta(r.j), json: r.j, images: embedded(r.j, bin), uris: externalUris(r.j) };
  }
  if (b.includes(0)) return { ok: false, reason: "it is neither a GLB file nor glTF JSON" };
  const r = fromJson(b.toString("utf8"));
  if ("reason" in r) return { ok: false, reason: r.reason };
  return { ok: true, meta: meta(r.j), json: r.j, images: dataImages(r.j), uris: externalUris(r.j) };
}

/** Pictures a .gltf carries inline as data: uris (base64). */
function dataImages(j: GltfJson): EmbeddedImage[] {
  const out: EmbeddedImage[] = [];
  (Array.isArray(j.images) ? j.images : []).forEach((im, n) => {
    const m = typeof im?.uri === "string" ? /^data:([^;,]*)(;base64)?,(.*)$/s.exec(im.uri) : null;
    if (!m) return;
    try {
      out.push({ name: `image ${n}`, bytes: m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!), "latin1") });
    } catch {
      // A broken data: uri: an empty picture, which the content check refuses as unreadable.
      out.push({ name: `image ${n}`, bytes: Buffer.alloc(0) });
    }
  });
  return out;
}
