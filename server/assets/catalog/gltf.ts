// Small glTF readers for the catalog: triangle count (the card's poly count)
// and the external files a .gltf needs (buffers and images by uri).
const GLB_MAGIC = 0x46546c67;

type Json = {
  meshes?: { primitives?: { indices?: number; attributes?: Record<string, number>; mode?: number }[] }[];
  accessors?: { count: number }[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
};

/** The JSON part of a .glb or .gltf file; undefined when it is not glTF. */
export function gltfJson(bytes: Buffer): Json | undefined {
  try {
    if (bytes.length >= 20 && bytes.readUInt32LE(0) === GLB_MAGIC) {
      const len = bytes.readUInt32LE(12);
      return JSON.parse(bytes.subarray(20, 20 + len).toString("utf8")) as Json;
    }
    return JSON.parse(bytes.toString("utf8")) as Json;
  } catch {
    return undefined;
  }
}

/** Triangles over every mesh primitive (triangle lists; other modes count 0). */
export function triangles(j: Json): number {
  let n = 0;
  for (const m of j.meshes ?? [])
    for (const p of m.primitives ?? []) {
      if (p.mode !== undefined && p.mode !== 4) continue;
      const acc = p.indices !== undefined ? j.accessors?.[p.indices] : j.accessors?.[p.attributes?.POSITION ?? -1];
      n += Math.floor((acc?.count ?? 0) / 3);
    }
  return n;
}

/** Relative uris a .gltf loads (data: uris are inside the file already). */
export function externalUris(j: Json): string[] {
  const out = [...(j.buffers ?? []), ...(j.images ?? [])].map((b) => b.uri).filter((u): u is string => !!u && !u.startsWith("data:") && !/^[a-z]+:\/\//i.test(u));
  return [...new Set(out.map((u) => decodeURIComponent(u)))];
}
