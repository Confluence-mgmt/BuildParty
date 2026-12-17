#!/usr/bin/env python3
"""Assemble the preview site: one folder per game plus an index page.

Usage: build_site.py --out site smoke=path/to/web-export [pong=...]

Each web export must hold Godot's index.html, index.js, index.wasm and
index.pck (what scripts/ci/export-web.sh writes). The site gets:

  site/index.html      list of games, links to ./<game>/
  site/<game>/...      the export, unchanged
  site/_headers        Cloudflare Pages headers (COOP/COEP off unless
                       BP_PREVIEW_COOP_COEP=1, see docs/decisions/0005)
"""
from __future__ import annotations

import argparse
import html
import os
import re
import shutil
import sys
from pathlib import Path

GODOT_FILES = ("index.html", "index.js", "index.wasm", "index.pck")
NAME = re.compile(r"^[a-z0-9][a-z0-9_-]*$")

HEADERS_OFF = """\
# Cloudflare Pages headers for the BuildParty preview site.
#
# Our Godot web exports are single-threaded (variant/thread_support=false),
# which need no special headers and work on every phone browser. A threaded
# export needs cross-origin isolation (SharedArrayBuffer). To turn it on, set
# BP_PREVIEW_COOP_COEP=1 for scripts/preview/build_site.py, which writes:
#
# /*
#   Cross-Origin-Opener-Policy: same-origin
#   Cross-Origin-Embedder-Policy: require-corp
#
# See docs/decisions/0005-preview-hosting.md.
/*
  X-Content-Type-Options: nosniff
"""

HEADERS_ON = """\
# Cloudflare Pages headers for the BuildParty preview site.
# COOP/COEP ON (BP_PREVIEW_COOP_COEP=1): needed by threaded Godot web exports.
# See docs/decisions/0005-preview-hosting.md.
/*
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
"""

INDEX = """\
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BuildParty previews</title>
<style>
  body {{ font: 18px/1.5 system-ui, sans-serif; margin: 0; padding: 24px; background: #111; color: #eee; }}
  h1 {{ font-size: 24px; margin: 0 0 16px; }}
  ul {{ list-style: none; padding: 0; margin: 0; }}
  li a {{ display: block; padding: 16px; margin: 0 0 12px; border-radius: 12px; background: #2a2a3a;
         color: #fff; text-decoration: none; font-weight: 600; }}
  p {{ color: #999; font-size: 14px; }}
</style>
</head>
<body>
<h1>BuildParty previews</h1>
<ul>
{items}
</ul>
<p>{footer}</p>
</body>
</html>
"""


def fail(msg: str) -> None:
    print(f"FAIL: {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("games", nargs="+", help="name=path/to/web-export")
    args = ap.parse_args()

    games: list[tuple[str, Path]] = []
    for spec in args.games:
        name, sep, path = spec.partition("=")
        if not sep or not NAME.match(name):
            fail(f"bad game spec {spec!r}: want name=path, name in [a-z0-9_-]")
        web = Path(path)
        for f in GODOT_FILES:
            if not (web / f).is_file():
                fail(f"{name}: {web / f} missing (is it a Godot web export?)")
        games.append((name, web))

    out: Path = args.out
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for name, web in sorted(games):
        shutil.copytree(web, out / name)

    items = "\n".join(
        f'  <li><a href="./{n}/">{html.escape(n)}</a></li>' for n, _ in sorted(games))
    footer = html.escape(os.environ.get("BP_PREVIEW_FOOTER", ""))
    (out / "index.html").write_text(INDEX.format(items=items, footer=footer))
    coop = os.environ.get("BP_PREVIEW_COOP_COEP", "") == "1"
    (out / "_headers").write_text(HEADERS_ON if coop else HEADERS_OFF)
    print(f"Site in {out}: {', '.join(n for n, _ in sorted(games))} (COOP/COEP {'on' if coop else 'off'})")


if __name__ == "__main__":
    main()
