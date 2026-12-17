"""T-08: every game fills a phone screen and exports to the web.

Fails when any games/*/project.godot lacks a stretch mode (a build without one
renders at design size in the top-left corner of a phone), is not on GL
Compatibility, or has no single-threaded "Web" preset. Also checks that
scripts/game/normalize.py fixes the kit shapes we vendor.
"""
from __future__ import annotations

import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("normalize", ROOT / "scripts/game/normalize.py")
normalize = importlib.util.module_from_spec(spec)
spec.loader.exec_module(normalize)

NO_DISPLAY = """config_version=5

[application]

config/name="Kit"
config/features=PackedStringArray("4.6", "Forward Plus")

[rendering]

renderer/rendering_method.mobile="gl_compatibility"
"""

DISABLED = """config_version=5

[display]

window/size/viewport_width=320
window/stretch/mode="disabled"

[input]

jump={}
"""

VIEWPORT_NO_ASPECT = """config_version=5

[display]

window/stretch/mode="viewport"

[rendering]

renderer/rendering_method="gl_compatibility"
"""


class ProjectSettingsTest(unittest.TestCase):
    def test_every_game_fits_a_phone_and_exports_to_web(self) -> None:
        # Games and the multiplayer kits (T-19) alike.
        games = sorted(p.parent for p in [*(ROOT / "games").glob("*/project.godot"),
                                           *(ROOT / "games").glob("_kits/*/project.godot")])
        self.assertIn(ROOT / "games/smoke", games)
        for game in games:
            with self.subTest(game=game.name):
                self.assertEqual(normalize.problems(game), [])

    def test_no_game_uses_a_reserved_site_name(self) -> None:
        # build_site.py --app serves the studio page at /studio/.
        self.assertFalse((ROOT / "games/studio").exists())

    def _kit(self, text: str, presets: bool = False) -> Path:
        d = Path(tempfile.mkdtemp(prefix="bp-normalize-"))
        self.addCleanup(shutil.rmtree, d, True)
        (d / "project.godot").write_text(text, encoding="utf-8")
        if presets:
            shutil.copyfile(ROOT / "games/smoke/export_presets.cfg", d / "export_presets.cfg")
        return d

    def test_check_flags_a_missing_stretch_mode(self) -> None:
        kit = self._kit(NO_DISPLAY, presets=True)
        found = normalize.problems(kit)
        self.assertTrue(any("window/stretch/mode is unset" in p for p in found), found)
        self.assertEqual(normalize.main([str(kit), "--check"]), 1)

    def test_normalize_adds_display_renderer_and_preset(self) -> None:
        kit = self._kit(NO_DISPLAY)
        normalize.normalize(kit)
        text = (kit / "project.godot").read_text()
        self.assertIn('window/stretch/mode="canvas_items"', text)
        self.assertIn('window/stretch/aspect="expand"', text)
        self.assertIn('renderer/rendering_method="gl_compatibility"', text)
        self.assertIn('"GL Compatibility"', text)
        self.assertNotIn("Forward Plus", text)
        self.assertEqual(normalize.problems(kit), [])
        # Running it twice changes nothing.
        self.assertEqual(normalize.normalize(kit), [])

    def test_disabled_mode_is_replaced_and_other_sections_kept(self) -> None:
        kit = self._kit(DISABLED)
        normalize.normalize(kit)
        text = (kit / "project.godot").read_text()
        self.assertIn('window/stretch/mode="canvas_items"', text)
        self.assertNotIn('"disabled"', text)
        self.assertIn("window/size/viewport_width=320", text)
        self.assertIn("[input]\n\njump={}", text)
        self.assertEqual(normalize.problems(kit), [])

    def test_kit_presets_are_kept(self) -> None:
        kit = self._kit(VIEWPORT_NO_ASPECT)
        (kit / "export_presets.cfg").write_text(
            '[preset.0]\n\nname="Linux"\nplatform="Linux"\n\n[preset.0.options]\n\nbinary_format/embed_pck=false\n')
        normalize.normalize(kit)
        text = (kit / "export_presets.cfg").read_text()
        self.assertIn('name="Linux"', text)
        self.assertIn("[preset.1]", text)
        self.assertIn("[preset.1.options]", text)
        self.assertEqual(normalize.problems(kit), [])

    def test_kit_web_preset_is_made_single_threaded(self) -> None:
        kit = self._kit(VIEWPORT_NO_ASPECT)
        (kit / "export_presets.cfg").write_text(
            '[preset.0]\n\nname="Linux"\n\n[preset.1]\n\nname="Web"\nplatform="Web"\n\n'
            '[preset.1.options]\n\nvariant/thread_support=true\nhtml/canvas_resize_policy=2\n')
        normalize.normalize(kit)
        text = (kit / "export_presets.cfg").read_text()
        self.assertEqual(text.count('name="Web"'), 1)
        self.assertIn("variant/thread_support=false", text)
        self.assertNotIn("thread_support=true", text)
        self.assertIn("html/canvas_resize_policy=2", text)
        self.assertEqual(normalize.problems(kit), [])

    def test_viewport_mode_is_kept_and_gets_an_aspect(self) -> None:
        kit = self._kit(VIEWPORT_NO_ASPECT)
        normalize.normalize(kit)
        text = (kit / "project.godot").read_text()
        self.assertIn('window/stretch/mode="viewport"', text)
        self.assertIn('window/stretch/aspect="expand"', text)
        self.assertEqual(normalize.problems(kit), [])


if __name__ == "__main__":
    unittest.main()
