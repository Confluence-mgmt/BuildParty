#!/usr/bin/env python3
"""Fetch, check and verify borrowed code under vendor/.

Every source is pinned in vendor/sources.json to a full commit SHA. Each file
we copy is recorded with its git blob id in vendor/manifests/<name>.tsv, so the
copy can be proven byte-identical to upstream without network (``check``) and
the manifest can be proven to match upstream (``check --upstream``).

Usage:
  sync.py fetch <name|all>      copy the pinned files into vendor/ and rewrite the manifest
  sync.py check [--upstream]    verify vendored files against manifests (and upstream)
  sync.py list                  print sources, policy and commit

Sources with policy "on-demand" (large Summer templates) are not committed:
``fetch`` puts them in their dest folder, which .gitignore excludes.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "vendor" / "sources.json"
MANIFESTS = ROOT / "vendor" / "manifests"
ALLOWED_LICENSES = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "CC-BY-4.0"}
# Text every copy of an allowed license contains (case-insensitive, all must match).
LICENSE_SIGNATURES = {
    "MIT": [r"permission is hereby granted, free of charge"],
    "Apache-2.0": [r"apache license", r"version 2\.0"],
    "BSD-2-Clause": [r"redistribution and use in source and binary forms"],
    "BSD-3-Clause": [r"redistribution and use in source and binary forms", r"neither the name"],
    "CC0-1.0": [r"\bcc0\b"],
    "CC-BY-4.0": [r"cc[- ]by[- ]4\.0|creative commons attribution 4\.0"],
}


def load_sources() -> list[dict]:
    return json.loads(SOURCES.read_text())["sources"]


def source(name: str) -> dict:
    for s in load_sources():
        if s["name"] == name:
            return s
    raise SystemExit(f"unknown source {name!r}; see `sync.py list`")


def license_ids(s: dict) -> list[str]:
    """'MIT + CC-BY-4.0' -> ['MIT', 'CC-BY-4.0']."""
    return [p.strip() for p in s["license"].split("+")]


def blob_id(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def manifest_path(s: dict) -> Path:
    return MANIFESTS / f"{s['name']}.tsv"


def read_manifest(s: dict) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in manifest_path(s).read_text().splitlines():
        if line and not line.startswith("#"):
            blob, path = line.split("\t", 1)
            out[path] = blob
    return out


def git(*args: str, cwd: Path) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, check=True, capture_output=True, text=True
    ).stdout


def shallow(s: dict, tmp: Path, blobs: bool) -> Path:
    repo = tmp / "repo"
    repo.mkdir()
    git("init", "-q", cwd=repo)
    git("remote", "add", "origin", s["repo"], cwd=repo)
    extra = [] if blobs else ["--filter=blob:none"]
    git("fetch", "-q", "--depth", "1", *extra, "origin", s["commit"], cwd=repo)
    return repo


def upstream_tree(s: dict, repo: Path) -> dict[str, str]:
    """Blob ids of the pinned paths at the pinned commit, keyed by path."""
    out = git("ls-tree", "-r", "--full-tree", s["commit"], "--", *s["paths"], cwd=repo)
    tree: dict[str, str] = {}
    for line in out.splitlines():
        meta, path = line.split("\t", 1)
        mode, kind, blob = meta.split()
        if kind != "blob" or mode == "120000":
            raise SystemExit(f"{s['name']}: {path} is a {kind}/{mode}; only regular files can be vendored")
        tree[path] = blob
    return tree


def fetch(s: dict) -> None:
    dest = ROOT / s["dest"]
    with tempfile.TemporaryDirectory() as t:
        repo = shallow(s, Path(t), blobs=True)
        tree = upstream_tree(s, repo)
        archive = subprocess.run(
            ["git", "archive", "--format=tar", s["commit"], "--", *s["paths"]],
            cwd=repo, check=True, capture_output=True,
        ).stdout
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(dest, filter="data")
    if s["policy"] == "vendored":
        MANIFESTS.mkdir(parents=True, exist_ok=True)
        lines = [f"# {s['name']} {s['repo']} @ {s['commit']}"]
        lines += [f"{blob}\t{path}" for path, blob in sorted(tree.items())]
        manifest_path(s).write_text("\n".join(lines) + "\n")
    print(f"fetched {s['name']} @ {s['commit'][:12]}: {len(tree)} files -> {s['dest']}")


def nested_dests(s: dict) -> list[Path]:
    """Dest folders of other sources that live inside this source's dest."""
    mine = (ROOT / s["dest"]).resolve()
    out = []
    for other in load_sources():
        d = (ROOT / other["dest"]).resolve()
        if other["name"] != s["name"] and mine in d.parents:
            out.append(d)
    return out


def matches(lid: str, text: str) -> bool:
    return all(re.search(p, text, re.IGNORECASE) for p in LICENSE_SIGNATURES.get(lid, [r"(?!)"]))


def license_text_errors(s: dict, dest: Path) -> list[str]:
    """The license files must actually say what sources.json declares."""
    errors: list[str] = []
    texts = {}
    for lic in s["license_files"]:
        f = dest / lic
        if f.is_file():
            texts[lic] = f.read_text(errors="ignore")
    if not texts:
        return [f"{s['name']}: no license file to read"]
    ids = license_ids(s)
    main = texts.get(s["license_files"][0], "")
    if not matches(ids[0], main):
        errors.append(f"{s['name']}: {s['license_files'][0]} does not read as {ids[0]}")
    for lid in ids[1:]:
        if not any(matches(lid, t) for t in texts.values()):
            errors.append(f"{s['name']}: no license file reads as {lid}")
    return errors


def check_offline(s: dict) -> list[str]:
    errors: list[str] = []
    dest = ROOT / s["dest"]
    if not manifest_path(s).is_file():
        return [f"{s['name']}: no manifest {manifest_path(s).relative_to(ROOT)}"]
    manifest = read_manifest(s)
    for path, blob in manifest.items():
        f = dest / path
        if not f.is_file():
            errors.append(f"{s['name']}: missing {f.relative_to(ROOT)}")
        elif blob_id(f.read_bytes()) != blob:
            errors.append(f"{s['name']}: {f.relative_to(ROOT)} differs from upstream")
    local = set(s.get("local_files", []))
    skip = nested_dests(s)
    for f in dest.rglob("*"):
        if not f.is_file() or any(d in f.resolve().parents for d in skip):
            continue
        rel = f.relative_to(dest).as_posix()
        if rel not in manifest and rel not in local:
            errors.append(f"{s['name']}: {f.relative_to(ROOT)} is not in the manifest or local_files")
    for lic in s["license_files"]:
        if lic not in manifest:
            errors.append(f"{s['name']}: license file {lic} is not vendored")
    for lid in license_ids(s):
        if lid not in ALLOWED_LICENSES:
            errors.append(f"{s['name']}: license {lid} is not allowed")
    errors += license_text_errors(s, dest)
    return errors


def check_upstream(s: dict) -> list[str]:
    with tempfile.TemporaryDirectory() as t:
        tree = upstream_tree(s, shallow(s, Path(t), blobs=False))
    manifest = read_manifest(s)
    if tree == manifest:
        return []
    diff = sorted(set(tree.items()) ^ set(manifest.items()))
    return [f"{s['name']}: manifest differs from upstream at {p}" for p, _ in diff[:20]]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("name")
    c = sub.add_parser("check")
    c.add_argument("--upstream", action="store_true")
    sub.add_parser("list")
    a = ap.parse_args(argv)

    if a.cmd == "list":
        for s in load_sources():
            print(f"{s['name']:45} {s['policy']:10} {s['commit'][:12]} {s['license']}")
        return 0
    if a.cmd == "fetch":
        todo = [s for s in load_sources() if s["policy"] == "vendored"] if a.name == "all" else [source(a.name)]
        for s in todo:
            fetch(s)
        return 0
    errors: list[str] = []
    for s in load_sources():
        if s["policy"] != "vendored":
            continue
        errors += check_offline(s)
        if a.upstream:
            errors += check_upstream(s)
    for e in errors:
        print(e, file=sys.stderr)
    print("vendor check: " + ("FAILED" if errors else "ok"))
    return 1 if errors else 0


if __name__ == "__main__":
    os.chdir(ROOT)
    sys.exit(main(sys.argv[1:]))
