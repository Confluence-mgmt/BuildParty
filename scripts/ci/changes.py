#!/usr/bin/env python3
"""T-15e: which ci suites a run needs, from the files it changes.

Reads changed paths (one per line) on stdin and prints GITHUB_OUTPUT lines:
  godot=true|false   the per-game Godot matrix (import, test, export, shot)
  heavy=true|false   image, party-e2e, world-e2e, remix-e2e and the full make test
  shards=[...]       the `test` job's matrix: ["1","2","3"], or ["py"] (python only)

Safe by default: anything other than a pull_request event, an empty list, or
any path not known to be harmless runs everything. Usage:
  git diff --name-only HEAD^1 HEAD | scripts/ci/changes.py --event "$EVENT"
"""
from __future__ import annotations

import argparse
import json
import sys
from fnmatch import fnmatch

# Docs only: prose that no Godot, compose or node suite reads. An allowlist,
# not "all of docs/": code reads docs/ops/routes.md, docs/policy/content.md,
# docs/legal/*.md, docs/debug-log.md, docs/protocol.md and (tools/worker-eval)
# docs/spend-log.md, so those run
# everything. The python tests that read the prose (index links, rules)
# still run, in shard py. tests/test_ci_speed.py fails if code starts
# reading a path listed here.
DOCS_ONLY_DIRS = ("docs/tasks/", "docs/progress/", "docs/decisions/", "docs/features/")
DOCS_ONLY_FILES = ("docs/README.md", "docs/PROGRESS.md", "docs/launch.md")

# Not read by the per-game Godot jobs (they read games/, scripts/ci/ and the
# workflow only). Everything else, vendor/ and Makefile included, runs them.
NOT_GAME = ("app/*", "server/*", "packages/*", "tests/*", "deploy/*", "tools/*",
            ".claude/*", "Dockerfile", "docker-compose.yml", ".dockerignore",
            "package.json", "package-lock.json")

ALL_SHARDS = ["1", "2", "3"]


def is_docs_only(path: str) -> bool:
    if "/" not in path:
        return path.endswith(".md")  # top level: README.md, CLAUDE.md
    return path.startswith(DOCS_ONLY_DIRS) or path in DOCS_ONLY_FILES


def is_not_game(path: str) -> bool:
    # The per-game jobs read no docs at all, so any docs/ path is fine here.
    return is_docs_only(path) or path.startswith("docs/") or any(fnmatch(path, p) for p in NOT_GAME)


def decide(files: list[str], event: str) -> dict[str, str]:
    files = [f.strip() for f in files if f.strip()]
    if event != "pull_request" or not files:
        godot = heavy = True
    else:
        heavy = not all(is_docs_only(f) for f in files)
        godot = not all(is_not_game(f) for f in files)
    return {
        "godot": str(godot).lower(),
        "heavy": str(heavy).lower(),
        "shards": json.dumps(ALL_SHARDS if heavy else ["py"]),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--event", required=True)
    args = ap.parse_args()
    files = sys.stdin.read().splitlines()
    out = decide(files, args.event)
    print(f"Changed files: {len([f for f in files if f.strip()])}, event {args.event}", file=sys.stderr)
    for k, v in out.items():
        print(f"{k}={v}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
