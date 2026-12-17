#!/usr/bin/env python3
"""Kit convergence check (T-19): 1 headless server, 2 clients, all views agree.

Usage: scripts/ci/kit_check.py games/_kits/<kit>

1. Starts the kit as a headless server with a random party token.
2. Two clients (rendered under a virtual display, with touch controls shown,
   so their screenshots show the phone layout) join with the token. The kit's
   addons/bp_kit/ci_driver.gd runs the script: each client pushes the
   direction from <kit>/kit/ci.json ("dirs") for 1.5 s, the server freezes
   the world (players, enemies, platforms), and 1 s later every process
   writes what it sees (world.state()).
3. A third, late client joins 1 s after go, when the first two have already
   changed the world (ci.json "expect_true" names a server-decided change,
   such as a coin taken; "expect_nonempty" names lists the server fills,
   such as spawned enemies), so it must catch up on state it never saw
   change. The server keeps the world as it was when the late hero appeared
   ("at_late_join"): every "expect_true" path must already be true there
   (the change came before the late client), and true in the late client's
   own final view (it sees the coin gone).
4. Passes when every client sees the same players at the same positions as
   the server (0.5 px or units), the same WorldState (get_state(), floats
   within the same tolerance), every "expect_true" path is true and every
   "expect_nonempty" path is non-empty on the server, each of the first two players moved at least "min_move_px" from
   where it stood at go, no process logged an error, and the two rendered
   clients saved non-blank screenshots.

Outputs in build/ci/<kit>/kit/: server/, client1/, client2/, late/
(state.json, log, screenshot.png). Needs Godot (scripts/ci/install-godot.sh, or $GODOT) and
Xvfb when there is no $DISPLAY (scripts/ci/with-display.sh).
"""
from __future__ import annotations

import importlib.util
import json
import math
import os
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location("mp_check", HERE / "mp_check.py")
mp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mp)

TOLERANCE = 0.5
# Godot's exit leak report, printed after the game quits; not a game error
# (same rule as T-08b's bp_fail_on_errors).
EXIT_LEAK = "resources still in use at exit"


def diff(a: object, b: object, path: str = "") -> str | None:
    """First difference between two JSON values (numbers within TOLERANCE)."""
    if isinstance(a, bool) or isinstance(b, bool):
        return None if a == b else f"{path}: {a!r} != {b!r}"
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return None if math.isclose(a, b, abs_tol=TOLERANCE) else f"{path}: {a} != {b}"
    if isinstance(a, dict) and isinstance(b, dict):
        if set(a) != set(b):
            return f"{path}: keys {sorted(set(a) ^ set(b))} differ"
        for k in a:
            d = diff(a[k], b[k], f"{path}.{k}")
            if d:
                return d
        return None
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return f"{path}: length {len(a)} != {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            d = diff(x, y, f"{path}[{i}]")
            if d:
                return d
        return None
    return None if a == b else f"{path}: {a!r} != {b!r}"


def lookup(state: dict, path: str) -> object:
    """state["a"]["b"] for "a.b" (None when missing)."""
    for key in path.split("."):
        if not isinstance(state, dict) or key not in state:
            return None
        state = state[key]
    return state


def wait_for_line(log: Path, text: str, proc: subprocess.Popen, seconds: float) -> None:
    end = time.time() + seconds
    while time.time() < end:
        if proc.poll() is not None:
            mp.fail(f"server exited early with {proc.returncode}")
        if log.is_file() and text in log.read_text(errors="replace"):
            return
        time.sleep(0.05)
    mp.fail(f"no '{text}' in {log} within {seconds:.0f} s")


def errors_in(log: Path) -> list[str]:
    return [e for e in mp.errors_in(log) if EXIT_LEAK not in e]


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 64
    kit = (ROOT / argv[0]).resolve()
    if not (kit / "project.godot").is_file():
        mp.fail(f"{kit} has no project.godot")
    config = json.loads((kit / "kit/ci.json").read_text())
    dirs = config.get("dirs", ["right", "left"])
    min_move = float(config.get("min_move_px", 40))
    expect_true = config.get("expect_true", [])
    expect_nonempty = config.get("expect_nonempty", [])
    if not os.environ.get("DISPLAY"):
        os.execv(str(HERE / "with-display.sh"),
                 [str(HERE / "with-display.sh"), sys.executable, __file__, *argv])
    godot = mp.godot_bin()
    if not (kit / ".godot/global_script_class_cache.cfg").is_file():
        subprocess.run([str(HERE / "import.sh"), str(kit)], check=True)
    out = ROOT / "build/ci" / kit.name / "kit"
    shutil.rmtree(out, ignore_errors=True)
    port = mp.free_port()
    token = secrets.token_urlsafe(16)
    base = [godot, "--path", str(kit)]
    render = ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy"]

    server = mp.start(base[:1] + ["--headless"] + base[1:] + [
        "--", "--server", f"--port={port}", f"--token={token}",
        f"--ci-out={out / 'server'}", "--ci-players=2", "--ci-late=1"], out / "server")
    procs = [server]
    try:
        mp.wait_for_port(port, server, 60)
        print(f"{kit.name}: server up on {port}")
        started = time.time()
        clients = []
        for i, direction in enumerate(dirs[:2], start=1):
            name = f"client{i}"
            c = mp.start(base + render + [
                "--", f"--url=ws://127.0.0.1:{port}/?token={token}", f"--ci-out={out / name}",
                f"--ci-dir={direction}", f"--name=Friend {i}", f"--member=friend-{i}", "--touch"], out / name)
            clients.append((name, c))
            procs.append(c)
        wait_for_line(out / "server" / "log.txt", "ci_driver: go with players", server, 60)
        time.sleep(1.0)
        late = mp.start(base[:1] + ["--headless"] + base[1:] + [
            "--", f"--url=ws://127.0.0.1:{port}/?token={token}", f"--ci-out={out / 'late'}",
            "--name=Late Friend", "--member=late-friend"], out / "late")
        clients.append(("late", late))
        procs.append(late)
        for name, c in clients:
            code = mp.wait(c, name, 90)
            if code != 0:
                mp.fail(f"{name} exited {code} (log: {out / name / 'log.txt'})")
        code = mp.wait(server, "server", 20)
        if code != 0:
            mp.fail(f"server exited {code} (log: {out / 'server' / 'log.txt'})")
        print(f"run took {time.time() - started:.1f} s")
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()

    srv = mp.read_state(out / "server", "server")
    if srv.get("error"):
        mp.fail(f"server: {srv['error']}")
    if srv.get("players") != 3:
        mp.fail(f"server has {srv.get('players')} players, want 3 (2 plus the late one): {srv}")
    if not 1000 <= srv.get("stop_to_snapshot_ms", -1) <= 1100:
        mp.fail(f"snapshot not taken about 1 s after the stop: {srv.get('stop_to_snapshot_ms')} ms")
    positions = srv["positions"]
    spawns = srv.get("spawns", {})
    if len(spawns) != 2:
        mp.fail(f"server recorded {len(spawns)} players at go, want 2: {spawns}")
    for pid, start in spawns.items():
        pos = positions.get(pid)
        if pos is None:
            mp.fail(f"player {pid} is gone at the snapshot")
        moved = math.dist(pos, start)
        if moved < min_move:
            mp.fail(f"player {pid} moved {moved:.1f}, want at least {min_move} (from {start} to {pos})")
    world = srv.get("world")
    if not isinstance(world, dict) or not world.get("kit"):
        mp.fail(f"server state has no WorldState: {world!r}")
    names = sorted(world.get("players", {}))
    for path in expect_true:
        if lookup(srv, path) is not True:
            mp.fail(f"server state {path} is {lookup(srv, path)!r}, want true (the scripted run did not change it)")
    for path in expect_nonempty:
        if not lookup(srv, path):
            mp.fail(f"server state {path} is empty, want something there after the scripted run")
    # T-24d: the clients still claim ids (--member=friend-1 ...); the server
    # ignores them and names each player itself (a keyless local server: peer-<id>;
    # a party world: the member of the player's verified ticket).
    want = sorted(f"peer-{pid}" for pid in srv.get("members", {}))
    if names != want or len(names) != 3 or srv.get("members") != {pid: f"peer-{pid}" for pid in srv.get("members", {})}:
        mp.fail(f"server WorldState players are {names}, want the server's own ids {want}, never the ids the clients claimed")
    shown = sorted(p.get("name") for p in world["players"].values())
    if shown != ["Friend 1", "Friend 2", "Late Friend"]:
        mp.fail(f"server WorldState player names are {shown}, want the names the clients sent")
    before_late = srv.get("at_late_join")
    if not isinstance(before_late, dict):
        mp.fail("server did not record the world when the late client joined (at_late_join)")
    for path in expect_true:
        if lookup(before_late, path) is not True:
            mp.fail(f"{path} was {lookup(before_late, path)!r} when the late client joined "
                    f"({srv.get('late_join_after_go_ms')} ms after go): the change must come before it, "
                    "or the late client never has to catch up")
    for path in expect_nonempty:
        if not lookup(before_late, path):
            mp.fail(f"{path} was empty when the late client joined, want it filled before")
    late_view = mp.read_state(out / "late", "late")
    for path in expect_true:
        if lookup(late_view, path) is not True:
            mp.fail(f"the late client sees {path} = {lookup(late_view, path)!r}, want true (it missed the change)")

    for name, _ in clients:
        st = mp.read_state(out / name, name)
        if st.get("error"):
            mp.fail(f"{name}: {st['error']} ({st})")
        d = diff(positions, st.get("positions"), "positions")
        if d:
            mp.fail(f"{name} disagrees with the server on {d}")
        d = diff(world, st.get("world"), "world")
        if d:
            mp.fail(f"{name} disagrees with the server on {d}")
        shot = mp.check_png(out / name / "screenshot.png") if name != "late" else "none (headless)"
        print(f"{name}: me={st['me']}, sees {st['players']} players, world agrees, screenshot {shot}")

    for name in ("server", "client1", "client2", "late"):
        errs = errors_in(out / name / "log.txt")
        if errs:
            mp.fail(f"errors in {name} log:\n  " + "\n  ".join(errs))

    print(f"PASS: kit check {kit.name}: 1 server, 2 clients and a late joiner agree on {positions} and the WorldState "
          f"{srv['stop_to_snapshot_ms']} ms after the stop. Outputs in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
