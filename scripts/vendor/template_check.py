#!/usr/bin/env python3
"""Headless import, check and short run of a Summer template on stock Godot.

  template_check.py <slug|project-dir> [...]

Uses $GODOT_BIN if set; otherwise T-02's pinned stock Godot
(scripts/ci/godot-version), installed by scripts/ci/install-godot.sh into the
shared cache.
Steps, on a scratch copy of vendor/summer/templates/<slug>:
  1. godot --headless --import
  2. Genex's check script (loads every script, scene and resource)
  3. godot --headless --quit-after 180 (plays the main scene for 3 s)
A template passes when every step exits 0 and no script or parse error is
printed. Prints one JSON line per template; exit 1 if any fails.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INSTALL_GODOT = ROOT / "scripts/ci/install-godot.sh"
GODOT_VERSION = (ROOT / "scripts/ci/godot-version").read_text().strip() + "-stable"
CHECK_SCRIPT = ROOT / "vendor/genex/src/plugins/godot/scripts/genex_check.gd"
TEMPLATES = ROOT / "vendor/summer/templates"
# Script and parse errors mean the template does not work on this engine.
FATAL = re.compile(r"SCRIPT ERROR|Parse Error|Failed to load script|Identifier .* not declared")


def godot_bin() -> Path:
    """$GODOT_BIN, else T-02's pinned stock Godot (installed into the shared cache)."""
    if os.environ.get("GODOT_BIN"):
        return Path(os.environ["GODOT_BIN"])
    p = subprocess.run(["bash", str(INSTALL_GODOT)], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"{INSTALL_GODOT.name} failed ({p.returncode}):\n{p.stderr}")
    return Path(p.stdout.strip().splitlines()[-1])


def run(cmd: list[str], timeout: int) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired as e:
        partial = (e.stdout or b"").decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        return 124, partial + f"\nTIMEOUT after {timeout}s"
    return p.returncode, p.stdout + p.stderr


def check(slug: str, godot: Path) -> dict:
    with tempfile.TemporaryDirectory() as t:
        src = Path(slug) if Path(slug).is_dir() else TEMPLATES / slug
        project = Path(t) / src.name
        shutil.copytree(src, project, ignore=shutil.ignore_patterns(".godot"))
        g = [str(godot), "--headless", "--path", str(project)]
        steps = {
            "import": run(g + ["--import"], 900),
            "check": run(g + ["-s", str(CHECK_SCRIPT)], 300),
            "run": run(g + ["--quit-after", "180"], 120),
        }
    loaded = re.search(r"GENEX_CHECKED (\d+)", steps["check"][1])
    errors = [ln for _, out in steps.values() for ln in out.splitlines() if FATAL.search(ln)]
    ok = all(code == 0 for code, _ in steps.values()) and bool(loaded) and not errors
    return {
        "template": slug,
        "godot": GODOT_VERSION if not os.environ.get("GODOT_BIN") else os.environ["GODOT_BIN"],
        "ok": ok,
        "exit": {k: v[0] for k, v in steps.items()},
        "loaded": int(loaded.group(1)) if loaded else 0,
        "errors": errors[:10],
    }


def main(argv: list[str]) -> int:
    godot = godot_bin()
    results = [check(slug, godot) for slug in argv]
    for r in results:
        print(json.dumps(r))
    return 0 if all(r["ok"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
