#!/usr/bin/env python3
"""T-15e: run one shard of `make test` (the ci `test` job's matrix).

  scripts/ci/test_shard.py 2          # make <shard 2 targets>
  scripts/ci/test_shard.py --list 2   # print them
  scripts/ci/test_shard.py py         # docs-only PRs: packages build + python tests

Shards 2 and 3 are the real-Godot suites, split so each shard takes about the
same time (timings in docs/features/ci.md). Shard 1 is every other target of
`make test`, read from the Makefile, so a new target can never be dropped,
plus the python suite (`make test`'s own recipe). Shards 1+2+3 = make test.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PYTHON_SUITE = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]

FIXED = {
    "2": ["mp-test", "worlds-test", "gamehost-test", "livereload-test"],
    "3": ["callout-test", "mergequeue-test", "live-world-test", "engines-test"],
}


def make_test_targets() -> list[str]:
    m = re.search(r"(?m)^test: (.*)$", (ROOT / "Makefile").read_text())
    if not m:
        raise SystemExit("no `test:` line in the Makefile")
    return m.group(1).split()


def shard_targets(shard: str) -> list[str]:
    targets = make_test_targets()
    if shard == "py":
        return ["packages-test"]
    if shard in FIXED:
        return [t for t in FIXED[shard] if t in targets]
    if shard == "1":
        fixed = {t for ts in FIXED.values() for t in ts}
        return [t for t in targets if t not in fixed]
    raise SystemExit(f"unknown shard {shard!r} (1, 2, 3 or py)")


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "--list":
        print(" ".join(shard_targets(argv[1])))
        return 0
    if len(argv) != 1:
        print(__doc__)
        return 2
    shard = argv[0]
    targets = shard_targets(shard)
    print(f"Shard {shard}: make {' '.join(targets)}", flush=True)
    rc = subprocess.call(["make", *targets], cwd=ROOT)
    if rc != 0:
        return rc
    if shard in ("1", "py"):
        return subprocess.call(PYTHON_SUITE, cwd=ROOT)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
