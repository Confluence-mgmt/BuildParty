#!/usr/bin/env python3
"""Scripted call-out on a real kit (T-21).

Usage: scripts/ci/callout_check.py games/_kits/<kit> <bp_id> [<out_dir>]

Runs the kit as a rendered client, alone (offline, no server), under a
virtual display. The call-out picker (addons/bp_callout) waits until the node
with that bp_id is on screen, calls it out at its screen position and writes
the call-out JSON (bp_id, scene and script files, world position, marker and
a JPEG screenshot) to <out_dir>/callout.json, then quits. Passes when that
JSON names the node and carries a non-blank screenshot; also saves the
screenshot as <out_dir>/callout.jpg. server/agents/callout's real-Godot
test (`npm run test:godot`) feeds the JSON to the router.

Default out_dir: build/ci/<kit>/callout/. Needs Godot (scripts/ci/install-godot.sh,
or $GODOT) and Xvfb when there is no $DISPLAY (scripts/ci/with-display.sh).
"""
from __future__ import annotations

import base64
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location("mp_check", HERE / "mp_check.py")
mp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mp)


def main(argv: list[str]) -> None:
    if len(argv) not in (2, 3):
        print(__doc__, file=sys.stderr)
        sys.exit(64)
    if not os.environ.get("DISPLAY"):
        os.execv(str(HERE / "with-display.sh"), [str(HERE / "with-display.sh"), sys.executable, __file__, *argv])
    game = Path(argv[0]).resolve()
    bp_id = argv[1]
    if not (game / "addons/bp_callout/callout.gd").is_file():
        mp.fail(f"{game} has no addons/bp_callout (scripts/game/sync_callout.py)")
    out = Path(argv[2]).resolve() if len(argv) == 3 else ROOT / "build/ci" / game.name / "callout"
    out.mkdir(parents=True, exist_ok=True)
    result = out / "callout.json"
    result.unlink(missing_ok=True)
    godot = mp.godot_bin()
    if not (game / ".godot").is_dir():
        subprocess.run([godot, "--headless", "--path", str(game), "--import"], cwd=ROOT, capture_output=True, timeout=300)
    render = ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy"]
    proc = mp.start(
        [godot, *render, "--path", str(game), "--resolution", "960x540", "--",
         f"--callout-object={bp_id}", f"--callout-out={result}", "--callout-quit"],
        out,
    )
    code = mp.wait(proc, "the call-out client", 120)
    log = (out / "log.txt").read_text(errors="replace")
    if code != 0:
        mp.fail(f"the client exited {code}:\n{log[-2000:]}")
    if not result.is_file():
        mp.fail(f"no call-out written (log: {out / 'log.txt'})")
    msg = json.loads(result.read_text())
    if msg.get("type") != "bp-callout" or msg.get("objectId") != bp_id:
        mp.fail(f"the call-out names {msg.get('objectId')!r}, not {bp_id!r}")
    if not str(msg.get("scene") or msg.get("script") or "").startswith("res://"):
        mp.fail("the call-out has no scene or script file")
    shot = str(msg.get("screenshot", ""))
    prefix = "data:image/jpeg;base64,"
    if not shot.startswith(prefix):
        mp.fail("the call-out has no JPEG screenshot")
    jpg = base64.b64decode(shot[len(prefix):])
    if len(jpg) < 2000 or jpg[:3] != b"\xff\xd8\xff":
        mp.fail(f"the screenshot is not a real JPEG ({len(jpg)} bytes)")
    (out / "callout.jpg").write_bytes(jpg)
    print(f"PASS: call-out on {bp_id} in {game.name}: {msg.get('scene') or msg.get('script')}, "
          f"marker {msg['marker']}, screenshot {len(jpg)} bytes -> {out}")


if __name__ == "__main__":
    main(sys.argv[1:])
