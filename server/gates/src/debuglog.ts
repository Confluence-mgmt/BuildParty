// The debugger loop's memory: docs/debug-log.md (OpenGame protocol, decision
// 0003). On a rejected change the worker gets the gate's reasons plus every
// entry whose signature matches the failure; when a later attempt passes, the
// fix is appended (or the matching entry's count bumped).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../../harness/src/checks.ts";
import type { GateName } from "./types.ts";

export const DEBUG_LOG = join(REPO_ROOT, "docs/debug-log.md");

export interface DebugEntry {
  id: string;
  kind: string;
  stage: string;
  /** A regular expression matched against the failure text. */
  signature: string;
  cause: string;
  fix: string;
  verifiedBy: string;
  count: number;
  projects: string[];
}

/** Protocol stages each gate covers (decision 0003 names import, check, run, export, playtest). */
const STAGES: Record<GateName, string[]> = {
  build: ["build", "import", "check", "export", "test"],
  playtest: ["playtest", "run"],
  reviewer: ["reviewer", "review"],
  merge: ["merge"],
};

const COLUMNS = 9;

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (body[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += body[i];
  }
  cells.push(cur.trim());
  return cells;
}

const untick = (s: string) => s.replace(/^`+|`+$/g, "");
const cell = (s: string) => s.replace(/\n/g, " ").replace(/\|/g, "\\|").trim();

function rowOf(e: DebugEntry): string {
  return `| ${[e.id, e.kind, e.stage, `\`${e.signature}\``, e.cause, e.fix, e.verifiedBy, String(e.count), e.projects.join(", ")].map(cell).join(" | ")} |`;
}

/** Entries table rows of the log (the "## Entries" section only). */
export function parseDebugLog(text: string): DebugEntry[] {
  const entries: DebugEntry[] = [];
  const section = text.split(/^## /m).find((s) => s.startsWith("Entries")) ?? "";
  for (const line of section.split("\n")) {
    if (!line.startsWith("|") || /^\|\s*-/.test(line) || /^\|\s*Id\s*\|/.test(line)) continue;
    const c = splitRow(line);
    if (c.length < COLUMNS) continue;
    entries.push({
      id: c[0],
      kind: c[1],
      stage: untick(c[2]),
      signature: untick(c[3]),
      cause: c[4],
      fix: c[5],
      verifiedBy: c[6],
      count: Number(c[7]) || 1,
      projects: c[8].split(",").map((s) => s.trim()).filter(Boolean),
    });
  }
  return entries;
}

function regex(sig: string): RegExp {
  try {
    return new RegExp(sig, "i");
  } catch {
    return new RegExp(sig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
}

/** Entries for this gate whose signature matches the failure text. */
export function matchEntries(entries: DebugEntry[], gate: GateName, text: string): DebugEntry[] {
  const stages = STAGES[gate];
  return entries.filter((e) => stages.includes(e.stage.toLowerCase()) && regex(e.signature).test(text));
}

export function readEntries(file = DEBUG_LOG): DebugEntry[] {
  return existsSync(file) ? parseDebugLog(readFileSync(file, "utf8")) : [];
}

/** A reusable signature from a failure: the first error line, with paths, numbers and quoted text made generic. */
export function signatureOf(text: string): string {
  const line =
    text.split("\n").map((l) => l.trim()).find((l) => /(SCRIPT ERROR|Parse Error|ERROR:|crashed|can't move|stopped responding)/i.test(l)) ??
    text.split("\n").map((l) => l.trim()).find(Boolean) ??
    "unknown failure";
  const esc = line
    .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/, "")
    .slice(0, 160)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return esc
    .replace(/res:\/\/\S+/g, "res://\\S+")
    .replace(/"[^"]*"/g, '".*"')
    .replace(/\d+(\\\.\d+)?/g, "\\d+")
    .replace(/(\\d\+)+/g, "\\d+")
    .slice(0, 120);
}

/**
 * Append a verified fix, or bump the count (and add the project) of the entry
 * with the same signature. Returns the entry as written.
 */
export function appendEntry(e: Omit<DebugEntry, "id" | "count"> & { count?: number }, file = DEBUG_LOG): DebugEntry {
  const text = readFileSync(file, "utf8");
  const entries = parseDebugLog(text);
  const same = entries.find((x) => x.signature === e.signature && x.stage === e.stage);
  const lines = text.split("\n");
  if (same) {
    const updated = { ...same, count: same.count + 1, projects: [...new Set([...same.projects, ...e.projects])] };
    const i = lines.findIndex((l) => l.startsWith(`| ${same.id} |`));
    if (i >= 0) lines[i] = rowOf(updated);
    writeFileSync(file, lines.join("\n"));
    return updated;
  }
  const next = Math.max(0, ...entries.map((x) => Number(x.id.replace(/\D/g, "")) || 0)) + 1;
  const entry: DebugEntry = { ...e, id: `D-${String(next).padStart(3, "0")}`, count: e.count ?? 1 };
  // Insert after the last row of the Entries table.
  const head = lines.findIndex((l) => /^##\s+Entries/.test(l));
  if (head < 0) throw new Error(`${file} has no "## Entries" section`);
  let at = head + 1;
  while (at < lines.length && !lines[at].startsWith("|")) at++;
  while (at < lines.length && lines[at].startsWith("|")) at++;
  lines.splice(at, 0, rowOf(entry));
  writeFileSync(file, lines.join("\n"));
  return entry;
}

/** The entries as a short block for a worker's feedback. */
export function formatEntries(entries: DebugEntry[]): string {
  if (!entries.length) return "";
  return [
    "Known fixes from docs/debug-log.md that match this failure (try these first):",
    ...entries.map((e) => `- ${e.id} (${e.stage}, seen ${e.count}x): cause: ${e.cause} Fix: ${e.fix}`),
  ].join("\n");
}
