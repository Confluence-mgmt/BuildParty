#!/usr/bin/env python3
"""Copy the shared Reload module into a game (T-20 hot reload).

Usage: sync_reload.py <game dir> [--register] [--check]
       sync_reload.py --all [--check]

Godot cannot load res:// files from outside a project, so each game carries a
copy of games/_shared/reload/*.gd in addons/bp_reload/. games/_shared/reload/
is the source of truth; never edit a copy. --register also adds the autoload
line right after Net in project.godot:
    Reload="*res://addons/bp_reload/reload.gd"
--all updates every game or kit that already has addons/bp_reload/. --check
changes nothing and exits 1 when a copy differs or the autoload is missing
(tests/games/test_reload_copies.py runs it in `make test`).
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SOURCE = REPO / "games/_shared/reload"
DEST = "addons/bp_reload"
AUTOLOAD = 'Reload="*res://addons/bp_reload/reload.gd"'
NET_LINE = re.compile(r'^Net="\*res://addons/bp_net/net\.gd"$', re.M)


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
        out.append(f"{game.name}: {DEST}/{name} is not in games/_shared/reload")
    for f in source_files():
        copy = dest / f.name
        if copy.is_file() and copy.read_bytes() != f.read_bytes():
            out.append(f"{game.name}: {DEST}/{f.name} differs from games/_shared/reload/{f.name}")
    if AUTOLOAD not in (game / "project.godot").read_text().splitlines():
        out.append(f"{game.name}: project.godot lacks {AUTOLOAD}")
    return out


def sync(game: Path) -> None:
    dest = game / DEST
    dest.mkdir(parents=True, exist_ok=True)
    for stale in dest.glob("*.gd"):
        if not (SOURCE / stale.name).is_file():
            stale.unlink()
    for f in source_files():
        (dest / f.name).write_bytes(f.read_bytes())


def register(game: Path) -> None:
    """Adds the Reload autoload after Net (Net must be registered first)."""
    path = game / "project.godot"
    text = path.read_text()
    if AUTOLOAD in text.splitlines():
        return
    m = NET_LINE.search(text)
    if not m:
        raise SystemExit(f"{path}: register the Net autoload first (scripts/game/sync_net.py)")
    path.write_text(text[: m.end()] + "\n" + AUTOLOAD + text[m.end():])


def games_with_reload() -> list[Path]:
    found = [*(REPO / "games").glob(f"*/{DEST}"), *(REPO / "games").glob(f"_kits/*/{DEST}")]
    return sorted(p.parent.parent for p in found if p.is_dir())


def main(argv: list[str]) -> int:
    check = "--check" in argv
    reg = "--register" in argv
    rest = [a for a in argv if a not in ("--check", "--register")]
    if rest == ["--all"]:
        games = games_with_reload()
    elif len(rest) == 1 and (Path(rest[0]) / "project.godot").is_file():
        games = [Path(rest[0]).resolve()]
    else:
        print(__doc__, file=sys.stderr)
        return 64
    if check:
        found = [p for g in games for p in problems(g)]
        for p in found:
            print(p, file=sys.stderr)
        return 1 if found else 0
    for g in games:
        sync(g)
        if reg:
            register(g)
        print(f"synced {DEST} into {g}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
