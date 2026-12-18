"""T-45 wiring checks that run without Godot.

The real desktop exports and the SteamPipe layout run in the `desktop-export`
CI job (make desktop-test); the layout and upload logic are tested in
tools/steam/test (make steam-test). These make sure the wiring stays: the
job feeds the `ci` gate, never gets Steam secrets, and the docs and launch
checklist say what Mike must provide.
"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CI = ROOT / ".github" / "workflows" / "ci.yml"


def job_block(text: str, job: str) -> str:
    m = re.search(rf"(?ms)^  {re.escape(job)}:\n(.*?)(?=^  \S|\Z)", text)
    if not m:
        raise AssertionError(f"job {job} not in ci.yml")
    return m.group(1)


class DesktopExportJobTest(unittest.TestCase):
    def test_job_feeds_the_ci_gate(self) -> None:
        text = CI.read_text()
        needs = re.search(r"needs:\s*\[([^\]]*)\]", job_block(text, "ci"))
        self.assertIsNotNone(needs)
        self.assertIn("desktop-export", {n.strip() for n in needs.group(1).split(",")})

    def test_job_runs_make_desktop_test_and_shows_the_frame(self) -> None:
        block = job_block(CI.read_text(), "desktop-export")
        self.assertIn("make desktop-test", block)
        self.assertIn("base64 -w0 build/ci/platformer/desktop.png", block)
        self.assertIn("godot-desktop-templates-", block)

    def test_ci_never_passes_steam_secrets(self) -> None:
        # ci stays dry: a PR run must never be able to upload to Steam.
        self.assertNotRegex(CI.read_text(), r"secrets\.STEAM_")

    def test_make_targets(self) -> None:
        mk = (ROOT / "Makefile").read_text()
        self.assertRegex(mk, r"(?m)^TEST_SUITES \+= steam-test$")  # T-15h: suites register themselves
        self.assertRegex(mk, r"(?m)^check:.*\bdesktop-test\b")
        self.assertIn("scripts/ci/export-desktop.sh games/_kits/platformer", mk)

    def test_install_script_pins_the_desktop_templates(self) -> None:
        script = (ROOT / "scripts/ci/install-godot.sh").read_text()
        for f in ["windows_release_x86_64.exe", "linux_release.x86_64", "macos.zip"]:
            self.assertIn(f, script)
        self.assertIn("bp_verify_sha256", script)


class SteamDocsTest(unittest.TestCase):
    def test_launch_checklist_names_what_mike_provides(self) -> None:
        launch = (ROOT / "docs/launch.md").read_text()
        needs = launch.split("## Needs Mike", 1)[1].split("\n## ", 1)[0]
        for item in ["STEAM_APP_ID", "STEAM_BUILDER_USER", "STEAM_CONFIG_VDF", "Apple"]:
            self.assertIn(item, needs)

    def test_feature_page_and_decision(self) -> None:
        page = (ROOT / "docs/features/steam.md").read_text()
        for h in ["## What it does", "## How it works", "## How to test it", "## Limits", "## Borrowed from"]:
            self.assertIn(h, page)
        self.assertIn("GodotSteam", page)
        decision = (ROOT / "docs/decisions/0045-steam-desktop-exports.md").read_text()
        self.assertIn("GDExtension", decision)
        self.assertIn("BP_GODOTSTEAM", decision)


if __name__ == "__main__":
    unittest.main()
