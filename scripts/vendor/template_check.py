#!/usr/bin/env python3
"""Headless import, check and short run of a Summer template on stock Godot.

  template_check.py <slug|project-dir> [...]

Uses $GODOT_BIN if set (T-02's CI job can point it at its pinned build);
otherwise downloads the official stock Godot below once into ~/.cache.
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
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GODOT_VERSION = "4.8-stable"
GODOT_URL = (
    f"https://github.com/godotengine/godot/releases/download/{GODOT_VERSION}/"
    f"Godot_v{GODOT_VERSION}_linux.x86_64.zip"
)
CHECK_SCRIPT = ROOT / "vendor/genex/src/plugins/godot/scripts/genex_check.gd"
TEMPLATES = ROOT / "vendor/summer/templates"
# Script and parse errors mean the template does not work on this engine.
FATAL = re.compile(r"SCRIPT ERROR|Parse Error|Failed to load script|Identifier .* not declared")


def godot_bin() -> Path:
    if os.environ.get("GODOT_BIN"):
        return Path(os.environ["GODOT_BIN"])
    cache = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "buildparty" / "godot"
    exe = cache / f"Godot_v{GODOT_VERSION}_linux.x86_64"
    if not exe.is_file():
        cache.mkdir(parents=True, exist_ok=True)
        archive = cache / "godot.zip"
        urllib.request.urlretrieve(GODOT_URL, archive)
        with zipfile.ZipFile(archive) as z:
            z.extract(exe.name, cache)
        archive.unlink()
        exe.chmod(0o755)
    return exe


def run(cmd: list[str], timeout: int) -> tuple[int, str]:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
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
