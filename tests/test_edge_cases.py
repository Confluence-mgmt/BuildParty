"""T-32b acceptance: every row of docs/spec.md "Edge cases" has a test that names it.

A test "names" a row when its title (node:test `test(...)`, Vitest `it(...)`
or `describe(...)`, Playwright `test(...)`) starts with the row's case, e.g.
`test("Friend leaves: their lanes pause, ...")`. The case is the first table
column without any quoted example: `Scope creep ("add an MMO")` -> `Scope creep`.
"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = ROOT / "docs" / "spec.md"
TEST_DIRS = [ROOT / "server", ROOT / "app" / "web" / "tests"]
TITLE = re.compile(r"""\b(?:test|it|describe)\(\s*(["'`])((?:\\.|(?!\1).)*)\1""")


def edge_cases() -> list[str]:
    text = SPEC.read_text(encoding="utf-8")
    section = text.split("## Edge cases", 1)[1].split("\n## ", 1)[0]
    cases = []
    for line in section.splitlines():
        if not line.startswith("|") or line.startswith("|---") or line.startswith("| Case"):
            continue
        case = line.split("|")[1].strip()
        case = re.sub(r"\s*\(.*\)\s*$", "", case)
        cases.append(case)
    return cases


def test_titles() -> list[str]:
    titles: list[str] = []
    for base in TEST_DIRS:
        for path in base.rglob("*"):
            if "node_modules" in path.parts or not path.is_file():
                continue
            if not re.search(r"\.(test|spec)\.tsx?$", path.name):
                continue
            src = path.read_text(encoding="utf-8", errors="replace")
            titles += [m.group(2).replace('\\"', '"') for m in TITLE.finditer(src)]
    return titles


class EdgeCaseCoverage(unittest.TestCase):
    def test_spec_has_the_twelve_rows(self) -> None:
        cases = edge_cases()
        self.assertGreaterEqual(len(cases), 12, cases)
        self.assertIn("Friend joins mid-session", cases)
        self.assertIn("Scope creep", cases)

    def test_every_edge_case_has_a_test_named_after_it(self) -> None:
        titles = test_titles()
        missing = [c for c in edge_cases() if not any(t.startswith(c) for t in titles)]
        self.assertEqual(missing, [], f"spec Edge cases rows with no test named after them: {missing}")


if __name__ == "__main__":
    unittest.main()
