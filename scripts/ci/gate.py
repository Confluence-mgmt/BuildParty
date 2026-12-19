#!/usr/bin/env python3
"""T-15e: the `ci` gate's verdict. Reads the `needs` context as JSON from
$NEEDS (toJSON(needs) in ci.yml). Every job must succeed, except that a job
may be skipped when the change filter (the `games` job's outputs) said its
suite was not needed for this PR. A missing flag never allows a skip."""
from __future__ import annotations

import json
import os
import sys

# Job -> the `games` output that must be "false" for a skip to count as a pass.
SKIPPABLE = {
    "godot-import": "godot", "godot-test": "godot", "web-export": "godot",
    "screenshot": "godot", "check-local": "godot",
    "image": "heavy", "party-e2e": "heavy", "world-e2e": "heavy", "remix-e2e": "heavy", "m5-e2e": "heavy",
}


def verdict(needs: dict) -> list[str]:
    games = needs.get("games") or {}
    flags = (games.get("outputs") or {}) if games.get("result") == "success" else {}
    bad = []
    for job, info in sorted(needs.items()):
        result = info.get("result")
        if result == "success":
            continue
        flag = SKIPPABLE.get(job)
        if result == "skipped" and flag and flags.get(flag) == "false":
            print(f"{job}: skipped (not needed: {flag}=false)")
            continue
        bad.append(f"{job}: {result}")
    return bad


def main() -> int:
    needs = json.loads(os.environ.get("NEEDS") or "{}")
    if not needs:
        print("No job results (NEEDS empty).")
        return 1
    print("Job results: " + ", ".join(f"{k}={v.get('result')}" for k, v in sorted(needs.items())))
    bad = verdict(needs)
    if bad:
        print("A required job did not pass: " + "; ".join(bad))
        return 1
    print("All gates passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
