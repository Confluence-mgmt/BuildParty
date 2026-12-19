/** T-50: a stable provider voice per buddy (same hash as the browser side, voicePick.ts). */
export function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function voiceFor(voices: readonly string[], buddyKey: string): string {
  if (voices.length === 0) throw new Error("no voices");
  return voices[hashKey(buddyKey.trim().toLowerCase() || "buddy") % voices.length]!;
}
