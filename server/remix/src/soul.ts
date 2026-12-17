/** Reads the lines a remix needs from a GameSoul.md (T-06's format). Missing parts stay empty. */
export interface SoulLines {
  title?: string;
  pitch?: string;
  genre?: string;
  mechanics: string[];
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 300);

export function readSoul(md: string | undefined): SoulLines {
  const out: SoulLines = { mechanics: [] };
  if (!md) return out;
  const lines = md.split(/\r?\n/);
  let inMechanics = false;
  for (const line of lines) {
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !out.title) out.title = clean(h1[1]);
    const pitch = /^\*\*Pitch:\*\*\s*(.+)$/.exec(line);
    if (pitch && !out.pitch) out.pitch = clean(pitch[1]);
    const genre = /^[-*]\s+\*\*Genre:\*\*\s*(.+)$/.exec(line);
    if (genre && !out.genre) out.genre = clean(genre[1]);
    if (/^##\s/.test(line)) inMechanics = /^##\s+Mechanics/i.test(line);
    else if (inMechanics) {
      const m = /^\s*(?:\d+[.)]|[-*])\s+(.+)$/.exec(line);
      if (m && out.mechanics.length < 3) out.mechanics.push(clean(m[1]));
    }
  }
  return out;
}
