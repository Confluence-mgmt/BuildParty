#!/usr/bin/env python3
"""T-15e: run one shard of `make test` (the ci `test` job's matrix).

  scripts/ci/test_shard.py 2          # make <shard 2 targets>
  scripts/ci/test_shard.py --list 2   # print them
  scripts/ci/test_shard.py py         # docs-only PRs: packages build + python tests

Shards 2 and 3 are the real-Godot suites (plus two slow node suites), split
so each shard takes about the same time (timings in docs/features/ci.md). Shard 1 is every other target of
`make test` (`make test-suites`, T-15h), so a new suite can never be dropped,
plus the python suite (`make test`'s own recipe). Shards 1+2+3 = make test.
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PYTHON_SUITE = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]

FIXED = {
    # app-test and gates-test (about 2.5 and 1.3 min, no Godot of their own)
    # moved out of shard 1, which was the long pole at 9.5 min (run 50201301602).
    "2": ["mp-test", "worlds-test", "gamehost-test", "livereload-test", "app-test"],
    "3": ["callout-test", "mergequeue-test", "live-world-test", "engines-test", "gates-test"],
}


def make_test_targets() -> list[str]:
    # T-15h: each suite registers itself with `TEST_SUITES += <suite>` next to
    # its own target; make itself reports the list (file order).
    out = subprocess.run(["make", "--no-print-directory", "-s", "test-suites"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout.split()
    if not out:
        raise SystemExit("`make test-suites` printed no suites")
    return out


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
    if shard in ("1", "2", "3"):
        # In one `make test` an earlier target installed the Web export
        # templates before the suites that need them (live-world's secrets
        # test copies them into its sandbox HOME). A shard can't rely on
        # target order, so every Godot shard installs them first (cached).
        rc = subprocess.call(["scripts/ci/install-godot.sh", "--templates"], cwd=ROOT,
                             stdout=subprocess.DEVNULL)
        if rc != 0:
            return rc
    if shard in ("1", "2", "3"):
        # Same reason: in one `make test` the earlier targets had already run
        # npm ci in every package (gamehost's typecheck reads server/auth's
        # node_modules). app-test-deps installs them all (npm cache in CI).
        # Since T-15h suites run in Makefile order, so shard 1 needs it too
        # (`make test` itself lists app-test-deps first).
        rc = subprocess.call(["make", "app-test-deps"], cwd=ROOT)
        if rc != 0:
            return rc
    rc = subprocess.call(["make", *targets], cwd=ROOT)
    if rc != 0:
        return rc
    if shard in ("1", "py"):
        return subprocess.call(PYTHON_SUITE, cwd=ROOT)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
