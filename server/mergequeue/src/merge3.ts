/**
 * Line-based three-way merge, for the Director's "merge them when
 * compatible". Two edits of the same file merge cleanly when they change
 * separate, non-touching line ranges of the common base (or make the same
 * change). Anything else is a conflict and goes to the owners. Conservative
 * on purpose: edits on adjacent lines conflict, as in git.
 */

/** One replaced range of the base: lines [start, end) become `lines`. */
export interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

/** Larger files are never auto-merged (the LCS table is n*m). */
export const MAX_MERGE_LINES = 4000;

function splitLines(s: string): string[] {
  return s.length === 0 ? [] : s.split(/(?<=\n)/);
}

/** Hunks that turn `base` into `other` (longest common subsequence of lines). */
export function hunks(base: string[], other: string[]): Hunk[] {
  const n = base.length;
  const m = other.length;
  // lcs[i][j] = LCS length of base[i..] and other[j..]
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = base[i] === other[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  let cur: Hunk | undefined;
  const flush = () => {
    if (cur) out.push(cur);
    cur = undefined;
  };
  while (i < n || j < m) {
    if (i < n && j < m && base[i] === other[j]) {
      flush();
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
      cur ??= { start: i, end: i, lines: [] };
      cur.lines.push(other[j]!);
      j++;
    } else {
      cur ??= { start: i, end: i, lines: [] };
      cur.end = i + 1;
      i++;
    }
  }
  flush();
  return out;
}

function same(a: Hunk, b: Hunk): boolean {
  return a.start === b.start && a.end === b.end && a.lines.length === b.lines.length && a.lines.every((l, k) => l === b.lines[k]);
}

/** Do two hunks touch the same or adjacent base lines? */
function clash(a: Hunk, b: Hunk): boolean {
  return a.start <= b.end && b.start <= a.end;
}

export type Merge3 = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Merge `a` and `b`, two edits of `base`. null means the file does not exist
 * on that side: only identical results (or one side unchanged) merge then.
 */
export function merge3(base: string | null, a: string | null, b: string | null): Merge3 {
  if (a === b) return a === null ? { ok: false, reason: "both sides deleted the file" } : { ok: true, text: a };
  if (a === base && b !== null) return { ok: true, text: b };
  if (b === base && a !== null) return { ok: true, text: a };
  if (base === null || a === null || b === null) return { ok: false, reason: "one side added or deleted the file, the other changed it" };
  const L = splitLines(base);
  const A = splitLines(a);
  const B = splitLines(b);
  if (Math.max(L.length, A.length, B.length) > MAX_MERGE_LINES) return { ok: false, reason: `file over ${MAX_MERGE_LINES} lines` };
  const ha = hunks(L, A);
  const hb = hunks(L, B);
  const all: Hunk[] = [];
  for (const h of ha) {
    const twin = hb.find((x) => same(x, h));
    const other = hb.find((x) => x !== twin && clash(x, h));
    if (other) return { ok: false, reason: `both edit lines ${h.start + 1}-${Math.max(h.end, other.end)}` };
    all.push(h);
  }
  for (const h of hb) if (!ha.some((x) => same(x, h))) all.push(h);
  all.sort((x, y) => x.start - y.start || x.end - y.end);
  const out: string[] = [];
  let pos = 0;
  for (const h of all) {
    out.push(...L.slice(pos, h.start), ...h.lines);
    pos = h.end;
  }
  out.push(...L.slice(pos));
  return { ok: true, text: out.join("") };
}
