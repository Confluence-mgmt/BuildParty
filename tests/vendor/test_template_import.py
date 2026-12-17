"""T-03: vendored Summer templates import, load and run headless on stock Godot.

Uses T-02's pinned stock Godot via scripts/ci/install-godot.sh (shared cache),
or $GODOT_BIN. Also proves the checker catches a parse error.
"""
from __future__ import annotations

import importlib.util
import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("template_check", ROOT / "scripts/vendor/template_check.py")
template_check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(template_check)

VENDORED_TEMPLATES = ["3d-city-kit", "3d-fps-old-school", "3d-procedural-road-world"]


class TemplateImportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.godot = template_check.godot_bin()

    def test_vendored_templates_work_on_stock_godot(self) -> None:
        for slug in VENDORED_TEMPLATES:
            with self.subTest(template=slug):
                r = template_check.check(slug, self.godot)
                self.assertTrue(r["ok"], r)
                self.assertGreater(r["loaded"], 0)

    def test_timeout_reported_as_failure(self) -> None:
        code, out = template_check.run(["bash", "-c", "echo started; sleep 5"], 1)
        self.assertEqual(code, 124)
        self.assertIn("TIMEOUT", out)

    def test_checker_catches_parse_error(self) -> None:
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "broken"
            p.mkdir()
            (p / "project.godot").write_text('[application]\nconfig/name="broken"\nrun/main_scene="res://main.tscn"\n')
            (p / "main.gd").write_text("extends Node\nfunc _ready() -> void:\n\tvar x: int = \n")
            (p / "main.tscn").write_text(
                '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n'
                '[node name="Main" type="Node"]\nscript = ExtResource("1")\n'
            )
            with redirect_stdout(io.StringIO()):
                r = template_check.check(str(p), self.godot)
        self.assertFalse(r["ok"])
        self.assertTrue(any("Parse Error" in e for e in r["errors"]))


if __name__ == "__main__":
    unittest.main()
