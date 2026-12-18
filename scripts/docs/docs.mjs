#!/usr/bin/env node
// T-49b docs tool: conflict-free indexes and a generated PROGRESS.md.
// No dependencies. Usage: node scripts/docs/docs.mjs <cmd> [--root DIR]
//   check         fail on an unsorted or incomplete index, a broken index link,
//                 a misnamed progress file, or a PROGRESS.md the generator
//                 would not produce; print the fix command
//   gen-progress  rebuild docs/PROGRESS.md from docs/progress/ (scripts/gen-progress)
//   sort          sort the indexes, drop duplicate lines, add missing lines
//   fix           sort + gen-progress (make docs-fix)
// See docs/features/docs-process.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIX = "make docs-fix";

// The two indexes: which folder they list, and how a file name sorts.
const INDEXES = [
  { readme: "docs/tasks/README.md", dir: "docs/tasks", pattern: /^(?:T|(?<ui>UI))-(?<n>\d+)(?<s>[a-z]*)/i },
  { readme: "docs/decisions/README.md", dir: "docs/decisions", pattern: /^(?<n>\d+)(?<s>[a-z]*)/i },
];
const PROGRESS = "docs/PROGRESS.md";
const PROGRESS_DIR = "docs/progress";
const OPEN_ITEMS = "open-items.md";
// T-xx tasks, then the M6 UI tasks (UI-xx) after every T task.
const TASK_FILE = /^(?:T|(?<ui>UI))-(?<n>\d+)(?<s>[a-z]*)\.md$/i;
const UI_OFFSET = 1_000_000;
const ENTRY = /^- \[[^\]]*\]\(([^)\s#]+)[^)]*\)/;

function keyOf(name, pattern) {
  const m = name.match(pattern);
  if (!m) return [Number.MAX_SAFE_INTEGER, "", name];
  const g = m.groups ?? {};
  return [Number(g.n) + (g.ui ? UI_OFFSET : 0), (g.s ?? "").toLowerCase(), name];
}

function compareKeys(a, b) {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  return a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0;
}

function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function exists(root, rel) {
  return fs.existsSync(path.join(root, rel));
}

function mdFiles(root, dir) {
  if (!exists(root, dir)) return [];
  return fs.readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort();
}

function title(root, rel) {
  const m = read(root, rel).match(/^# (.+)$/m);
  return m ? m[1].trim() : path.basename(rel, ".md");
}

// Index lines come in runs of consecutive "- [name](target)" lines.
function runs(lines) {
  const out = [];
  let cur = null;
  lines.forEach((line, i) => {
    const m = line.match(ENTRY);
    if (m) {
      if (!cur) out.push((cur = []));
      cur.push({ i, line, target: m[1] });
    } else {
      cur = null;
    }
  });
  return out;
}

function checkIndex(root, idx, errors) {
  if (!exists(root, idx.readme)) {
    errors.push(`${idx.readme}: missing`);
    return;
  }
  const lines = read(root, idx.readme).split("\n");
  const seen = new Set();
  const all = runs(lines);
  if (all.length > 1) {
    errors.push(`${idx.readme}:${all[1][0].i + 1}: the index is split by a non-index line; keep every line in one list`);
  }
  // Order is checked across every index line in the file, not only within a run.
  const entries = all.flat();
  for (let k = 1; k < entries.length; k++) {
    const a = keyOf(entries[k - 1].target, idx.pattern);
    const b = keyOf(entries[k].target, idx.pattern);
    if (compareKeys(a, b) > 0) {
      errors.push(`${idx.readme}:${entries[k].i + 1}: out of order: ${entries[k].target} must come before ${entries[k - 1].target}`);
    }
  }
  {
    const run = entries;
    for (const e of run) {
      if (seen.has(e.target)) errors.push(`${idx.readme}:${e.i + 1}: duplicate line for ${e.target}`);
      seen.add(e.target);
      if (!exists(root, path.posix.join(idx.dir, e.target))) {
        errors.push(`${idx.readme}:${e.i + 1}: links ${e.target}, which does not exist (remove the line or restore the file)`);
      }
    }
  }
  for (const f of mdFiles(root, idx.dir)) {
    if (!seen.has(f)) errors.push(`${idx.dir}/${f}: not linked from ${idx.readme}`);
  }
}

function sortIndex(root, idx) {
  if (!exists(root, idx.readme)) return;
  const lines = read(root, idx.readme).split("\n");
  const all = runs(lines);
  if (all.length === 0) return;
  const listed = new Set(all.flat().map((e) => e.target));
  const missing = mdFiles(root, idx.dir)
    .filter((f) => !listed.has(f))
    .map((f) => ({ line: `- [${f}](${f}): ${title(root, path.posix.join(idx.dir, f))}`, target: f }));
  // Every index line ends up in one sorted list where the first run was.
  const seen = new Set();
  const sorted = [...all.flat(), ...missing]
    .filter((e) => (seen.has(e.target) ? false : seen.add(e.target)))
    .sort((a, b) => compareKeys(keyOf(a.target, idx.pattern), keyOf(b.target, idx.pattern)));
  const replace = new Map();
  all.forEach((run, n) => {
    replace.set(run[0].i, { end: run[run.length - 1].i, lines: n === 0 ? sorted.map((e) => e.line) : [] });
  });
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const r = replace.get(i);
    if (r) {
      out.push(...r.lines);
      i = r.end;
    } else {
      out.push(lines[i]);
    }
  }
  const text = out.join("\n");
  if (text !== lines.join("\n")) fs.writeFileSync(path.join(root, idx.readme), text);
}

// Progress files: docs/progress/T-xx.md in task-number order, then open-items.md.
function progressFiles(root, errors = []) {
  const files = mdFiles(root, PROGRESS_DIR);
  const tasks = [];
  let open = false;
  for (const f of files) {
    if (f === OPEN_ITEMS) open = true;
    else if (TASK_FILE.test(f)) tasks.push(f);
    else errors.push(`${PROGRESS_DIR}/${f}: progress files are named T-xx.md or UI-xx.md (your task id) or ${OPEN_ITEMS}`);
  }
  tasks.sort((a, b) => compareKeys(keyOf(a, TASK_FILE), keyOf(b, TASK_FILE)));
  return open ? [...tasks, OPEN_ITEMS] : tasks;
}

// Links in docs/progress/*.md are relative to docs/progress/; PROGRESS.md sits in docs/.
// Code (fenced blocks and inline spans) is left as written.
function rewriteTargets(text) {
  return text.replace(/\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, target, title = "") => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("/")) return all;
    const [p, ...frag] = target.split("#");
    const moved = path.posix.normalize(path.posix.join("progress", p));
    return `](${[moved, ...frag].join("#")}${title})`;
  });
}

export function rewriteLinks(text) {
  let fenced = false;
  return text.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return line;
    }
    if (fenced) return line;
    return line.split(/(`[^`]*`)/).map((part, i) => (i % 2 ? part : rewriteTargets(part))).join("");
  }).join("\n");
}

const HEADER = `# Progress

<!-- Generated by scripts/gen-progress from docs/progress/. Do not edit this file. -->

Generated, do not edit. Each task writes its notes in its own
\`docs/progress/T-xx.md\` (items not tied to a task go in
\`docs/progress/open-items.md\`, one heading each), then runs \`make docs-fix\`,
which rebuilds this file. After a merge, run \`make docs-fix\` again instead
of hand-merging this file. Workers: read this first, then your task file in
\`docs/tasks/\`. How it works: [features/docs-process.md](features/docs-process.md).
`;

export function generate(root) {
  const parts = [HEADER];
  for (const f of progressFiles(root)) {
    const body = rewriteLinks(read(root, `${PROGRESS_DIR}/${f}`)).replace(/\s+$/, "");
    parts.push(`<!-- ${PROGRESS_DIR}/${f} -->\n\n${body}\n`);
  }
  return parts.join("\n");
}

export function check(root) {
  const errors = [];
  for (const idx of INDEXES) checkIndex(root, idx, errors);
  progressFiles(root, errors);
  const want = generate(root);
  const have = exists(root, PROGRESS) ? read(root, PROGRESS) : null;
  if (have !== want) {
    errors.push(`${PROGRESS}: not what scripts/gen-progress generates from ${PROGRESS_DIR}/ ` +
      "(hand-edited, hand-merged, or a progress file changed without regenerating)");
  }
  return errors;
}

function main(argv) {
  const args = [...argv];
  const at = args.indexOf("--root");
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  if (at >= 0) {
    if (!args[at + 1]) {
      console.error("usage: node scripts/docs/docs.mjs <check|gen-progress|sort|fix> [--root DIR]");
      return 2;
    }
    root = path.resolve(args[at + 1]);
    args.splice(at, 2);
  }
  const cmd = args[0] || "check";
  if (cmd === "check") {
    const errors = check(root);
    if (errors.length) {
      console.log(`docs check failed (${errors.length}):`);
      for (const e of errors) console.log(`  ${e}`);
      console.log(`Fix: run \`${FIX}\` (node scripts/docs/docs.mjs fix), check the diff, commit.`);
      console.log("Progress goes in docs/progress/T-xx.md; index lines go in sorted position.");
      return 1;
    }
    console.log("docs check passed: indexes sorted and complete, PROGRESS.md generated");
    return 0;
  }
  if (cmd === "gen-progress" || cmd === "fix" || cmd === "sort") {
    if (cmd !== "gen-progress") for (const idx of INDEXES) sortIndex(root, idx);
    if (cmd !== "sort") fs.writeFileSync(path.join(root, PROGRESS), generate(root));
    const left = cmd === "fix" ? check(root) : [];
    if (left.length) {
      console.log("fixed what can be fixed; these need a hand:");
      for (const e of left) console.log(`  ${e}`);
      return 1;
    }
    return 0;
  }
  console.error(`unknown command ${cmd}: use check, gen-progress, sort or fix`);
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
