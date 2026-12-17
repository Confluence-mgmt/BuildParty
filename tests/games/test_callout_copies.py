"""T-21: every kit's addons/bp_callout/ is an exact copy of games/_shared/callout/,
and every kit's world adds the call-out picker.

Run `python3 scripts/game/sync_callout.py --all` after changing games/_shared/callout.
"""
from __future__ import annotations

import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("sync_callout", ROOT / "scripts/game/sync_callout.py")
sync_callout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_callout)

KITS = sorted(p.parent for p in (ROOT / "games/_kits").glob("*/project.godot"))


class CalloutCopies(unittest.TestCase):
    def test_source_exists(self) -> None:
        self.assertIn("callout.gd", [p.name for p in sync_callout.source_files()])
        self.assertTrue((ROOT / "games/_shared/callout/README.md").is_file())

    def test_every_kit_has_the_copy_and_adds_the_picker(self) -> None:
        self.assertGreaterEqual(len(KITS), 3)
        for kit in KITS:
            with self.subTest(kit=kit.name):
                self.assertIn(kit, sync_callout.kits_with_helpers())
                world = (kit / "kit/world.gd").read_text()
                self.assertIn("res://addons/bp_callout/callout.gd", world, "kit/world.gd adds the call-out picker")

    def test_every_copy_matches_the_source(self) -> None:
        found = []
        for kit in sync_callout.kits_with_helpers():
            found += sync_callout.problems(kit)
        self.assertEqual(found, [], "run: sync_callout.py --all")

    def test_check_mode_reports_a_drifted_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp) / "k"
            kit.mkdir()
            (kit / "project.godot").write_text("config_version=5\n")
            sync_callout.sync(kit)
            self.assertEqual(sync_callout.problems(kit), [])
            (kit / "addons/bp_callout/callout.gd").write_text("# edited copy\n")
            self.assertTrue(any("differs" in p for p in sync_callout.problems(kit)))
            shutil.rmtree(kit / "addons/bp_callout")
            self.assertTrue(any("missing" in p for p in sync_callout.problems(kit)))


if __name__ == "__main__":
    unittest.main()
