"""T-24: every game's addons/bp_persist/ is an exact copy of games/_shared/persist/.

Godot cannot load res:// files from outside a project, so games carry a copy
of the Persist module. Run `python3 scripts/game/sync_persist.py --all` after
changing games/_shared/persist.
"""
from __future__ import annotations

import importlib.util
import re
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("sync_persist", ROOT / "scripts/game/sync_persist.py")
sync_persist = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_persist)


class PersistCopies(unittest.TestCase):
    def test_shared_module_exists(self) -> None:
        names = [p.name for p in sync_persist.source_files()]
        self.assertEqual(names, ["persist.gd", "world_saver.gd"])
        self.assertTrue((ROOT / "games/_shared/persist/README.md").is_file())

    def test_mp_smoke_uses_the_persist_module(self) -> None:
        self.assertIn(ROOT / "games/mp-smoke", sync_persist.games_with_persist())

    def test_the_kits_use_the_persist_module(self) -> None:
        # T-24b: the three multiplayer starters save their worlds too.
        have = set(sync_persist.games_with_persist())
        for kit in ("platformer", "arena", "open-world"):
            self.assertIn(ROOT / "games/_kits" / kit, have)

    def test_every_copy_matches_the_source(self) -> None:
        found = []
        for game in sync_persist.games_with_persist():
            found += sync_persist.problems(game)
        self.assertEqual(found, [], "run: python3 scripts/game/sync_persist.py --all")

    def test_games_with_a_copy_register_the_autoload_after_net(self) -> None:
        for game in sync_persist.games_with_persist():
            text = (game / "project.godot").read_text()
            persist = re.search(r'^Persist="\*res://addons/bp_persist/world_saver\.gd"$', text, re.M)
            net = re.search(r'^Net="\*res://addons/bp_net/net\.gd"$', text, re.M)
            self.assertIsNotNone(persist, f"{game.name}/project.godot lacks the Persist autoload")
            self.assertIsNotNone(net, f"{game.name}: Persist needs the Net autoload")
            self.assertLess(net.start(), persist.start(), f"{game.name}: register Persist after Net")

    def test_games_with_a_copy_have_a_world_state(self) -> None:
        for game in sync_persist.games_with_persist():
            scripts = [p.read_text() for p in game.rglob("*.gd") if "addons" not in p.parts]
            self.assertTrue(any("bp_world_state" in s and "func get_state" in s and "func set_state" in s for s in scripts),
                            f"{game.name} has no WorldState (group bp_world_state with get_state/set_state)")

    def test_check_mode_reports_a_drifted_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            game = Path(tmp) / "g"
            game.mkdir()
            (game / "project.godot").write_text("config_version=5\n")
            sync_persist.sync(game)
            self.assertEqual(sync_persist.problems(game), [])
            (game / "addons/bp_persist/persist.gd").write_text("# edited copy\n")
            self.assertTrue(any("differs" in p for p in sync_persist.problems(game)))
            shutil.rmtree(game / "addons/bp_persist")
            self.assertTrue(any("missing" in p for p in sync_persist.problems(game)))

    def test_bumper_is_not_exported(self) -> None:
        presets = (ROOT / "games/mp-smoke/export_presets.cfg").read_text()
        self.assertRegex(presets, r'exclude_filter="[^"]*\bci/\*')
        self.assertTrue((ROOT / "games/mp-smoke/ci/bumper.gd").is_file())


if __name__ == "__main__":
    unittest.main()
