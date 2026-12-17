#!/usr/bin/env python3
"""Make a Godot game folder fit BuildParty's web pipeline (T-08).

Usage: normalize.py games/<name> [--check]

Run after a genre kit is copied into games/<name>/:

- Stretch mode: a game with no stretch mode renders at its design size in the
  top-left corner of the browser canvas, so on a phone it fills part of the
  screen. Sets window/stretch/mode="canvas_items" and window/stretch/aspect=
  "expand" when the mode is missing or "disabled". A kit that already picked
  "viewport" or "canvas_items" keeps it (pixel-art kits want "viewport"); a
  missing aspect becomes "expand".
- Renderer: the web export needs GL Compatibility (decision 0002).
- Export preset: CI's scripts/ci/export-web.sh exports the preset named
  "Web", single-threaded. A kit's own "Web" preset is set single-threaded;
  otherwise games/smoke's is added after the kit's presets (kept).

--check changes nothing and exits 1 with the problems listed (CI uses
tests/games/test_project_settings.py, which calls problems()).
"""
from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SMOKE_PRESETS = REPO / "games/smoke/export_presets.cfg"
GOOD_MODES = ("canvas_items", "viewport")


def _get(text: str, section: str, key: str) -> str | None:
    sec = _section(text, section)
    if sec is None:
        return None
    m = re.search(rf"^{re.escape(key)}=(.*)$", text[sec[0]:sec[1]], re.M)
    return m.group(1).strip().strip('"') if m else None


def _section(text: str, section: str) -> tuple[int, int] | None:
    m = re.search(rf"^\[{re.escape(section)}\][ \t]*$", text, re.M)
    if not m:
        return None
    nxt = re.search(r"^\[[^\]]+\][ \t]*$", text[m.end():], re.M)
    return m.end(), (m.end() + nxt.start()) if nxt else len(text)


def _set(text: str, section: str, key: str, value: str) -> str:
    line = f'{key}={value}'
    sec = _section(text, section)
    if sec is None:
        return text.rstrip("\n") + f"\n\n[{section}]\n\n{line}\n"
    start, end = sec
    body = text[start:end]
    pat = re.compile(rf"^{re.escape(key)}=.*$", re.M)
    if pat.search(body):
        body = pat.sub(line, body, count=1)
    else:
        body = body.rstrip("\n") + f"\n{line}\n" + ("\n" if end < len(text) else "")
        if not body.startswith("\n"):
            body = "\n" + body
    return text[:start] + body + text[end:]


def problems(game: Path) -> list[str]:
    """What is wrong with games/<name> for the web pipeline (empty when fine)."""
    proj = game / "project.godot"
    if not proj.is_file():
        return [f"{proj}: missing"]
    text = proj.read_text(encoding="utf-8")
    out = []
    mode = _get(text, "display", "window/stretch/mode")
    if mode not in GOOD_MODES:
        out.append(f'{proj}: window/stretch/mode is {mode or "unset"}; set "canvas_items" (or "viewport") '
                   "so the game fills a phone screen")
    elif _get(text, "display", "window/stretch/aspect") is None:
        out.append(f'{proj}: window/stretch/aspect is unset; set "expand"')
    if _get(text, "rendering", "renderer/rendering_method") != "gl_compatibility":
        out.append(f'{proj}: renderer/rendering_method must be "gl_compatibility" for the web export')
    presets = game / "export_presets.cfg"
    ptext = presets.read_text(encoding="utf-8") if presets.is_file() else ""
    if not re.search(r'^name="Web"$', ptext, re.M) or "variant/thread_support=false" not in ptext:
        out.append(f'{presets}: needs a single-threaded "Web" preset (copy games/smoke/export_presets.cfg)')
    return out


def normalize(game: Path) -> list[str]:
    """Fix games/<name> in place. Returns what changed."""
    proj = game / "project.godot"
    text = proj.read_text(encoding="utf-8")
    changed = []
    if _get(text, "display", "window/stretch/mode") not in GOOD_MODES:
        text = _set(text, "display", "window/stretch/mode", '"canvas_items"')
        text = _set(text, "display", "window/stretch/aspect", '"expand"')
        changed.append("stretch mode canvas_items, aspect expand")
    elif _get(text, "display", "window/stretch/aspect") is None:
        text = _set(text, "display", "window/stretch/aspect", '"expand"')
        changed.append("stretch aspect expand")
    if _get(text, "rendering", "renderer/rendering_method") != "gl_compatibility":
        text = _set(text, "rendering", "renderer/rendering_method", '"gl_compatibility"')
        text = _set(text, "rendering", "renderer/rendering_method.mobile", '"gl_compatibility"')
        changed.append("renderer gl_compatibility")
    feats = _get(text, "application", "config/features")
    if feats is not None and "GL Compatibility" not in feats:
        names = [n for n in re.findall(r'"([^"]+)"', feats) if n not in ("Forward Plus", "Mobile")]
        names.append("GL Compatibility")
        text = _set(text, "application", "config/features",
                    "PackedStringArray(" + ", ".join(f'"{n}"' for n in names) + ")")
    proj.write_text(text, encoding="utf-8")
    if any("export_presets" in p for p in problems(game)):
        changed.append(_fix_presets(game / "export_presets.cfg"))
    return changed


def _fix_presets(path: Path) -> str:
    """Keep the kit's own presets: make its "Web" preset single-threaded, or add ours."""
    if not path.is_file():
        shutil.copyfile(SMOKE_PRESETS, path)
        return "Web export preset from games/smoke"
    text = path.read_text(encoding="utf-8")
    web = re.search(r'^\[preset\.(\d+)\]$(?:(?!^\[preset\.\d+\]$)[\s\S])*?^name="Web"$', text, re.M)
    if web:
        n = web.group(1)
        if _section(text, f"preset.{n}.options") is None:
            text = text.rstrip("\n") + f"\n\n[preset.{n}.options]\n\nvariant/thread_support=false\n"
        else:
            text = _set(text, f"preset.{n}.options", "variant/thread_support", "false")
        path.write_text(text, encoding="utf-8")
        return f"Web preset {n} set single-threaded"
    nums = [int(x) for x in re.findall(r"^\[preset\.(\d+)\]$", text, re.M)]
    n = max(nums) + 1 if nums else 0
    ours = SMOKE_PRESETS.read_text(encoding="utf-8").replace("[preset.0]", f"[preset.{n}]").replace(
        "[preset.0.options]", f"[preset.{n}.options]")
    path.write_text(text.rstrip("\n") + "\n\n" + ours, encoding="utf-8")
    return f"Web export preset from games/smoke added as preset.{n}"


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    game = Path(args[0])
    if "--check" in argv:
        found = problems(game)
        for p in found:
            print(p, file=sys.stderr)
        return 1 if found else 0
    for c in normalize(game):
        print(f"normalize: {c}")
    left = problems(game)
    for p in left:
        print(p, file=sys.stderr)
    return 1 if left else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
