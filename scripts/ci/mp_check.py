#!/usr/bin/env python3
"""Multiplayer check (T-18): 1 headless server, 2 clients, all views agree.

Usage: scripts/ci/mp_check.py [games/mp-smoke]

1. Starts the game as a headless server with a random party token.
2. A client with the wrong token must be refused (and the server keeps going).
3. Two clients (rendered under a virtual display, so they can take
   screenshots) join with the right token. games/mp-smoke/ci/ci_driver.gd
   runs the script: each client walks a different way and bumps the shared
   counter 3 times, the server freezes movement, and 1 s later every process
   writes what it sees.
4. A server capped at 1 player refuses a second client ("party full").
5. Passes when every client sees the same 2 players at the same positions as
   the server (0.5 px) and the same counter (6), both players moved, no
   process logged an error, and each client saved a non-blank screenshot.

Outputs in build/ci/<game>/mp/: server/, bad/, client1/, client2/ (state.json,
log, screenshot.png). Needs Godot (scripts/ci/install-godot.sh, or $GODOT) and
Xvfb when there is no $DISPLAY (scripts/ci/with-display.sh).
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TOLERANCE_PX = 0.5
EXPECTED_COUNTER = 6  # 2 clients x 3 bumps (ci_driver.gd BUMPS)
MIN_MOVE_PX = 50.0
ERROR_LINE = re.compile(r"(^|\s)(ERROR|SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|Parse Error):")


def fail(msg: str) -> None:
    print(f"FAIL: {msg}", file=sys.stderr)
    sys.exit(1)


def godot_bin() -> str:
    if os.environ.get("GODOT"):
        return os.environ["GODOT"]
    return subprocess.run([str(HERE / "install-godot.sh")], check=True,
                          capture_output=True, text=True).stdout.strip()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for_port(port: int, proc: subprocess.Popen, seconds: float = 30.0) -> None:
    end = time.time() + seconds
    while time.time() < end:
        if proc.poll() is not None:
            fail(f"server exited early with {proc.returncode}")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return
        except OSError:
            time.sleep(0.2)
    fail(f"server did not listen on {port} within {seconds:.0f} s")


def start(cmd: list[str], out: Path) -> subprocess.Popen:
    out.mkdir(parents=True, exist_ok=True)
    log = open(out / "log.txt", "w")
    # Own user:// per process: Godots started together otherwise race on the
    # shared shader cache and log "shader_gles3 ... err != OK".
    env = {**os.environ, "XDG_DATA_HOME": str(out / "userdata")}
    return subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, cwd=ROOT, env=env)


def wait(proc: subprocess.Popen, name: str, seconds: float) -> int:
    try:
        return proc.wait(timeout=seconds)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        fail(f"{name} did not finish within {seconds:.0f} s")
    return -1


def read_state(out: Path, name: str) -> dict:
    path = out / "state.json"
    if not path.is_file():
        fail(f"{name} wrote no state.json (log: {out / 'log.txt'})")
    return json.loads(path.read_text())


def errors_in(log: Path) -> list[str]:
    return [line.rstrip() for line in log.read_text(errors="replace").splitlines() if ERROR_LINE.search(line)]


def check_png(path: Path) -> str:
    if not path.is_file():
        fail(f"no screenshot at {path}")
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        fail(f"{path} is not a PNG")
    width, height = struct.unpack(">II", data[16:24])
    idat, pos = b"", 8
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        if kind == b"IDAT":
            idat += data[pos + 8:pos + 8 + length]
        pos += 12 + length
    distinct = len(set(zlib.decompress(idat)))
    if width < 64 or height < 64 or distinct < 8:
        fail(f"{path} looks blank ({width}x{height}, {distinct} distinct bytes)")
    return f"{width}x{height}"


def party_full_check(base: list[str], out: Path) -> None:
    """A server capped at 1 player: the first client gets in, the second is
    refused with "party full", and the first stays in."""
    port = free_port()
    token = secrets.token_urlsafe(16)
    url = f"ws://127.0.0.1:{port}/?token={token}"
    headless = base[:1] + ["--headless"] + base[1:]
    server = start(headless + ["--", "--server", f"--port={port}", f"--token={token}",
                               "--max-players=1"], out / "server")
    procs = [server]
    try:
        wait_for_port(port, server)
        holder = start(headless + ["--", f"--url={url}", f"--ci-out={out / 'holder'}", "--ci-hold"],
                       out / "holder")
        procs.append(holder)
        end = time.time() + 30
        while not (out / "holder" / "state.json").is_file():
            if time.time() > end or holder.poll() is not None:
                fail(f"first client did not join the 1-player server (log: {out / 'holder' / 'log.txt'})")
            time.sleep(0.2)
        extra = start(headless + ["--", f"--url={url}", f"--ci-out={out / 'extra'}", "--ci-expect-reject"],
                      out / "extra")
        procs.append(extra)
        code = wait(extra, "second client", 30)
        state = read_state(out / "extra", "second client")
        if code != 0 or state.get("reason") != "refused":
            fail(f"a client past --max-players=1 was not refused (exit {code}, {state})")
        log = (out / "server" / "log.txt").read_text()
        if not re.search(r"refused peer \d+: party full", log):
            fail("the 1-player server log has no 'refused peer N: party full' line")
        if holder.poll() is not None or log.count("joined") != 1:
            fail("the first client did not stay the only player")
        print("party full: second client refused, first stayed")
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()


def main(argv: list[str]) -> int:
    game = (ROOT / (argv[0] if argv else "games/mp-smoke")).resolve()
    if not (game / "project.godot").is_file():
        fail(f"{game} has no project.godot")
    if not os.environ.get("DISPLAY"):
        # Clients render (for screenshots): rerun under a private Xvfb.
        os.execv(str(HERE / "with-display.sh"),
                 [str(HERE / "with-display.sh"), sys.executable, __file__, *argv])
    godot = godot_bin()
    if not (game / ".godot/global_script_class_cache.cfg").is_file():
        subprocess.run([str(HERE / "import.sh"), str(game)], check=True)
    out = ROOT / "build/ci" / game.name / "mp"
    shutil.rmtree(out, ignore_errors=True)
    port = free_port()
    token = secrets.token_urlsafe(16)
    url = f"ws://127.0.0.1:{port}"
    base = [godot, "--path", str(game)]
    render = ["--rendering-method", "gl_compatibility", "--rendering-driver", "opengl3", "--audio-driver", "Dummy"]

    server = start(base[:1] + ["--headless"] + base[1:] + [
        "--", "--server", f"--port={port}", f"--token={token}",
        f"--ci-out={out / 'server'}", "--ci-players=2"], out / "server")
    procs = [server]
    try:
        wait_for_port(port, server)
        print(f"server up on {port}")

        bad = start(base[:1] + ["--headless"] + base[1:] + [
            "--", f"--url={url}", "--token=wrong-token", f"--ci-out={out / 'bad'}",
            "--ci-expect-reject"], out / "bad")
        procs.append(bad)
        code = wait(bad, "wrong-token client", 30)
        state = read_state(out / "bad", "wrong-token client")
        if code != 0 or not state.get("rejected") or state.get("reason") != "refused":
            fail(f"a client with the wrong token was not refused (exit {code}, {state})")
        # "refused" must come from the server's token check, not a lost connection.
        if not re.search(r"refused peer \d+: bad token", (out / "server" / "log.txt").read_text()):
            fail("the server log has no 'refused peer N: bad token' line")
        print("wrong token refused by the server")

        started = time.time()
        clients = []
        for i, direction in ((1, "right"), (2, "down")):
            c = start(base + render + [
                "--", f"--url={url}/?token={token}", f"--ci-out={out / f'client{i}'}",
                f"--ci-dir={direction}"], out / f"client{i}")
            clients.append((f"client{i}", c))
            procs.append(c)
        for name, c in clients:
            code = wait(c, name, 60)
            if code != 0:
                fail(f"{name} exited {code} (log: {out / name / 'log.txt'})")
        code = wait(server, "server", 15)
        if code != 0:
            fail(f"server exited {code} (log: {out / 'server' / 'log.txt'})")
        print(f"run took {time.time() - started:.1f} s")
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()

    srv = read_state(out / "server", "server")
    if srv.get("players") != 2:
        fail(f"server has {srv.get('players')} players, want 2: {srv}")
    if srv.get("counter") != EXPECTED_COUNTER:
        fail(f"server counter is {srv.get('counter')}, want {EXPECTED_COUNTER}")
    # ci_driver snapshots 1000 ms of wall time after the stop (one frame of slack).
    if not 1000 <= srv.get("stop_to_snapshot_ms", -1) <= 1100:
        fail(f"snapshot not taken about 1 s after the stop: {srv.get('stop_to_snapshot_ms')} ms")
    positions = srv["positions"]
    xs = [tuple(v) for v in positions.values()]
    if len(set(xs)) != 2:
        fail(f"players share a position: {positions}")

    for name in ("client1", "client2"):
        st = read_state(out / name, name)
        if st.get("error"):
            fail(f"{name}: {st['error']} ({st})")
        if st.get("players") != 2 or set(st["positions"]) != set(positions):
            fail(f"{name} sees players {sorted(st.get('positions', {}))}, server has {sorted(positions)}")
        if st.get("counter") != EXPECTED_COUNTER:
            fail(f"{name} sees counter {st.get('counter')}, server has {EXPECTED_COUNTER}")
        for pid, (x, y) in positions.items():
            cx, cy = st["positions"][pid]
            if abs(cx - x) > TOLERANCE_PX or abs(cy - y) > TOLERANCE_PX:
                fail(f"{name} sees player {pid} at ({cx:.1f}, {cy:.1f}), server at ({x:.1f}, {y:.1f})")
        me = str(st["me"])
        shot = check_png(out / name / "screenshot.png")
        print(f"{name}: me={me}, sees {st['players']} players, counter {st['counter']}, screenshot {shot}")

    # Each client walked: its player is far from every spawn point.
    spawn = [(200.0, 120.0), (440.0, 120.0)]
    for pid, (x, y) in positions.items():
        if min(((x - sx) ** 2 + (y - sy) ** 2) ** 0.5 for sx, sy in spawn) < MIN_MOVE_PX:
            fail(f"player {pid} did not move (at {x:.1f}, {y:.1f})")

    for name in ("server", "client1", "client2"):
        errs = errors_in(out / name / "log.txt")
        if errs:
            fail(f"errors in {name} log:\n  " + "\n  ".join(errs))

    party_full_check(base, out / "full")

    print(f"PASS: mp check {game.name}: 1 server, 2 clients agree on {positions} and counter "
          f"{EXPECTED_COUNTER} {srv['stop_to_snapshot_ms']} ms after the stop; wrong token refused. "
          f"Outputs in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
