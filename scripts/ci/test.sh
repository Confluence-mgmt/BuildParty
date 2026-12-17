#!/usr/bin/env bash
# Run the game's GUT tests (res://tests) headless; JUnit XML goes to build/ci/<game>/junit.xml.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
bp_game "$@"
if [ ! -d "$GAME/tests" ]; then echo "SKIP: $NAME has no tests/ folder"; exit 0; fi
bp_godot
"$HERE/install-gut.sh" "$GAME"
bp_ensure_imported
junit=$OUT/junit.xml
log=$OUT/test.log
rm -f "$junit"
set +e
"$GODOT" --headless --path "$GAME" -s res://addons/gut/gut_cmdln.gd \
  -gdir=res://tests -ginclude_subdirs -gprefix=test_ -gsuffix=.gd \
  -gjunit_xml_file="$junit" -gexit 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
set -e
python3 - "$junit" <<'PY'
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

path = Path(sys.argv[1])
if not path.is_file():
    sys.exit(f"FAIL: GUT wrote no JUnit file at {path}")
root = ET.parse(path).getroot()
suites = [root] if root.tag == "testsuite" else root.iter("testsuite")
tests = failures = errors = 0
for s in suites:
    tests += int(s.get("tests", 0))
    failures += int(s.get("failures", 0))
    errors += int(s.get("errors", 0))
print(f"JUnit: {tests} tests, {failures} failures, {errors} errors")
if tests == 0:
    sys.exit("FAIL: no tests ran")
if failures or errors:
    sys.exit("FAIL: tests failed")
PY
if [ "$code" -ne 0 ]; then echo "FAIL: GUT exited $code" >&2; exit 1; fi
# JUnit and the GUT exit code decide; engine shutdown noise in the log does not.
echo "PASS: tests $NAME"
