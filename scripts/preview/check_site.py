#!/usr/bin/env python3
"""Fail unless a preview site serves its index and every game's files.

Usage: check_site.py BASE_URL game [game...] [--attempts N] [--delay S]

Fetches BASE_URL/, then for each game /<game>/, index.js, index.wasm and
index.pck. Any non-200 fails. Retries cover the few seconds a fresh
Cloudflare Pages deployment can take to reach every edge.
"""
from __future__ import annotations

import argparse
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


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("games", nargs="+")
    ap.add_argument("--attempts", type=int, default=6)
    ap.add_argument("--delay", type=float, default=10)
    args = ap.parse_args()
    base = args.base.rstrip("/")
    urls = [f"{base}/"] + [f"{base}/{g}/{f}" for g in args.games for f in FILES]

    bad: list[str] = []
    for attempt in range(1, args.attempts + 1):
        bad = []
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
