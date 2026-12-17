"""T-19: every kit's addons/bp_kit/ is an exact copy of games/_shared/kit/.

Godot cannot load res:// files from outside a project, so kits carry a copy of
the shared kit helpers. Run `python3 scripts/game/sync_kit.py --all` after
changing games/_shared/kit.
"""
from __future__ import annotations

import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("sync_kit", ROOT / "scripts/game/sync_kit.py")
sync_kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_kit)
spec = importlib.util.spec_from_file_location("sync_net", ROOT / "scripts/game/sync_net.py")
sync_net = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_net)

KITS = sorted(p.parent for p in (ROOT / "games/_kits").glob("*/project.godot"))


class KitCopies(unittest.TestCase):
    def test_shared_helpers_exist(self) -> None:
        names = [p.name for p in sync_kit.source_files()]
        for name in ("kit_boot.gd", "kit_util.gd", "touch_controls.gd", "name_tag.gd", "ci_driver.gd"):
            self.assertIn(name, names)
        self.assertTrue((ROOT / "games/_shared/kit/README.md").is_file())

    def test_every_kit_has_both_copies(self) -> None:
        self.assertGreaterEqual(len(KITS), 3)
        for kit in KITS:
            with self.subTest(kit=kit.name):
                self.assertIn(kit, sync_kit.kits_with_helpers())
                self.assertIn(kit, sync_net.games_with_net(), "the Net module copy (T-18)")

    def test_every_copy_matches_the_source(self) -> None:
        found = []
        for kit in sync_kit.kits_with_helpers():
            found += sync_kit.problems(kit)
        for kit in sync_net.games_with_net():
            found += sync_net.problems(kit)
        self.assertEqual(found, [], "run: sync_kit.py --all and sync_net.py --all")

    def test_check_mode_reports_a_drifted_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp) / "k"
            kit.mkdir()
            (kit / "project.godot").write_text("config_version=5\n")
            sync_kit.sync(kit)
            self.assertEqual(sync_kit.problems(kit), [])
            (kit / "addons/bp_kit/kit_util.gd").write_text("# edited copy\n")
            self.assertTrue(any("differs" in p for p in sync_kit.problems(kit)))
            shutil.rmtree(kit / "addons/bp_kit")
            self.assertTrue(any("missing" in p for p in sync_kit.problems(kit)))


if __name__ == "__main__":
    unittest.main()
