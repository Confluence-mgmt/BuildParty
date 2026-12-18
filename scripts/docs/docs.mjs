#!/usr/bin/env node
// T-49b docs tool: conflict-free indexes and a generated PROGRESS.md.
// No dependencies. Usage: node scripts/docs/docs.mjs <cmd> [--root DIR]
//   check         fail on an unsorted or incomplete index, a broken index link,
//                 a misnamed progress file, or a PROGRESS.md the generator
//                 would not produce; print the fix command
//   gen-progress  rebuild docs/PROGRESS.md from docs/progress/ (scripts/gen-progress)
//   sort          sort the indexes, drop duplicate lines, add missing lines
//   fix           sort + gen-progress (make docs-fix)
//   pr-check      (CI, pull requests) fail when a PR changes files outside
//                 docs/ but not its own docs/progress/<task id>.md (T-49c)
// See docs/features/docs-process.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const FIX = "make docs-fix";

// T-49c: every task-id prefix, in sort order (all T tasks, then all UI tasks,
// ...). Adding a prefix (e.g. "RS", "AL") is a one-line change here: task
// files, progress files, index order, pairing and the PR check all follow.
export const TASK_PREFIXES = ["T", "UI"];

const PREFIX_GROUP = TASK_PREFIXES.join("|");
// A task id: prefix, number, optional letter suffix (T-02, T-02b, UI-1).
const TASK_ID = new RegExp(`^(?<p>${PREFIX_GROUP})-(?<n>\\d+)(?<s>[a-z]*)`, "i");
const TASK_FILE = new RegExp(`${TASK_ID.source}\\.md$`, "i");
// Task files are T-xx-slug.md: the id ends at the slug's dash or ".md".
const TASK_DOC = new RegExp(`${TASK_ID.source}(?=-|\\.md$)`, "i");

// The two indexes: which folder they list, and how a file name sorts.
const INDEXES = [
  { readme: "docs/tasks/README.md", dir: "docs/tasks", pattern: TASK_ID },
  { readme: "docs/decisions/README.md", dir: "docs/decisions", pattern: /^(?<n>\d+)(?<s>[a-z]*)/i },
];
const PROGRESS = "docs/PROGRESS.md";
const PROGRESS_DIR = "docs/progress";
const TASKS_DIR = "docs/tasks";
const OPEN_ITEMS = "open-items.md";
const ENTRY = /^- \[[^\]]*\]\(([^)\s#]+)[^)]*\)/;
// A task file whose own "- Status:" header line says "folded into T-yy"
// needs no progress file of its own (a mention in prose does not count).
const FOLDED = new RegExp(`^- Status:.*\\bfolded into (?<p>${PREFIX_GROUP})-(?<n>\\d+)(?<s>[a-z]*)\\b`, "im");
const NO_PROGRESS = "no-progress";

function prefixRank(p) {
  const i = TASK_PREFIXES.findIndex((x) => x.toLowerCase() === String(p).toLowerCase());
  return i < 0 ? TASK_PREFIXES.length : i;
}

function keyOf(name, pattern) {
  const m = name.match(pattern);
  if (!m) return [Number.MAX_SAFE_INTEGER, "", name];
  const g = m.groups ?? {};
  // Prefix rank first (a big offset keeps the key a single number).
  const rank = g.p === undefined ? 0 : prefixRank(g.p);
  return [rank * 1e9 + Number(g.n), (g.s ?? "").toLowerCase(), name];
}

// "T-02b" for any spelling the guard hook accepts ("t02b", "T-02B").
function normId(prefix, n, s = "") {
  const p = TASK_PREFIXES.find((x) => x.toLowerCase() === prefix.toLowerCase()) ?? prefix.toUpperCase();
  return `${p}-${n}${s.toLowerCase()}`;
}

// Same task whatever the zero padding: "T-2" and "T-02" -> "t-2".
function sameId(id) {
  const m = id.match(TASK_ID);
  return m ? `${m.groups.p.toLowerCase()}-${Number(m.groups.n)}${m.groups.s.toLowerCase()}` : id.toLowerCase();
}

function idOf(name, pattern) {
  const m = name.match(pattern);
  return m ? normId(m.groups.p, m.groups.n, m.groups.s) : null;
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
    else errors.push(`${PROGRESS_DIR}/${f}: progress files are named ` +
      `${TASK_PREFIXES.map((p) => `${p}-xx.md`).join(" or ")} (your task id) or ${OPEN_ITEMS}; ` +
      "a new prefix goes in TASK_PREFIXES in scripts/docs/docs.mjs");
  }
  tasks.sort((a, b) => compareKeys(keyOf(a, TASK_FILE), keyOf(b, TASK_FILE)));
  return open ? [...tasks, OPEN_ITEMS] : tasks;
}

// T-49c: every task file has a progress file and every progress file a task
// file. open-items.md has no task; a task file saying "folded into T-yy"
// needs no progress file of its own.
function checkPairs(root, errors) {
  const tasks = new Map();
  for (const f of mdFiles(root, TASKS_DIR)) {
    const id = idOf(f, TASK_DOC);
    if (id) tasks.set(id, f);
  }
  const notes = new Set();
  for (const f of mdFiles(root, PROGRESS_DIR)) {
    const id = idOf(f, TASK_FILE);
    if (id) notes.add(id);
  }
  for (const [id, f] of tasks) {
    if (notes.has(id)) continue;
    const folded = read(root, `${TASKS_DIR}/${f}`).match(FOLDED);
    if (folded) {
      const into = normId(folded.groups.p, folded.groups.n, folded.groups.s);
      if (tasks.has(into) && into !== id) continue;
      errors.push(`${TASKS_DIR}/${f}: says folded into ${into}, but there is no such task in ${TASKS_DIR}/`);
      continue;
    }
    errors.push(`${TASKS_DIR}/${f}: no ${PROGRESS_DIR}/${id}.md; write it (## ${id}: title), ` +
      'or say "folded into T-yy" in the task file');
  }
  for (const id of notes) {
    if (!tasks.has(id)) {
      errors.push(`${PROGRESS_DIR}/${id}.md: no task file ${TASKS_DIR}/${id}-*.md; ` +
        `add it, or move these notes to ${PROGRESS_DIR}/${OPEN_ITEMS}`);
    }
  }
}

// Links in docs/progress/*.md are relative to docs/progress/; PROGRESS.md sits in docs/.
// Inline links, angle-bracket links (<a b.md>) and reference definitions
// ([t]: ../x.md) are rewritten; code (fenced blocks and inline spans) is left as written.
function moveTarget(target) {
  const angle = target.startsWith("<") && target.endsWith(">");
  const raw = angle ? target.slice(1, -1) : target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#") || raw.startsWith("/") || raw === "") return target;
  const [p, ...frag] = raw.split("#");
  const moved = [path.posix.normalize(path.posix.join("progress", p)), ...frag].join("#");
  return angle ? `<${moved}>` : moved;
}

const INLINE = /\]\((<[^<>\n]*>|[^)\s<]+)(\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/g;
// Footnote definitions ([^1]: text) are not links and are left alone.
// Only a real definition: the destination, then nothing or a title.
const REF_DEF = /^( {0,3}\[(?!\^)[^\]]+\]:[ \t]*)(<[^<>\n]*>|\S+)(\s*(?:"[^"]*"|'[^']*'|\([^)]*\))?\s*)$/;

function rewriteTargets(text) {
  return text.replace(INLINE, (all, target, title = "") => `](${moveTarget(target)}${title})`);
}

export function rewriteLinks(text) {
  let fenced = false;
  return text.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return line;
    }
    if (fenced) return line;
    const def = line.match(REF_DEF);
    if (def) return `${def[1]}${moveTarget(def[2])}${def[3]}`;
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
  checkPairs(root, errors);
  const want = generate(root);
  const have = exists(root, PROGRESS) ? read(root, PROGRESS) : null;
  if (have !== want) {
    errors.push(`${PROGRESS}: not what scripts/gen-progress generates from ${PROGRESS_DIR}/ ` +
      "(hand-edited, hand-merged, or a progress file changed without regenerating)");
  }
  return errors;
}

// T-49c: the PR check. The task id comes from the branch name (the guard
// hook's rule, "T-02" or "t02" anywhere in it, plus a leading word boundary
// and any number of digits), a BP_TASK=T-xx line in a
// commit message, or the PR title (CLAUDE.md rule 4 puts the id there).
// Any of them may name the PR's own note; the first one names it in the fix.
const ID_IN_TEXT = new RegExp(`(?<![a-z0-9])(?<p>${PREFIX_GROUP})-?(?<n>\\d+)(?<s>[a-z]?)(?![a-z0-9])`, "i");
const BP_TASK = new RegExp(`BP_TASK=(?<p>${PREFIX_GROUP})-?(?<n>\\d+)(?<s>[a-z]?)(?![a-z0-9])`, "gi");

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
}

function taskIds({ branch, title, messages }) {
  const ids = [];
  const add = (m) => {
    if (!m) return;
    const id = normId(m.groups.p, m.groups.n, m.groups.s);
    if (!ids.includes(id)) ids.push(id);
  };
  // The branch: every dash-separated part, like the guard hook's search.
  add((branch || "").match(ID_IN_TEXT));
  for (const m of (messages || "").matchAll(BP_TASK)) add(m);
  add((title || "").match(ID_IN_TEXT));
  return ids;
}

function summary(line) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

export function prCheck(root, { base, head, branch = "", title = "", labels = "" }) {
  const labelList = labels.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean);
  if (labelList.includes(NO_PROGRESS) || title.toLowerCase().includes(`[${NO_PROGRESS}]`)) {
    const how = labelList.includes(NO_PROGRESS) ? `label \`${NO_PROGRESS}\`` : `title tag \`[${NO_PROGRESS}]\``;
    const line = `progress-note check skipped by the ${how} (pure dependency bump): "${title}"`;
    summary(`- ${line}`);
    return { ok: true, lines: [line] };
  }
  // Every path the PR touches, both sides of a rename and type changes
  // included (--no-renames): moving code into docs/ still counts as code.
  const diff = (filter) => git(root, ["diff", "--name-only", "--no-renames", ...filter, `${base}...${head}`])
    .split("\n").filter(Boolean);
  const outside = diff([]).filter((f) => !f.startsWith("docs/"));
  // Notes: added or modified files only; a deleted note is not a note.
  const changed = diff(["--diff-filter=AM"]);
  if (outside.length === 0) return { ok: true, lines: ["progress-note check passed: docs-only PR"] };
  const messages = git(root, ["log", "--format=%B", `${base}..${head}`]);
  const ids = taskIds({ branch, title, messages });
  if (ids.length === 0) {
    return { ok: false, lines: [
      `progress-note check failed: this PR changes ${outside.length} file(s) outside docs/ (${outside[0]}, ...) ` +
        "but no task id was found in the branch name, a BP_TASK=T-xx commit line or the PR title.",
      `Fix: put the task id first in the PR title (\`T-xx: ...\`), add or change docs/progress/T-xx.md, ` +
        `run \`${FIX}\`, push (pure dependency bumps: add the \`${NO_PROGRESS}\` label or \`[${NO_PROGRESS}]\` to the title).`,
    ] };
  }
  const notes = new Set(changed
    .filter((f) => path.posix.dirname(f) === PROGRESS_DIR)
    .map((f) => idOf(path.posix.basename(f), TASK_FILE))
    .filter(Boolean));
  const noteKeys = new Map([...notes].map((n) => [sameId(n), n]));
  const hitKey = ids.map(sameId).find((k) => noteKeys.has(k));
  const hit = hitKey && noteKeys.get(hitKey);
  if (hit) return { ok: true, lines: [`progress-note check passed: ${PROGRESS_DIR}/${hit}.md changed`] };
  return { ok: false, lines: [
    `progress-note check failed: this PR (task ${ids.join(" / ")}) changes ${outside.length} file(s) outside docs/ ` +
      `(${outside[0]}, ...) but does not add or change ${PROGRESS_DIR}/${ids[0]}.md.`,
    `Fix: write what this PR did in ${PROGRESS_DIR}/${ids[0]}.md (## ${ids[0]}: title), run \`${FIX}\`, commit, push.`,
  ] };
}

function option(args, name) {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const v = args[at + 1];
  args.splice(at, 2);
  return v ?? "";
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
  if (cmd === "pr-check") {
    const o = {
      base: option(args, "--base") || "origin/main",
      head: option(args, "--head") || "HEAD",
      branch: option(args, "--branch") ?? "",
      title: option(args, "--title") ?? "",
      labels: option(args, "--labels") ?? "",
    };
    const r = prCheck(root, o);
    for (const line of r.lines) console.log(line);
    return r.ok ? 0 : 1;
  }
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
