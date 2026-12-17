#!/usr/bin/env bash
# Run the game's main scene with the GL Compatibility renderer (under xvfb when there is
# no display) and save a PNG after BP_SHOT_SECONDS (default 2) to build/ci/<game>/screenshot.png.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
bp_godot
mkdir -p "$GAME/addons/buildparty_ci"
cp "$HERE/screenshot.gd" "$GAME/addons/buildparty_ci/screenshot.gd"
bp_ensure_imported
png=$OUT/screenshot.png
log=$OUT/screenshot.log
rm -f "$png"
run=("$GODOT" --path "$GAME" --rendering-method gl_compatibility --rendering-driver opengl3
  --audio-driver Dummy -s res://addons/buildparty_ci/screenshot.gd
  -- --out="$png" --seconds="${BP_SHOT_SECONDS:-2}")
if [ -z "${DISPLAY:-}" ]; then run=(xvfb-run -a -s "-screen 0 1280x720x24" "${run[@]}"); fi
set +e
timeout 120 "${run[@]}" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
set -e
if [ "$code" -ne 0 ]; then echo "FAIL: screenshot run exited $code" >&2; exit 1; fi
bp_fail_on_errors "$log"
python3 - "$png" <<'PY'
import struct
import sys
import zlib
from pathlib import Path

path = Path(sys.argv[1])
if not path.is_file():
    sys.exit(f"FAIL: no screenshot at {path}")
data = path.read_bytes()
if data[:8] != b"\x89PNG\r\n\x1a\n":
    sys.exit("FAIL: screenshot is not a PNG")
width, height = struct.unpack(">II", data[16:24])
idat, pos = b"", 8
while pos < len(data):
    length, kind = struct.unpack(">I4s", data[pos:pos + 8])
    if kind == b"IDAT":
        idat += data[pos + 8:pos + 8 + length]
    pos += 12 + length
distinct = len(set(zlib.decompress(idat)))
print(f"Screenshot {width}x{height}, {len(data)} bytes, {distinct} distinct byte values")
if width < 64 or height < 64 or distinct < 8:
    sys.exit("FAIL: screenshot looks blank")
PY
echo "PASS: screenshot $NAME -> $png"
