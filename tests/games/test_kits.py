"""T-19: the multiplayer kits in games/_kits/ keep the kit contract.

Each kit: the template's LICENSE and a KIT.md (attribution, what changed),
the Net autoload, kit/world.tscn as main scene with a WorldState node,
kit/ci.json for scripts/ci/kit_check.py, the CI driver left out of the web
export, a GUT test that round-trips get_state/set_state, and a name that no
game in games/ uses (CI matrix entries are folder names, see
scripts/ci/game-dir.sh). The question flow (T-06, T-14) lists every kit.
"""
from __future__ import annotations

import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KITS = sorted(p.parent for p in (ROOT / "games/_kits").glob("*/project.godot"))


class KitContract(unittest.TestCase):
    def test_three_kits_in_different_genres(self) -> None:
        self.assertGreaterEqual(len(KITS), 3)
        bases = {json.loads((k / "template.json").read_text())["id"] for k in KITS}
        self.assertEqual(len(bases), len(KITS), "one Summer template per kit")

    def test_each_kit_keeps_the_contract(self) -> None:
        for kit in KITS:
            with self.subTest(kit=kit.name):
                project = (kit / "project.godot").read_text()
                self.assertRegex(project, r'(?m)^Net="\*res://addons/bp_net/net\.gd"$')
                self.assertIn('run/main_scene="res://kit/world.tscn"', project)
                self.assertIn("MIT License", (kit / "LICENSE").read_text())
                doc = (kit / "KIT.md").read_text()
                for heading in ("## Attribution", "## What changed", "## World state", "## Live edits"):
                    self.assertIn(heading, doc)
                world = (kit / "kit/world.tscn").read_text()
                self.assertIn('[node name="WorldState"', world)
                self.assertIn("func get_state()", (kit / "kit/world_state.gd").read_text())
                self.assertIn("func set_state(", (kit / "kit/world_state.gd").read_text())
                ci = json.loads((kit / "kit/ci.json").read_text())
                self.assertEqual(len(ci["dirs"]), 2)
                presets = (kit / "export_presets.cfg").read_text()
                self.assertRegex(presets, r'exclude_filter="[^"]*addons/bp_kit/ci_driver\.gd')
                tests = "".join(p.read_text() for p in (kit / "tests").glob("test_*.gd"))
                self.assertIn("func test_state_round_trip", tests)

    def test_level_files_are_exported(self) -> None:
        # T-26: the platformer builds its level from levels/*.txt with FileAccess at run
        # time. Plain text is not a resource, so a web export left them out and every
        # web client joined an empty world (no ground, "Node not found" for each tile).
        presets = (ROOT / "games/_kits/platformer/export_presets.cfg").read_text()
        self.assertRegex(presets, r'(?m)^include_filter="[^"]*levels/\*\.txt')

    def test_gameplay_is_not_in_autoloads(self) -> None:
        # Live edits (T-20) swap scenes and scripts; autoloads only reload on
        # restart, so kits keep gameplay out of new autoloads.
        for kit in KITS:
            with self.subTest(kit=kit.name):
                section = (kit / "project.godot").read_text().split("[autoload]")[1].split("\n[")[0]
                names = re.findall(r'(?m)^(\w+)=', section)
                self.assertEqual(names[0], "Net")
                # T-26: every kit hot reloads (T-20), so a party's game made from it does too.
                self.assertEqual(names[1], "Reload", "T-26: live updates, right after Net")
                self.assertEqual(names[2], "Persist", "T-24b: world saves, after Net and Reload")
                for name in names[3:]:
                    self.assertIn(name, ("GameManager", "Sfx"), "template autoloads only (music, sounds)")

    def test_world_state_saves_through_persist(self) -> None:
        # T-24b: Persist finds the WorldState by group; a schema version with a
        # migration step; players keyed by member id; KIT.md tells agents.
        for kit in KITS:
            with self.subTest(kit=kit.name):
                ws = (kit / "kit/world_state.gd").read_text()
                self.assertIn('add_to_group(&"bp_world_state")', ws)
                self.assertRegex(ws, r"(?m)^const STATE_VERSION := \d+$")
                self.assertIn("func migrate_state(from_version: int, state: Dictionary) -> Variant:", ws)
                self.assertIn("PlayerRoster", ws)
                self.assertNotIn("display_name]", ws, "players are keyed by member id, not display name")
                self.assertTrue((kit / "addons/bp_persist/world_saver.gd").is_file())
                self.assertIn("## Saves", (kit / "KIT.md").read_text())

    def test_names_do_not_clash_with_games(self) -> None:
        games = {p.parent.name for p in (ROOT / "games").glob("*/project.godot")}
        self.assertEqual(games & {k.name for k in KITS}, set())

    def test_game_dir_maps_names_to_folders(self) -> None:
        script = ROOT / "scripts/ci/game-dir.sh"
        for name, want in (("smoke", "games/smoke"), (KITS[0].name, f"games/_kits/{KITS[0].name}")):
            out = subprocess.run([str(script), name], cwd=ROOT, capture_output=True, text=True, check=True)
            self.assertEqual(out.stdout.strip(), want)
        bad = subprocess.run([str(script), "no-such-game"], cwd=ROOT, capture_output=True, text=True)
        self.assertNotEqual(bad.returncode, 0)

    def test_ci_matrix_lists_the_kits(self) -> None:
        ci = (ROOT / ".github/workflows/ci.yml").read_text()
        self.assertIn("find games/_kits -mindepth 2 -maxdepth 2 -name project.godot", ci)
        self.assertNotIn('"games/$GAME"', ci, "use scripts/ci/game-dir.sh so kits resolve")
        self.assertIn("kit_check.py", (ROOT / "scripts/ci/check.sh").read_text())

    def test_flow_offers_every_kit(self) -> None:
        kits_ts = (ROOT / "server/flow/src/kits.ts").read_text()
        for kit in KITS:
            self.assertIn(f'slug: "mp-{kit.name}"', kits_ts)


if __name__ == "__main__":
    unittest.main()
