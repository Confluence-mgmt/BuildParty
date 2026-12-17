// Small text helpers: lengths that fit the protocol, plain one-liners.
import { findIp, oneLine } from "../../../flow/src/guard.ts";

/** Trim to at most n characters, on a word boundary when possible, with an ellipsis. */
export function clip(s: string, n: number): string {
  const t = oneLine(s);
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > n / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/** Card title (protocol: 1 to 200 chars) and one line (1 to 280 chars). */
export const TITLE_MAX = 200;
export const LINE_MAX = 280;

/** A model or member text we may put on a Director card: not empty, no named IP. */
export function cardSafe(s: unknown, max: number): string | null {
  if (typeof s !== "string") return null;
  const t = oneLine(s);
  if (!t || findIp(t)) return null;
  return clip(t, max);
}

/** "Ana", "Ana and Bo", "Ana, Bo and Cy". */
export function names(list: string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

export function lowerFirst(s: string): string {
  return s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}
