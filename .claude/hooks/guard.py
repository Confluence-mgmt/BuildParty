#!/usr/bin/env python3
"""PreToolUse guard for Claude Code sessions working in this repo.

Reads the hook payload (JSON) on stdin. Exits 2 with a reason on stderr to
block the tool call, 0 to allow it.

Blocks:
  * git push to main, or any force push
  * edits under vendor/ or .github/ unless the current task file allows it
  * deleting files under tests/
  * writing files that look like secrets (.env, *.key, *.pem, api_key.json, credentials, ...)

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
    r"(^|/)("
    r"\.env(\.[^/]*)?"
    r"|[^/]*\.(pem|p12|pfx|key|keystore|jks)"
    r"|id_(rsa|dsa|ecdsa|ed25519)[^/]*"
    r"|[^/]*credentials?[^/]*\.(json|ya?ml|txt|env|toml|ini|cfg)"
    r"|credentials"
    r"|service[-_]account[^/]*\.json"
    r"|[^/]*secrets?[^/]*\.(json|ya?ml|txt|env|toml|ini|cfg)"
    r"|[^/]*(api[-_]?key|access[-_]?key|private[-_]?key)[^/]*\.(json|ya?ml|txt|env|toml|ini|cfg|pem)"
    r")$",
    re.IGNORECASE,
)
# Files that are fine even though their names match the patterns above.
SECRET_ALLOW = re.compile(
    r"(^|/)(\.env\.(example|sample|template)|[^/]*\.md)$", re.IGNORECASE
)
WRITE_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
SEPARATORS = {"&&", "||", ";", "|", "&", "|&", "(", ")", ";;"}
REDIRECTS = {">", ">>", ">|", "&>", "&>>", ">&"}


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


def git_branch(root: Path) -> str:
    try:
        return subprocess.run(
            ["git", "-C", str(root), "branch", "--show-current"],
            capture_output=True, text=True, check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def current_task(root: Path) -> str | None:
    if os.environ.get("BP_TASK"):
        return os.environ["BP_TASK"]
    m = re.search(r"t-?(\d{2}[a-z]?)(?![a-z0-9])", git_branch(root), re.IGNORECASE)
    if m:
        return f"T-{m.group(1).lower()}"
    marker = root / ".claude" / "current-task"
    if marker.is_file():
        return marker.read_text().strip() or None
    return None


def allowed_protected(root: Path) -> list[str]:
    task = current_task(root)
    m = re.search(r"(\d{2}[a-z]?)(?![a-z0-9])", task or "", re.IGNORECASE)
    if not m:
        return []
    tid = f"T-{m.group(1).lower()}"
    # Exact id only: T-05 reads T-05.md or T-05-*.md, never T-05b-*.md.
    files = [f for f in sorted((root / "docs" / "tasks").glob("T-*.md"))
             if f.stem.lower() == tid.lower() or f.stem.lower().startswith(tid.lower() + "-")]
    for f in files:
        for line in f.read_text().splitlines():
            hit = re.match(r"\W*allowed protected paths\W*?:[\s*]*(.*)", line, re.IGNORECASE)
            if hit:
                return [p.strip().strip("`") for p in hit.group(1).split(",")
                        if p.strip() and not p.strip().startswith("(")]
    return []


def rel(root: Path, path: str, cwd: Path | None = None) -> str:
    """Path relative to the repo root, as posix. Paths outside the repo stay absolute."""
    p = Path(path)
    if not p.is_absolute():
        p = (cwd or Path.cwd()) / p
    try:
        r = Path(os.path.normpath(p)).relative_to(Path(os.path.normpath(root)))
    except ValueError:
        return Path(os.path.normpath(p)).as_posix()
    s = r.as_posix()
    return "" if s == "." else s


def under(r: str, prefix: str) -> bool:
    prefix = prefix.rstrip("/")
    return r == prefix or r.startswith(prefix + "/")


def check_path_write(root: Path, path: str, cwd: Path | None = None) -> str | None:
    r = rel(root, path, cwd or root)
    if any(under(r, p) for p in PROTECTED):
        allowed = allowed_protected(root)
        if not any(under(r, a) for a in allowed):
            return (
                f"{r} is protected (vendor/ and .github/). Only a task file with "
                f"'Allowed protected paths: ...' covering it may change it."
            )
    if SECRET_NAME.search(r) and not SECRET_ALLOW.search(r):
        return f"{r} looks like a secrets file. Never commit secrets; use env vars or CI secrets."
    return None


def check_path_delete(root: Path, path: str, cwd: Path) -> str | None:
    r = rel(root, path, cwd)
    if r == "":
        return "Deleting the repo root would delete tests/. Never delete tests."
    if under(r, "tests") and "__pycache__" not in r and not r.endswith(".pyc"):
        return f"Deleting or moving {r} is blocked. Never delete tests."
    return check_path_write(root, path, cwd)


def tokenize(cmd: str) -> list[str]:
    lex = shlex.shlex(cmd.replace("\n", " ; "), posix=True, punctuation_chars=True)
    lex.whitespace_split = True
    try:
        return list(lex)
    except ValueError:
        return cmd.split()


def split_commands(tokens: list[str]) -> list[tuple[list[str], list[str]]]:
    """Split into (args, redirect targets) per simple command."""
    out: list[tuple[list[str], list[str]]] = []
    args: list[str] = []
    targets: list[str] = []
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t in SEPARATORS:
            if args or targets:
                out.append((args, targets))
            args, targets = [], []
        elif t in REDIRECTS or t in ("<", "<<", "<<<", "<&"):
            nxt = tokens[i + 1] if i + 1 < len(tokens) else ""
            if args and args[-1].isdigit():
                args.pop()  # fd number, as in 2>&1
            if t in REDIRECTS and not (nxt.isdigit() or nxt == "-") and nxt not in ("/dev/null",):
                targets.append(nxt)
            i += 1
        else:
            args.append(t)
        i += 1
    if args or targets:
        out.append((args, targets))
    return out


def positional(args: list[str]) -> list[str]:
    return [a for a in args if not a.startswith("-")]


def check_git(root: Path, args: list[str], cwd: Path) -> tuple[str | None, Path]:
    i = 1
    while i < len(args) and args[i].startswith("-"):
        if args[i] == "-C" and i + 1 < len(args):
            cwd = Path(os.path.normpath(cwd / args[i + 1]))
            i += 2
        elif args[i] in ("-c", "--git-dir", "--work-tree", "--namespace") and i + 1 < len(args):
            i += 2
        else:
            i += 1
    if i >= len(args):
        return None, cwd
    sub, rest = args[i], args[i + 1:]
    if sub == "push":
        opts = [a for a in rest if a.startswith("-")]
        if any(a.startswith("--force") or a == "--mirror"
               or (re.fullmatch(r"-[a-zA-Z]+", a) and "f" in a) for a in opts):
            return "Force pushes (and --mirror) are blocked.", cwd
        if "--all" in opts or "--branches" in opts:
            return "git push --all would push main; push your task branch only.", cwd
        refs = [a for a in rest if not a.startswith("-")]
        if any(r.startswith("+") for r in refs[1:]):
            return "Force pushes (+refspec) are blocked.", cwd
        branch = git_branch(root)
        specs = refs[1:] or [""]
        for spec in specs:
            src, _, dst = spec.partition(":")
            dest = dst if ":" in spec else src
            if dest in ("", "HEAD", "@"):
                dest = branch
            dest = dest.removeprefix("refs/heads/")
            if dest == "main":
                return "Pushing to main is blocked. Open a PR instead.", cwd
        return None, cwd
    if sub in ("rm", "mv"):
        paths = positional(rest)
        checks = paths if sub == "rm" else paths[:-1]
        for pth in checks:
            reason = check_path_delete(root, pth, cwd)
            if reason:
                return reason, cwd
        if sub == "mv" and paths:
            return check_path_write(root, paths[-1], cwd), cwd
    return None, cwd


def check_bash(root: Path, cmd: str) -> str | None:
    cwd = Path.cwd()
    for args, targets in split_commands(tokenize(cmd)):
        for t in targets:
            reason = check_path_write(root, t, cwd)
            if reason:
                return reason
        while args and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", args[0]):
            args = args[1:]
        while args and args[0] in ("sudo", "env", "command", "exec", "nohup", "time"):
            args = args[1:]
        if not args:
            continue
        name = os.path.basename(args[0])
        pos = positional(args[1:])
        reason = None
        if name == "cd":
            cwd = Path(os.path.normpath(cwd / (pos[0] if pos else str(root))))
        elif name == "git":
            reason, _ = check_git(root, args, cwd)
        elif name in ("rm", "unlink", "rmdir", "shred"):
            reason = next((r for p in pos if (r := check_path_delete(root, p, cwd))), None)
        elif name == "mv" and pos:
            reason = next((r for p in pos[:-1] if (r := check_path_delete(root, p, cwd))), None)
            reason = reason or check_path_write(root, pos[-1], cwd)
        elif name in ("cp", "install", "ln", "rsync") and len(pos) >= 2:
            reason = check_path_write(root, pos[-1], cwd)
        elif name in ("tee", "touch", "truncate"):
            reason = next((r for p in pos if (r := check_path_write(root, p, cwd))), None)
        elif name in ("sed", "perl") and any(
            a.startswith("-i") or a.startswith("--in-place")
            or (name == "perl" and re.fullmatch(r"-[a-zA-Z]*i\S*", a))
            for a in args[1:]
        ):
            files = pos if any(a in ("-e", "-f") for a in args[1:]) else pos[1:]
            reason = next((r for p in files if (r := check_path_write(root, p, cwd))), None)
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
