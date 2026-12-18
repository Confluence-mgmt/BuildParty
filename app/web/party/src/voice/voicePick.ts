/**
 * T-50: a stable voice per buddy. The same buddy name gets the same voice,
 * pitch and rate on every device that has the same voices, and different
 * buddies in a party usually sound different.
 */

/** FNV-1a, 32 bit: small, stable, no dependencies. */
export function hashKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI?: string;
  localService?: boolean;
}

export interface VoiceStyle<V extends VoiceLike = VoiceLike> {
  voice?: V;
  /** 0.85 to 1.15: a little variety even when the browser has one voice. */
  pitch: number;
  /** 0.95 to 1.1 */
  rate: number;
}

/**
 * Picks from the voices for the page's language (falls back to English, then
 * to any voice). Voices are sorted by name first, because browsers list them
 * in different orders between loads.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], key: string, lang = "en"): VoiceStyle<V> {
  const h = hashKey(key.trim().toLowerCase() || "buddy");
  const prefix = lang.toLowerCase().split(/[-_]/)[0] ?? "en";
  const byLang = (p: string) => voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(p));
  let pool = byLang(prefix);
  if (pool.length === 0) pool = byLang("en");
  if (pool.length === 0) pool = [...voices];
  pool = [...pool].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const voice = pool.length > 0 ? pool[h % pool.length] : undefined;
  const pitch = 0.85 + ((h >>> 8) % 31) / 100;
  const rate = 0.95 + ((h >>> 16) % 16) / 100;
  return { voice, pitch: round(pitch), rate: round(rate) };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Splits a reply into sentences of at most `max` characters (long utterances get cut off in Chrome). */
export function chunkForSpeech(text: string, max = 200): string[] {
  const clean = text.replace(/[*_`#>]+/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?…]+[.!?…]*\s*/g) ?? [clean];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      out.push(cur.trim());
      cur = "";
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max).trim());
    } else cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}
