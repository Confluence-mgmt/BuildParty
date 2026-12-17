#!/usr/bin/env python3
"""PreToolUse guard for Claude Code sessions working in this repo.

Reads the hook payload (JSON) on stdin. Exits 2 with a reason on stderr to
block the tool call, 0 to allow it.

Blocks:
  * git push to main, or any force push
  * edits under vendor/ or .github/ unless the current task file allows it
  * deleting files under tests/
  * writing files that look like secrets (.env, *key*, credentials, ...)

The current task is found from, in order: $BP_TASK (e.g. "T-02"), the git
branch name (any "T-02" / "t02" in it), or the file .claude/current-task.
A task file allows protected paths with a line such as:
  Allowed protected paths: vendor/, .github/workflows/
"""
from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

PROTECTED = ("vendor/", ".github/")
SECRET_NAME = re.compile(
    r"(^|/)(\.env(\..*)?|.*credential.*|.*secret.*|.*\.pem|.*\.p12|.*\.pfx|"
    r"id_rsa.*|id_ed25519.*|.*\.key|[^/]*key[^/]*\.(json|txt|ya?ml|env))$",
    re.IGNORECASE,
)
# Files that are fine even though their names match the patterns above.
SECRET_ALLOW = re.compile(r"(^|/)(\.env\.example|.*\.md|keybindings\.json)$", re.IGNORECASE)
WRITE_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}


def repo_root() -> Path:
    env = os.environ.get("CLAUDE_PROJECT_DIR")
    if env:
        return Path(env)
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True
        )
        return Path(out.stdout.strip())
    except (OSError, subprocess.CalledProcessError):
        return Path.cwd()


def current_task(root: Path) -> str | None:
    if os.environ.get("BP_TASK"):
        return os.environ["BP_TASK"]
    try:
        branch = subprocess.run(
            ["git", "-C", str(root), "branch", "--show-current"],
            capture_output=True, text=True, check=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        branch = ""
    m = re.search(r"t-?(\d{2})", branch, re.IGNORECASE)
    if m:
        return f"T-{m.group(1)}"
    marker = root / ".claude" / "current-task"
    if marker.is_file():
        return marker.read_text().strip() or None
    return None


def allowed_protected(root: Path) -> list[str]:
    task = current_task(root)
    if not task:
        return []
    m = re.search(r"(\d{2})", task)
    if not m:
        return []
    for f in sorted((root / "docs" / "tasks").glob(f"T-{m.group(1)}*.md")):
        for line in f.read_text().splitlines():
            hit = re.match(r"\W*allowed protected paths\W*:?\s*(.*)", line, re.IGNORECASE)
            if hit:
                return [p.strip().strip("`") for p in hit.group(1).split(",") if p.strip()]
    return []


def rel(root: Path, path: str) -> str:
    p = Path(path)
    if p.is_absolute():
        try:
            p = p.resolve().relative_to(root.resolve())
        except ValueError:
            return str(p)
    s = p.as_posix()
    while s.startswith("./"):
        s = s[2:]
    return s


def check_path_write(root: Path, path: str) -> str | None:
    r = rel(root, path)
    if any(r.startswith(p) for p in PROTECTED):
        allowed = allowed_protected(root)
        if not any(a and r.startswith(a) for a in allowed):
            return (
                f"{r} is protected (vendor/ and .github/). Only a task file with "
                f"'Allowed protected paths: ...' covering it may change it."
            )
    if SECRET_NAME.search(r) and not SECRET_ALLOW.search(r):
        return f"{r} looks like a secrets file. Never commit secrets; use env vars or CI secrets."
    return None


def check_bash(root: Path, cmd: str) -> str | None:
    for part in re.split(r"&&|\|\||;|\n|\|", cmd):
        try:
            tokens = shlex.split(part)
        except ValueError:
            tokens = part.split()
        if not tokens:
            continue
        if tokens[0] == "git" and "push" in tokens:
            args = tokens[tokens.index("push") + 1:]
            if any(a in ("-f", "--force", "--force-with-lease", "--mirror") or a.startswith("--force")
                   or (a.startswith("+") and len(a) > 1) for a in args):
                return "Force pushes are blocked."
            refs = [a for a in args if not a.startswith("-")]
            # refs[0] is the remote; the rest are refspecs.
            for ref in refs[1:]:
                dest = ref.split(":")[-1]
                if dest in ("main", "refs/heads/main", "HEAD:main"):
                    return "Pushing to main is blocked. Open a PR instead."
            if len(refs) <= 1:
                try:
                    branch = subprocess.run(
                        ["git", "-C", str(root), "branch", "--show-current"],
                        capture_output=True, text=True, check=True,
                    ).stdout.strip()
                except (OSError, subprocess.CalledProcessError):
                    branch = ""
                if branch == "main":
                    return "You are on main; pushing it is blocked. Work on a task branch."
        if tokens[0] in ("rm", "git") and any(
            rel(root, t).startswith("tests/") or rel(root, t) == "tests"
            for t in tokens[1:] if not t.startswith("-")
        ):
            if tokens[0] == "rm" or (len(tokens) > 1 and tokens[1] in ("rm", "mv")):
                return "Deleting or moving files under tests/ is blocked. Never delete tests."
        if tokens[0] in ("cp", "mv", "tee", "touch") or ">" in part:
            targets = tokens[1:]
            m = re.search(r">\s*(\S+)", part)
            if m:
                targets.append(m.group(1))
            for t in targets:
                if t.startswith("-"):
                    continue
                reason = check_path_write(root, t)
                if reason:
                    return reason
    return None


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    tool = payload.get("tool_name", "")
    inp = payload.get("tool_input", {}) or {}
    root = repo_root()
    reason = None
    if tool == "Bash":
        reason = check_bash(root, inp.get("command", ""))
    elif tool in WRITE_TOOLS:
        path = inp.get("file_path") or inp.get("notebook_path") or ""
        if path:
            reason = check_path_write(root, path)
    if reason:
        print(f"BLOCKED by .claude/hooks/guard.py: {reason}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
