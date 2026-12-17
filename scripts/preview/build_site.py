#!/usr/bin/env python3
"""Assemble the preview site: one folder per game plus an index page.

Usage: build_site.py --out site smoke=path/to/web-export [pong=...]

Each web export must hold Godot's index.html, index.js, index.wasm and
index.pck (what scripts/ci/export-web.sh writes). The site gets:

  site/index.html      list of games, links to ./<game>/
  site/<game>/...      the export, unchanged
  site/_headers        Cloudflare Pages headers (COOP/COEP off unless
                       BP_PREVIEW_COOP_COEP=1, see docs/decisions/0005)
  site/manifest.json   files each game must serve (read by check_site.py)
  site/studio/         with --app DIR: the static studio page (T-08, app/web/)

Cloudflare Pages rejects files over 25 MiB, and Godot's index.wasm is about
36 MiB. So any .wasm or .pck over BP_PREVIEW_GZIP_OVER_BYTES (default 20 MiB)
ships gzipped as <name>.gz, and bp-gzip-shim.js, loaded before Godot, makes
fetch("<name>") return the decompressed bytes (DecompressionStream). A gzip
still over BP_PREVIEW_PART_BYTES (20 MiB; kits with big assets, T-08b) ships
as <name>.gz.0, <name>.gz.1, ..., which the shim fetches and joins.
"""
from __future__ import annotations

import argparse
import gzip
import json
import html
import os
import re
import shutil
import sys
from pathlib import Path

GODOT_FILES = ("index.html", "index.js", "index.wasm", "index.pck")
PAGES_FILE_LIMIT = 25 * 1024 * 1024
DEFAULT_GZIP_OVER = 20 * 1024 * 1024
DEFAULT_PART_BYTES = 20 * 1024 * 1024  # a gzip bigger than this ships in parts
GZIP_SUFFIXES = (".wasm", ".pck")  # only files Godot loads with fetch()
SHIM = "bp-gzip-shim.js"

SHIM_JS = """\
// BuildParty: serve big Godot files gzipped (Cloudflare Pages caps files at 25 MiB).
// fetch("index.wasm") loads "index.wasm.gz" and returns the decompressed bytes.
// A gzip still over the cap ships in parts ("index.pck.gz.0", ".1", ...), joined here.
(function () {
  var gz = %s;  // file name -> number of parts (0: one .gz file)
  var types = { wasm: "application/wasm", pck: "application/octet-stream" };
  var orig = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || String(input);
    var path = url.split(/[?#]/)[0];
    var base = path.substring(path.lastIndexOf("/") + 1);
    if (!Object.prototype.hasOwnProperty.call(gz, base)) return orig(input, init);
    var query = url.slice(path.length);
    var parts = gz[base];
    var targets = [];
    if (parts > 0) for (var i = 0; i < parts; i++) targets.push(path + ".gz." + i + query);
    else targets.push(path + ".gz" + query);
    var get = function (target) {
      var req = typeof input === "string" || !(input instanceof Request) ? target : new Request(target, input);
      return orig(req, init);
    };
    return Promise.all(targets.map(get)).then(function (all) {
      var bad = all.filter(function (r) { return !r.ok; })[0];
      if (bad) return bad;
      return Promise.all(all.map(function (r) { return r.arrayBuffer(); })).then(function (bufs) {
        var head = new Uint8Array(bufs[0], 0, Math.min(2, bufs[0].byteLength));
        var zipped = head.length === 2 && head[0] === 0x1f && head[1] === 0x8b;
        // If the host already undid the gzip (Content-Encoding), use the bytes as they are.
        var blob = new Blob(bufs);
        var body = zipped ? blob.stream().pipeThrough(new DecompressionStream("gzip")) : blob;
        var type = types[base.split(".").pop()] || "application/octet-stream";
        return new Response(body, { status: 200, headers: { "Content-Type": type } });
      });
    });
  };
})();
"""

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
{studio}<ul>
{items}
</ul>
<p>{footer}</p>
</body>
</html>
"""


def fail(msg: str) -> None:
    print(f"FAIL: {msg}", file=sys.stderr)
    sys.exit(1)


def gzip_big_files(name: str, game: Path, over: int) -> list[str]:
    """Gzip big fetch()-loaded files, inject the shim, return the files to serve."""
    zipped: dict[str, int] = {}
    raw = os.environ.get("BP_PREVIEW_PART_BYTES", str(DEFAULT_PART_BYTES))
    part_bytes = int(raw) if raw.strip().lstrip("-").isdigit() else 0
    if not 0 < part_bytes <= PAGES_FILE_LIMIT:
        fail(f"BP_PREVIEW_PART_BYTES must be a whole number from 1 to {PAGES_FILE_LIMIT}, got {raw!r}")
    for f in sorted(game.iterdir()):
        if f.is_file() and f.suffix in GZIP_SUFFIXES and f.stat().st_size > over:
            data = gzip.compress(f.read_bytes(), compresslevel=9, mtime=0)
            f.unlink()
            if len(data) <= part_bytes:
                f.with_name(f.name + ".gz").write_bytes(data)
                zipped[f.name] = 0
                print(f"{name}: {f.name} gzipped to {len(data) / 2**20:.1f} MiB")
            else:
                n = (len(data) + part_bytes - 1) // part_bytes
                for i in range(n):
                    f.with_name(f"{f.name}.gz.{i}").write_bytes(data[i * part_bytes:(i + 1) * part_bytes])
                zipped[f.name] = n
                print(f"{name}: {f.name} gzipped to {len(data) / 2**20:.1f} MiB in {n} parts")
    if zipped:
        (game / SHIM).write_text(SHIM_JS % json.dumps(zipped, sort_keys=True))
        page = game / "index.html"
        text = page.read_text()
        tag = f'<script src="{SHIM}"></script>'
        if "<head>" not in text:
            fail(f"{name}: index.html has no <head> to inject {SHIM} into")
        page.write_text(text.replace("<head>", f"<head>\n{tag}", 1))
    files = sorted(p.name for p in game.iterdir() if p.is_file())
    for f in files:
        size = (game / f).stat().st_size
        if size > PAGES_FILE_LIMIT:
            fail(f"{name}: {f} is {size / 2**20:.1f} MiB, over the 25 MiB Cloudflare Pages limit even gzipped")
    return files


APP_IGNORE = shutil.ignore_patterns(
    "node_modules", "dist", "party", "legal", "mock", "tests", "test-results", "playwright-report",
    "screenshots", "*.ts", "package.json", "package-lock.json", "tsconfig.json", ".gitignore", "README.md")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--app", type=Path, help="static page folder (app/web) served at /studio/")
    ap.add_argument("games", nargs="+", help="name=path/to/web-export")
    args = ap.parse_args()
    if args.app is not None and not (args.app / "index.html").is_file():
        fail(f"--app {args.app}: no index.html")

    games: list[tuple[str, Path]] = []
    for spec in args.games:
        name, sep, path = spec.partition("=")
        if not sep or not NAME.match(name):
            fail(f"bad game spec {spec!r}: want name=path, name in [a-z0-9_-]")
        if args.app is not None and name == "studio":
            fail("a game named 'studio' would collide with the --app page")
        web = Path(path)
        for f in GODOT_FILES:
            if not (web / f).is_file():
                fail(f"{name}: {web / f} missing (is it a Godot web export?)")
        games.append((name, web))

    out: Path = args.out
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    over = int(os.environ.get("BP_PREVIEW_GZIP_OVER_BYTES", DEFAULT_GZIP_OVER))
    manifest: dict[str, list[str]] = {}
    for name, web in sorted(games):
        dest = out / name
        shutil.copytree(web, dest)
        manifest[name] = gzip_big_files(name, dest, over)


    studio = ""
    if args.app is not None:
        # app/web is also the T-11 React client's project folder: ship only the
        # static studio page, not its sources, installs or build outputs.
        shutil.copytree(args.app, out / "studio", ignore=APP_IGNORE)
        studio = '<p><a href="./studio/">Make a game from one sentence</a></p>\n'
    items = "\n".join(
        f'  <li><a href="./{n}/">{html.escape(n)}</a></li>' for n, _ in sorted(games))
    footer = html.escape(os.environ.get("BP_PREVIEW_FOOTER", ""))
    (out / "index.html").write_text(INDEX.format(items=items, footer=footer, studio=studio))
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    coop = os.environ.get("BP_PREVIEW_COOP_COEP", "") == "1"
    (out / "_headers").write_text(HEADERS_ON if coop else HEADERS_OFF)
    print(f"Site in {out}: {', '.join(n for n, _ in sorted(games))} (COOP/COEP {'on' if coop else 'off'})")


if __name__ == "__main__":
    main()
