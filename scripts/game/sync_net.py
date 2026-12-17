#!/usr/bin/env python3
"""Copy the shared Net module into a game (T-18).

Usage: sync_net.py games/<name> [--check]
       sync_net.py --all [--check]

Godot cannot load res:// files from outside a project, so each game carries a
copy of games/_shared/net/*.gd in addons/bp_net/. games/_shared/net/ is the
source of truth; never edit a copy. --all updates every game that already has
addons/bp_net/. --check changes nothing and exits 1 when a copy differs
(tests/games/test_net_copies.py runs it in `make test`).

A game also needs the autoload line in project.godot:
    [autoload]
    Net="*res://addons/bp_net/net.gd"
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SOURCE = REPO / "games/_shared/net"
DEST = "addons/bp_net"


def source_files() -> list[Path]:
    return sorted(SOURCE.glob("*.gd"))


def problems(game: Path) -> list[str]:
    out = []
    dest = game / DEST
    want = {f.name for f in source_files()}
    have = {f.name for f in dest.glob("*.gd")} if dest.is_dir() else set()
    for name in sorted(want - have):
        out.append(f"{game.name}: {DEST}/{name} missing")
    for name in sorted(have - want):
        out.append(f"{game.name}: {DEST}/{name} is not in games/_shared/net")
    for f in source_files():
        copy = dest / f.name
        if copy.is_file() and copy.read_bytes() != f.read_bytes():
            out.append(f"{game.name}: {DEST}/{f.name} differs from games/_shared/net/{f.name}")
    return out


def sync(game: Path) -> None:
    dest = game / DEST
    dest.mkdir(parents=True, exist_ok=True)
    for stale in dest.glob("*.gd"):
        if not (SOURCE / stale.name).is_file():
            stale.unlink()
    for f in source_files():
        (dest / f.name).write_bytes(f.read_bytes())


def games_with_net() -> list[Path]:
    # Games sit at games/<name>/, kits (T-19) at games/_kits/<kit>/.
    found = [*(REPO / "games").glob(f"*/{DEST}"), *(REPO / "games").glob(f"_kits/*/{DEST}")]
    return sorted(p.parent.parent for p in found if p.is_dir())


def main(argv: list[str]) -> int:
    check = "--check" in argv
    args = [a for a in argv if a != "--check"]
    if args == ["--all"]:
        games = games_with_net()
    elif len(args) == 1 and (Path(args[0]) / "project.godot").is_file():
        games = [Path(args[0]).resolve()]
    else:
        print(__doc__, file=sys.stderr)
        return 64
    found = []
    for game in games:
        if check:
            found += problems(game)
        else:
            sync(game)
            print(f"synced {DEST} into {game.relative_to(REPO)}")
    for p in found:
        print(f"FAIL: {p}", file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
