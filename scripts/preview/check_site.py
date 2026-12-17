#!/usr/bin/env python3
"""Fail unless a preview site serves its index and every game's files.

Usage: check_site.py BASE_URL game [game...] [--attempts N] [--delay S]

Fetches BASE_URL/, then for each game /<game>/ and every file that
BASE_URL/manifest.json lists for it (written by build_site.py; big files are
<name>.gz there). A missing manifest counts as a failure (retried), since
build_site.py always writes one. Any non-200 fails. Retries cover the few seconds a fresh
Cloudflare Pages deployment can take to reach every edge.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request

FILES = ("", "index.js", "index.wasm", "index.pck")


def status(url: str) -> int:
    req = urllib.request.Request(url, headers={"User-Agent": "buildparty-preview-check"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            res.read()
            return res.status
    except urllib.error.HTTPError as err:
        return err.code
    except (urllib.error.URLError, TimeoutError, ConnectionError) as err:
        print(f"  {url}: {err}")
        return 0


def load_manifest(url: str) -> dict | None:
    req = urllib.request.Request(url, headers={"User-Agent": "buildparty-preview-check"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.loads(res.read())
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError):
        return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("games", nargs="+")
    ap.add_argument("--attempts", type=int, default=6)
    ap.add_argument("--delay", type=float, default=10)
    args = ap.parse_args()
    base = args.base.rstrip("/")
    bad: list[str] = []
    for attempt in range(1, args.attempts + 1):
        # Read the manifest on every attempt: right after a deploy it may not
        # have reached this edge yet, and without it the gzipped names are unknown.
        manifest = load_manifest(f"{base}/manifest.json")
        urls = [f"{base}/", f"{base}/manifest.json"] if manifest is not None else [f"{base}/"]
        for g in args.games:
            files = manifest.get(g) if manifest else None
            urls += [f"{base}/{g}/"] + [f"{base}/{g}/{f}" for f in (files or FILES[1:])]
        bad = [] if manifest is not None else [f"no manifest {base}/manifest.json"]
        for url in urls:
            code = status(url)
            print(f"  {code} {url}")
            if code != 200:
                bad.append(f"{code} {url}")
        if not bad:
            print(f"PASS: {len(urls)} URLs return 200")
            return
        if attempt < args.attempts:
            print(f"Attempt {attempt} failed, retrying in {args.delay:.0f}s")
            time.sleep(args.delay)
    print("FAIL: non-200 responses:\n  " + "\n  ".join(bad), file=sys.stderr)
    sys.exit(1)


if __name__ == "__main__":
    main()
