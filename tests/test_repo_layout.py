"""T-01 acceptance checks: repo layout, CLAUDE.md rules, PROGRESS waves, CI gate."""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED = [
    "CLAUDE.md",
    "docs/spec.md",
    "docs/PROGRESS.md",
    "docs/decisions/0001-stack.md",
    ".claude/agents/reviewer.md",
    ".claude/agents/playtester.md",
    ".claude/agents/debugger.md",
    ".claude/skills/README.md",
    ".claude/settings.json",
    ".claude/hooks/guard.py",
    ".github/workflows/ci.yml",
    "vendor/README.md",
    "vendor/LICENSES.md",
    "app/README.md",
    "server/README.md",
    "games/README.md",
    "tests/README.md",
]

# Each rule CLAUDE.md must state, as a regex (case-insensitive).
CLAUDE_RULES = {
    "one repo": r"one repo only",
    "read progress and task first": r"docs/PROGRESS\.md.*\n?.*docs/tasks/T-xx",
    "tests first": r"tests first",
    "one task one PR": r"one task = one branch = one PR",
    "never push to main": r"never push to `main`",
    "no deleting tests / vendor / secrets": r"never\*\* delete, skip or weaken a test",
    "screenshot": r"screenshot or short clip",
    "update progress": r"update `docs/PROGRESS\.md` in every PR",
    "stuck rule": r"after 3 failed attempts",
    "godot": r"godot 4\.x",
    "colyseus": r"colyseus",
    "claude only": r"claude only",
    "borrow first": r"borrow first",
    "license notices": r"license",
}


class LayoutTest(unittest.TestCase):
    def test_required_files_exist(self) -> None:
        missing = [p for p in REQUIRED if not (ROOT / p).is_file()]
        self.assertEqual(missing, [])

    def test_task_files_t01_to_t08(self) -> None:
        tasks = ROOT / "docs" / "tasks"
        for n in range(1, 9):
            files = list(tasks.glob(f"T-0{n}-*.md"))
            self.assertEqual(len(files), 1, f"expected one file for T-0{n}")
            text = files[0].read_text()
            for section in ("## Goal", "## Files", "## Acceptance checks", "## Out of scope"):
                self.assertIn(section, text, f"{files[0].name} lacks {section}")
            self.assertRegex(text, r"Depends on:")
            self.assertRegex(text, r"Allowed protected paths:")

    def test_claude_md_short_and_complete(self) -> None:
        text = (ROOT / "CLAUDE.md").read_text()
        self.assertLessEqual(len(text.splitlines()), 90, "CLAUDE.md should stay about 80 lines")
        for name, pattern in CLAUDE_RULES.items():
            with self.subTest(rule=name):
                self.assertRegex(text, re.compile(pattern, re.IGNORECASE))

    def test_progress_waves(self) -> None:
        text = (ROOT / "docs" / "PROGRESS.md").read_text()
        done = text.split("## Done", 1)[1].split("##", 1)[0]
        self.assertIn("T-01", done)
        waves = {"2": ["T-02", "T-03"], "3": ["T-04", "T-05"], "4": ["T-06", "T-07"], "5": ["T-08"]}
        for wave, ids in waves.items():
            for tid in ids:
                self.assertRegex(text, rf"\|\s*{wave}\s*\|\s*\[{tid}\b", f"{tid} not in wave {wave}")

    def test_ci_has_required_check_named_ci(self) -> None:
        text = (ROOT / ".github" / "workflows" / "ci.yml").read_text()
        self.assertRegex(text, r"(?m)^  ci:\n(?:    .*\n)*?    name: ci$")

    def test_hook_wired_in_settings(self) -> None:
        settings = json.loads((ROOT / ".claude" / "settings.json").read_text())
        cmds = [h["command"] for m in settings["hooks"]["PreToolUse"] for h in m["hooks"]]
        self.assertTrue(any("guard.py" in c for c in cmds))


if __name__ == "__main__":
    unittest.main()
