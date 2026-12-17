"""T-02 acceptance checks that can run without Godot.

The Godot checks themselves (import, GUT tests, web export, screenshot) run
in CI through scripts/ci/*.sh. These tests make sure that wiring exists and
stays consistent: pinned version, four CI jobs feeding the `ci` gate, the
smoke project, its GUT tests and the local check script.
"""
from __future__ import annotations

import os
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CI = ROOT / ".github" / "workflows" / "ci.yml"
SMOKE = ROOT / "games" / "smoke"
SCRIPTS = ROOT / "scripts" / "ci"
GODOT_JOBS = ("godot-import", "godot-test", "web-export", "screenshot")


def ci_text() -> str:
    return CI.read_text()


def job_block(text: str, job: str) -> str:
    m = re.search(rf"(?ms)^  {re.escape(job)}:\n(.*?)(?=^  \S|\Z)", text)
    if not m:
        raise AssertionError(f"job {job} not in ci.yml")
    return m.group(1)


class PinnedVersionTest(unittest.TestCase):
    def test_version_file_is_exact_stable(self) -> None:
        version = (SCRIPTS / "godot-version").read_text().strip()
        self.assertRegex(version, r"^4\.\d+(\.\d+)?$")

    def test_decision_records_same_version(self) -> None:
        version = (SCRIPTS / "godot-version").read_text().strip()
        decision = (ROOT / "docs" / "decisions" / "0002-godot-version.md").read_text()
        self.assertIn(f"{version}-stable", decision)
        self.assertRegex(decision, r"(?i)GUT")

    def test_gut_version_pinned(self) -> None:
        self.assertRegex((SCRIPTS / "gut-version").read_text().strip(), r"^\d+\.\d+\.\d+$")


class CiWorkflowTest(unittest.TestCase):
    def test_four_godot_jobs_exist(self) -> None:
        text = ci_text()
        for job in GODOT_JOBS:
            with self.subTest(job=job):
                job_block(text, job)

    def test_placeholder_job_gone(self) -> None:
        self.assertNotIn("TODO T-02", ci_text())

    def test_ci_gate_needs_every_job(self) -> None:
        text = ci_text()
        needs = re.search(r"needs:\s*\[([^\]]*)\]", job_block(text, "ci"))
        self.assertIsNotNone(needs)
        listed = {n.strip() for n in needs.group(1).split(",")}
        jobs_section = text.split("\njobs:\n", 1)[1]
        jobs = set(re.findall(r"(?m)^  ([a-z0-9-]+):\n", jobs_section)) - {"ci"}
        self.assertEqual(jobs - listed, set(), "every job must feed the ci gate")

    def test_jobs_run_on_every_game_folder(self) -> None:
        text = ci_text()
        for job in GODOT_JOBS:
            with self.subTest(job=job):
                block = job_block(text, job)
                self.assertIn("matrix.game", block, f"{job} must take the game folder from the matrix")
                self.assertIn("scripts/ci/", block, f"{job} must call the shared scripts")

    def test_godot_cached(self) -> None:
        self.assertIn("actions/cache@", ci_text())

    def test_artifacts_and_comment(self) -> None:
        text = ci_text()
        self.assertIn("actions/upload-artifact@", job_block(text, "web-export"))
        shot = job_block(text, "screenshot")
        self.assertIn("actions/upload-artifact@", shot)
        self.assertIn("buildparty-screenshot", shot, "screenshot job must post or update one marked PR comment")


class ScriptsTest(unittest.TestCase):
    def test_scripts_exist_and_are_executable(self) -> None:
        for name in ("check.sh", "install-godot.sh", "install-gut.sh", "import.sh",
                     "test.sh", "export-web.sh", "screenshot.sh"):
            with self.subTest(script=name):
                path = SCRIPTS / name
                self.assertTrue(path.is_file(), f"{path} missing")
                self.assertTrue(os.access(path, os.X_OK), f"{path} not executable")
                self.assertTrue(path.read_text().startswith("#!/usr/bin/env bash"))
                self.assertIn("set -euo pipefail", path.read_text())

    def test_check_runs_all_four_steps(self) -> None:
        text = (SCRIPTS / "check.sh").read_text()
        for step in ("import.sh", "test.sh", "export-web.sh", "screenshot.sh"):
            self.assertIn(step, text)

    def test_import_fails_on_errors_in_log(self) -> None:
        self.assertRegex((SCRIPTS / "import.sh").read_text(), r"ERROR")

    def test_claude_md_documents_local_check(self) -> None:
        self.assertIn("scripts/ci/check.sh", (ROOT / "CLAUDE.md").read_text())


class SmokeProjectTest(unittest.TestCase):
    def test_project_uses_compatibility_renderer(self) -> None:
        text = (SMOKE / "project.godot").read_text()
        self.assertIn('renderer/rendering_method="gl_compatibility"', text)
        self.assertRegex(text, r'run/main_scene="res://[^"]+\.tscn"')

    def test_project_has_one_input_action(self) -> None:
        self.assertRegex((SMOKE / "project.godot").read_text(), r"(?m)^\[input\]\n\n?\w+=")

    def test_web_preset_single_threaded(self) -> None:
        text = (SMOKE / "export_presets.cfg").read_text()
        self.assertIn('name="Web"', text)
        self.assertIn('platform="Web"', text)
        self.assertIn("variant/thread_support=false", text)

    def test_gut_tests_present(self) -> None:
        tests = sorted((SMOKE / "tests").glob("test_*.gd"))
        self.assertGreaterEqual(len(tests), 1)
        bodies = "\n".join(t.read_text() for t in tests)
        self.assertIn("extends GutTest", bodies)
        self.assertGreaterEqual(len(re.findall(r"(?m)^func test_", bodies)), 2)

    def test_gut_addon_not_committed_but_ignored(self) -> None:
        self.assertIn("games/*/addons/gut/", (ROOT / ".gitignore").read_text())


class FailOnErrorsTest(unittest.TestCase):
    """bp_fail_on_errors: real errors fail, Godot's exit leak report does not."""

    def run_check(self, log: str) -> int:
        import subprocess
        import tempfile

        with tempfile.NamedTemporaryFile("w", suffix=".log", delete=False) as f:
            f.write(log)
        r = subprocess.run(
            ["bash", "-c", f'source "{SCRIPTS / "lib.sh"}" >/dev/null 2>&1 || true; bp_fail_on_errors "{f.name}"'],
            capture_output=True, text=True,
        )
        os.unlink(f.name)
        return r.returncode

    def test_exit_leak_report_passes(self) -> None:
        log = "Godot Engine v4.6.3\nERROR: 1 resources still in use at exit (run with --verbose for details).\n" \
              "WARNING: ObjectDB instances leaked at exit (run with --verbose for details).\n"
        self.assertEqual(self.run_check(log), 0)

    def test_real_errors_still_fail(self) -> None:
        for line in ("SCRIPT ERROR: Invalid call.", "ERROR: Cannot load res://x.tscn", "   Parse Error: bad",
                     "SCRIPT ERROR: Invalid get index (resources still in use at exit)",
                     "USER ERROR: ObjectDB instances leaked at exit",
                     "ERROR: res://a.gd: 2 resources still in use at exit",
                     "ERROR: 1 resources still in use at exit; SCRIPT ERROR: boom"):
            self.assertEqual(self.run_check(f"ok\n{line}\nERROR: 1 resources still in use at exit\n"), 1, line)


if __name__ == "__main__":
    unittest.main()
