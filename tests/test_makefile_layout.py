"""T-15h: the Makefile has no shared lines that every PR edits.

Green PRs lost their CI runs to merge conflicts on two Makefile lines: one
`.PHONY:` line listing every target and the `test:` line listing every
suite (PR 76 lost 4 of 7 green runs that way). Now each target carries its
own `.PHONY: <target>` line, each suite registers itself with
`TEST_SUITES += <suite>` inside its own block, and `test:` reads the list.
"""
from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAKEFILE = ROOT / "Makefile"
SHARD = ROOT / "scripts" / "ci" / "test_shard.py"

# The suites `make test` ran before T-15h. New suites need not be added here:
# this only proves the restructure dropped none.
SUITES_BEFORE_T15H = """
licenses-test packages-test web-test auth-test sandbox-test app-test harness-test
gates-test flow-test e2e-test buddy-test producer-test director-test feedback-test
assets-test mp-test worlds-test gamehost-test livereload-test callout-test
mergequeue-test live-world-test gamestore-test gallery-test safety-test
remix-test budget-test obs-test backup-test engines-test
""".split()

TARGET = re.compile(r"^([a-z0-9][a-z0-9-]*):(?!=)")


def lines() -> list[str]:
    return MAKEFILE.read_text().splitlines()


def defined_targets() -> list[str]:
    return [m.group(1) for line in lines() if (m := TARGET.match(line))]


def registered_suites() -> list[str]:
    return [line.split("+=", 1)[1].strip() for line in lines()
            if line.startswith("TEST_SUITES +=")]


def make_test_suites() -> list[str]:
    out = subprocess.run(["make", "--no-print-directory", "-s", "test-suites"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    return out.split()


def shard(name: str) -> list[str]:
    out = subprocess.run([sys.executable, str(SHARD), "--list", name], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    return out.split()


class PhonyTest(unittest.TestCase):
    def test_one_target_per_phony_line(self) -> None:
        for line in lines():
            if line.startswith(".PHONY:"):
                with self.subTest(line=line[:80]):
                    self.assertEqual(len(line.split(":", 1)[1].split()), 1,
                                     "one `.PHONY: <target>` line per target (T-15h)")

    def test_every_target_declares_phony_just_above_it(self) -> None:
        text = lines()
        for i, line in enumerate(text):
            m = TARGET.match(line)
            if not m:
                continue
            target = m.group(1)
            above = [t for t in text[max(0, i - 2):i] if not t.startswith("TEST_SUITES +=")]
            with self.subTest(target=target):
                self.assertIn(f".PHONY: {target}", above,
                              f"put `.PHONY: {target}` on the line above `{target}:`")

    def test_make_sees_every_target_as_phony(self) -> None:
        db = subprocess.run(["make", "-pRrq", ":"], cwd=ROOT, capture_output=True, text=True).stdout
        phony = set()
        for line in db.splitlines():
            if line.startswith(".PHONY:"):
                phony.update(line.split(":", 1)[1].split())
        self.assertEqual(sorted(set(defined_targets()) - phony), [])


class TestSuitesTest(unittest.TestCase):
    def test_test_rule_names_no_suite(self) -> None:
        rule = [line for line in lines() if line.startswith("test:")]
        self.assertEqual(rule, ["test: app-test-deps $$(TEST_SUITES)"])
        self.assertIn(".SECONDEXPANSION:", lines(), "test: must see suites defined below it")

    def test_each_suite_registers_next_to_its_target(self) -> None:
        text = lines()
        for i, line in enumerate(text):
            if not line.startswith("TEST_SUITES +="):
                continue
            suite = line.split("+=", 1)[1].strip()
            with self.subTest(suite=suite):
                self.assertEqual(len(suite.split()), 1, "one suite per TEST_SUITES line")
                self.assertEqual(text[i + 1:i + 3], [f".PHONY: {suite}", text[i + 2]])
                self.assertTrue(text[i + 2].startswith(f"{suite}:"),
                                f"`TEST_SUITES += {suite}` goes just above `.PHONY: {suite}`")

    def test_make_and_the_file_agree(self) -> None:
        self.assertEqual(make_test_suites(), registered_suites())
        self.assertEqual(len(registered_suites()), len(set(registered_suites())))

    def test_no_suite_dropped(self) -> None:
        self.assertEqual(sorted(set(SUITES_BEFORE_T15H) - set(make_test_suites())), [])

    def test_shards_cover_make_test_exactly(self) -> None:
        got = shard("1") + shard("2") + shard("3")
        self.assertEqual(sorted(got), sorted(make_test_suites()))
        self.assertEqual(len(got), len(set(got)))

    def test_shard_assignment_unchanged(self) -> None:
        self.assertEqual(shard("2"), ["mp-test", "worlds-test", "gamehost-test", "livereload-test", "app-test"])
        self.assertEqual(shard("3"), ["callout-test", "mergequeue-test", "live-world-test", "engines-test", "gates-test"])
        self.assertEqual(shard("py"), ["packages-test"])


if __name__ == "__main__":
    unittest.main()
