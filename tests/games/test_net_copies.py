"""T-18: every game's addons/bp_net/ is an exact copy of games/_shared/net/.

Godot cannot load res:// files from outside a project, so games carry a copy
of the Net module. A drifted copy means a game runs netcode nobody reviewed:
run `python3 scripts/game/sync_net.py --all` after changing games/_shared/net.
"""
from __future__ import annotations

import importlib.util
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("sync_net", ROOT / "scripts/game/sync_net.py")
sync_net = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_net)


class NetCopies(unittest.TestCase):
    def test_shared_module_exists(self) -> None:
        names = [p.name for p in sync_net.source_files()]
        self.assertIn("net.gd", names)
        self.assertIn("net_util.gd", names)
        self.assertTrue((ROOT / "games/_shared/net/README.md").is_file())

    def test_mp_smoke_uses_the_net_module(self) -> None:
        self.assertIn(ROOT / "games/mp-smoke", sync_net.games_with_net())

    def test_every_copy_matches_the_source(self) -> None:
        found = []
        for game in sync_net.games_with_net():
            found += sync_net.problems(game)
        self.assertEqual(found, [], "run: python3 scripts/game/sync_net.py --all")

    def test_games_with_a_copy_register_the_autoload(self) -> None:
        line = re.compile(r'^Net="\*res://addons/bp_net/net\.gd"$', re.M)
        for game in sync_net.games_with_net():
            text = (game / "project.godot").read_text()
            self.assertRegex(text, line, f"{game.name}/project.godot lacks the Net autoload")

    def test_check_mode_reports_a_drifted_copy(self) -> None:
        import shutil
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            game = Path(tmp) / "g"
            (game).mkdir()
            (game / "project.godot").write_text("config_version=5\n")
            sync_net.sync(game)
            self.assertEqual(sync_net.problems(game), [])
            (game / "addons/bp_net/net.gd").write_text("# edited copy\n")
            self.assertTrue(any("differs" in p for p in sync_net.problems(game)))
            shutil.rmtree(game / "addons/bp_net")
            self.assertTrue(any("missing" in p for p in sync_net.problems(game)))

    def test_ci_driver_is_not_exported(self) -> None:
        presets = (ROOT / "games/mp-smoke/export_presets.cfg").read_text()
        self.assertRegex(presets, r'exclude_filter="[^"]*\bci/\*')


class NetAuthTimeoutTest(unittest.TestCase):
    """T-26: a slow web client (a phone, a busy browser) gets 15 s to send its token, not Godot's 3 s."""

    def test_server_sets_a_long_auth_timeout(self) -> None:
        text = (ROOT / "games/_shared/net/net.gd").read_text()
        self.assertIn("const AUTH_TIMEOUT_S := 15.0", text)
        self.assertIn("multiplayer.auth_timeout = AUTH_TIMEOUT_S", text)


if __name__ == "__main__":
    unittest.main()

