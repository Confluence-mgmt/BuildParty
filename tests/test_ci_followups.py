"""T-05b acceptance checks: live harness workflow, Godot caches, checksum pins.

The CI-only checks (cache hit on a second run, tampered checksum failing a
real run) are shown in the T-05b PR. These tests keep the wiring in place.
"""
from __future__ import annotations

import hashlib
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github" / "workflows"
LIVE = WF / "harness-live.yml"
SCRIPTS = ROOT / "scripts" / "ci"
SUMS = SCRIPTS / "checksums.sha256"


def job_block(text: str, job: str) -> str:
    m = re.search(rf"(?ms)^  {re.escape(job)}:\n(.*?)(?=^  \S|\Z)", text)
    if not m:
        raise AssertionError(f"job {job} not found")
    return m.group(1)


def jobs(text: str) -> dict[str, str]:
    section = text.split("\njobs:\n", 1)[1]
    return {j: job_block(text, j) for j in re.findall(r"(?m)^  ([a-z0-9-]+):\n", section)}


class HarnessLiveWorkflowTest(unittest.TestCase):
    def test_workflow_is_active(self) -> None:
        self.assertTrue(LIVE.is_file(), ".github/workflows/harness-live.yml must exist")

    def test_triggers(self) -> None:
        text = LIVE.read_text()
        on = text.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
        self.assertIn("workflow_dispatch:", on)
        self.assertNotIn("pull_request", on, "live runs cost money: never on every PR")

    def test_skips_without_key(self) -> None:
        text = LIVE.read_text()
        self.assertIn("secrets.ANTHROPIC_API_KEY", text)
        self.assertRegex(text, r"if: env\.ANTHROPIC_API_KEY == ''")
        self.assertIn("::notice", text)
        # every other step is gated on the key
        steps = re.findall(r"(?m)^      - (.*(?:\n        .*)*)", job_block(text, "live"))
        for step in steps:
            with self.subTest(step=step.splitlines()[0]):
                self.assertIn("env.ANTHROPIC_API_KEY", step)

    def test_runs_make_harness_live_with_timeout(self) -> None:
        text = LIVE.read_text()
        self.assertIn("make harness-live", text)
        self.assertIn("timeout-minutes:", text)

    def test_not_part_of_ci_gate(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertNotIn("harness-live", job_block(ci, "ci"))

    def test_old_draft_is_a_pointer(self) -> None:
        old = ROOT / "server" / "harness" / "ci" / "harness-live.yml"
        if old.exists():
            text = old.read_text()
            self.assertIn(".github/workflows/harness-live.yml", text)
            self.assertNotIn("jobs:", text)


class GodotCacheTest(unittest.TestCase):
    def test_every_godot_job_has_version_keyed_cache(self) -> None:
        for wf in sorted(WF.glob("*.yml")):
            for name, block in jobs(wf.read_text()).items():
                # scripts/ci/apt-install.sh (T-15c) installs apt packages, not Godot;
                # changes.py and gate.py (T-15e) read file lists and job results.
                # test_shard.py runs make test, so it still counts. ci_hold.py
                # (T-15i) only calls the GitHub API.
                uses_godot = re.search(
                    r"scripts/ci/(?!apt-install\.sh|changes\.py|gate\.py|ci_hold\.py)|make (test|harness)", block)
                if not uses_godot:
                    continue
                with self.subTest(workflow=wf.name, job=name):
                    self.assertIn("path: ~/.cache/buildparty/godot", block)
                    self.assertRegex(
                        block,
                        r"key: godot-editor-\$\{\{ hashFiles\('scripts/ci/godot-version', "
                        r"'scripts/ci/checksums.sha256'\) \}\}",
                    )
                    self.assertIn("timeout-minutes:", block)

    def test_matrix_game_not_inlined_in_run(self) -> None:
        for wf in sorted(WF.glob("*.yml")):
            for line in wf.read_text().splitlines():
                if re.match(r"\s*(- )?run: ", line):
                    with self.subTest(workflow=wf.name, line=line.strip()):
                        self.assertNotIn("${{ matrix.", line)


class ChecksumPinTest(unittest.TestCase):
    def test_pins_cover_every_download(self) -> None:
        godot = (SCRIPTS / "godot-version").read_text().strip()
        gut = (SCRIPTS / "gut-version").read_text().strip()
        names = {}
        for line in SUMS.read_text().splitlines():
            if line.strip() and not line.startswith("#"):
                digest, name = line.split()
                self.assertRegex(digest, r"^[0-9a-f]{64}$")
                names[name] = digest
        for name in (f"Godot_v{godot}-stable_linux.x86_64.zip",
                     f"Godot_v{godot}-stable_export_templates.tpz",
                     f"Gut-{gut}.zip"):
            with self.subTest(name=name):
                self.assertIn(name, names)

    def test_install_scripts_verify(self) -> None:
        for script in ("install-godot.sh", "install-gut.sh"):
            with self.subTest(script=script):
                text = (SCRIPTS / script).read_text()
                self.assertIn("bp_verify_sha256", text)
                self.assertNotRegex(text, r"(?m)^\s*sha256sum ")

    def run_verify(self, sums: str, name: str, content: bytes) -> subprocess.CompletedProcess:
        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "download"
            f.write_bytes(content)
            s = Path(tmp) / "sums"
            s.write_text(sums)
            env = {**os.environ, "BP_CHECKSUMS": str(s)}
            return subprocess.run(
                ["bash", "-c", f'source "{SCRIPTS}/lib.sh"; bp_verify_sha256 "$1" "$2"', "_", str(f), name],
                capture_output=True, text=True, env=env,
            )

    def test_verify_passes_on_match(self) -> None:
        d = hashlib.sha256(b"ok").hexdigest()
        self.assertEqual(self.run_verify(f"{d}  a.zip\n", "a.zip", b"ok").returncode, 0)

    def test_verify_fails_on_mismatch(self) -> None:
        d = hashlib.sha256(b"ok").hexdigest()
        r = self.run_verify(f"{d}  a.zip\n", "a.zip", b"tampered")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("checksum mismatch", r.stderr)

    def test_verify_fails_when_unpinned(self) -> None:
        r = self.run_verify("", "a.zip", b"ok")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("no pinned", r.stderr)


if __name__ == "__main__":
    unittest.main()
