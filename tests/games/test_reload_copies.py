"""T-20: the Reload module (games/_shared/reload) and its copies.

Games that carry addons/bp_reload/ must hold an exact copy and register the
autoload after Net. sync_reload.py --register is what the hot-reload test
(server/livereload/tests/godot) uses on a kit copy, so it is checked here too.
"""
from __future__ import annotations

import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("sync_reload", ROOT / "scripts/game/sync_reload.py")
sync_reload = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_reload)


class ReloadCopies(unittest.TestCase):
    def test_shared_module_exists(self) -> None:
        self.assertEqual([p.name for p in sync_reload.source_files()], ["reload.gd"])
        self.assertTrue((ROOT / "games/_shared/reload/README.md").is_file())

    def test_every_copy_matches_the_source(self) -> None:
        found = [p for g in sync_reload.games_with_reload() for p in sync_reload.problems(g)]
        self.assertEqual(found, [], "run: python3 scripts/game/sync_reload.py --all")

    def test_register_puts_reload_right_after_net(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            game = Path(tmp) / "g"
            shutil.copytree(ROOT / "games/mp-smoke", game, ignore=shutil.ignore_patterns(".godot"))
            self.assertTrue(sync_reload.problems(game))
            self.assertEqual(sync_reload.main([str(game), "--register"]), 0)
            self.assertEqual(sync_reload.problems(game), [])
            lines = (game / "project.godot").read_text().splitlines()
            net = lines.index('Net="*res://addons/bp_net/net.gd"')
            self.assertEqual(lines[net + 1], sync_reload.AUTOLOAD)
            sync_reload.register(game)  # twice: no second line
            self.assertEqual((game / "project.godot").read_text().count("bp_reload"), 1)

    def test_register_needs_net_first(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            game = Path(tmp) / "g"
            game.mkdir()
            (game / "project.godot").write_text("[autoload]\n")
            with self.assertRaises(SystemExit):
                sync_reload.register(game)


if __name__ == "__main__":
    unittest.main()
