#!/usr/bin/env python3
"""T-48 user-facing strings check: players and hosts never see money words.

Scans the strings people read (web app copy, buddy/director/producer/call-out
chat lines and the agents' prompt templates) and fails on "budget", "cost",
"spend"/"spent", "dollar", a "$" before a number or a "$${...}" money template,
or a call to the `usd(...)` money formatter. Admin pages (dollars stay there for
Mike) and code identifiers are not checked.

What counts as a string people read:
- in .ts/.tsx: string literals and template-literal text that contain a space
  (sentences, not ids or paths) and JSX text between tags; comments are skipped,
  and so are import lines and `console.*` lines;
- in .md prompt templates (agents/*/AGENT.md): every line.

Legitimate uses go in tools/strings/allowlist.txt, one per line:
    <path relative to the repo>: <substring of the offending text>  # why

Usage: check.py [--root DIR] [files...]   (no files = the default scope)
Exit 1 with one line per finding when something fails.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# What is scanned, relative to the repo root.
SCOPE_GLOBS = [
    "app/web/party/src/**/*.ts",
    "app/web/party/src/**/*.tsx",
    "app/web/legal/*.tsx",
    "app/flow/**/*.ts",
    "app/flow/**/*.tsx",
    "server/agents/*/src/**/*.ts",
    "server/budget/src/meter.ts",
    "server/budget/src/words.ts",
    "agents/*/AGENT.md",
]
# Admin-only screens and code: dollars are allowed there.
ADMIN_PATHS = [
    "app/web/party/src/components/HealthPage.tsx",
    "app/web/party/src/net/health.ts",
    "app/web/party/src/components/UsageAdmin.tsx",
]

MONEY = re.compile(
    r"\bbudget(?:s|ed)?\b|\bcosts?\b|\bcosting\b|\bspend(?:s|ing)?\b|\bspent\b|\bdollars?\b|\bUSD\b|\$\s?\d|\$\$\{",
    re.IGNORECASE,
)
USD_CALL = re.compile(r"\busd\(")


def strip_ts(src: str) -> tuple[list[tuple[int, str]], list[tuple[int, str]]]:
    """Split TS/TSX source into (strings, code) pieces with line numbers.

    Strings are literal bodies and template text; code is everything else
    with comments removed. JSX text is recovered from code later.
    """
    strings: list[tuple[int, str]] = []
    code: list[tuple[int, str]] = []
    i, n, line = 0, len(src), 1
    buf: list[str] = []
    buf_line = 1
    tmpl_depth: list[int] = []  # brace depth stack for ${ } inside templates
    brace = 0

    def flush_code() -> None:
        nonlocal buf, buf_line
        if buf:
            code.append((buf_line, "".join(buf)))
        buf = []
        buf_line = line

    def read_template() -> None:
        """Read template text from i (after the opening ` or a closing })."""
        nonlocal i, line
        start_line = line
        text: list[str] = []
        while i < n:
            c = src[i]
            if c == "\\":
                text.append(src[i : i + 2])
                i += 2
                continue
            if c == "`":
                i += 1
                strings.append((start_line, "".join(text)))
                return
            if c == "$" and i + 1 < n and src[i + 1] == "{":
                # "$${" is a literal $ then an interpolation: keep the $ as text.
                text.append("${")
                i += 2
                strings.append((start_line, "".join(text)))
                tmpl_depth.append(brace)
                return
            if c == "\n":
                line += 1
            text.append(c)
            i += 1
        strings.append((start_line, "".join(text)))

    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if c == "/" and nxt == "/":
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if c == "/" and nxt == "*":
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            line += src.count("\n", i, j)
            i = j
            continue
        if c in "\"'":
            flush_code()
            q, start_line = c, line
            i += 1
            text = []
            while i < n and src[i] != q and src[i] != "\n":
                if src[i] == "\\":
                    text.append(src[i : i + 2])
                    i += 2
                    continue
                text.append(src[i])
                i += 1
            i += 1
            strings.append((start_line, "".join(text)))
            buf_line = line
            continue
        if c == "`":
            flush_code()
            i += 1
            read_template()
            buf_line = line
            continue
        if c == "{":
            brace += 1
        elif c == "}":
            if tmpl_depth and tmpl_depth[-1] == brace:
                tmpl_depth.pop()
                flush_code()
                i += 1
                read_template()
                buf_line = line
                continue
            brace -= 1
        if c == "\n":
            line += 1
        if not buf:
            buf_line = line
        buf.append(c)
        i += 1
    flush_code()
    return strings, code


JSX_TEXT = re.compile(r">([^<>{}]*[A-Za-z$][^<>{}]*)<")
SKIP_LINE = re.compile(r"^\s*(import\b|export\s+\*|.*\bconsole\.(log|warn|error|info|debug)\(|(export\s+)?(const|function)\s+usd\b)")


def findings_ts(rel: str, src: str) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    lines = src.split("\n")
    skip = {i + 1 for i, l in enumerate(lines) if SKIP_LINE.match(l)}
    strings, code = strip_ts(src)
    for ln, s in strings:
        if ln in skip or " " not in s.strip():
            continue
        if MONEY.search(s):
            out.append((ln, s.strip()))
    for ln, chunk in code:
        for m in JSX_TEXT.finditer(chunk):
            t = m.group(1)
            # A ">" from "=>" or a comparison is not JSX: require some words.
            if not re.search(r"[A-Za-z]{2,}\s+[A-Za-z]", t) and not MONEY.search(t):
                continue
            if "=>" in chunk[max(0, m.start() - 1) : m.start() + 1]:
                continue
            if MONEY.search(t):
                out.append((ln + chunk.count("\n", 0, m.start()), t.strip()))
        for m in USD_CALL.finditer(chunk):
            # The formatter's own definition is fine; calling it is not.
            before = chunk[max(0, m.start() - 20) : m.start()]
            if re.search(r"(const|function)\s+$", before):
                continue
            out.append((ln + chunk.count("\n", 0, m.start()), "usd(...) money formatter"))
    return out


def findings_md(rel: str, src: str) -> list[tuple[int, str]]:
    return [(i + 1, l.strip()) for i, l in enumerate(src.split("\n")) if MONEY.search(l)]


def load_allowlist(path: Path) -> list[tuple[str, str]]:
    rules: list[tuple[str, str]] = []
    if not path.exists():
        return rules
    for raw in path.read_text().splitlines():
        l = raw.split("  #", 1)[0].strip()
        if not l or l.startswith("#"):
            continue
        p, _, sub = l.partition(": ")
        rules.append((p.strip(), sub.strip()))
    return rules


def allowed(rel: str, text: str, rules: list[tuple[str, str]]) -> bool:
    return any(p == rel and sub and sub in text for p, sub in rules)


def scope(root: Path) -> list[Path]:
    files: set[Path] = set()
    for g in SCOPE_GLOBS:
        files.update(p for p in root.glob(g) if p.is_file())
    admin = {root / a for a in ADMIN_PATHS}
    return sorted(f for f in files if f not in admin and "/tests/" not in f.as_posix() and not f.name.endswith(".d.ts"))


def check(root: Path, files: list[Path], allowlist: Path) -> list[str]:
    rules = load_allowlist(allowlist)
    bad: list[str] = []
    for f in files:
        rel = f.resolve().relative_to(root.resolve()).as_posix()
        src = f.read_text(encoding="utf-8")
        found = findings_md(rel, src) if f.suffix == ".md" else findings_ts(rel, src)
        for ln, text in found:
            if not allowed(rel, text, rules):
                bad.append(f"{rel}:{ln}: money word in user-facing text: {text[:120]}")
    return bad


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", type=Path, default=ROOT)
    ap.add_argument("--allowlist", type=Path)
    ap.add_argument("files", nargs="*", type=Path)
    a = ap.parse_args(argv)
    root = a.root.resolve()
    allow = a.allowlist or (root / "tools/strings/allowlist.txt")
    files = [f if f.is_absolute() else (Path.cwd() / f) for f in a.files] if a.files else scope(root)
    bad = check(root, files, allow)
    for b in bad:
        print(b)
    if bad:
        print(f"\n{len(bad)} user-facing string(s) talk about money. Players and hosts see usage, never budget, cost or dollars (T-48).")
        print("Reword it, move it to an admin page, or add a reasoned line to tools/strings/allowlist.txt.")
        return 1
    print(f"strings check: {len(files)} files, no money words in user-facing text")
    return 0


if __name__ == "__main__":
    sys.exit(main())
