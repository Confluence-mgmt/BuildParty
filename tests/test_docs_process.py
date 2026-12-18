"""T-49b acceptance checks: conflict-free docs indexes and the fast docs check.

The docs tool is scripts/docs/docs.mjs (node, no dependencies):
  check  fails on an unsorted index, a task or decision missing from its index,
         a broken index link, a misnamed progress file, or a PROGRESS.md that is
         not the generator's output; it prints the fix command.
  fix    (make docs-fix) sorts the indexes, adds missing lines, regenerates.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "scripts" / "docs" / "docs.mjs"
GIT_ENV = {
    **os.environ,
    "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
    "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
    "GIT_CONFIG_NOSYSTEM": "1", "HOME": tempfile.gettempdir(),
}


def tool(*args: str, root: Path | None = None) -> subprocess.CompletedProcess:
    cmd = ["node", str(TOOL), *args]
    if root is not None:
        cmd += ["--root", str(root)]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=60)


def write(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


TASKS_README = """# Task files

Template and rules.

## Index

- [T-01-alpha.md](T-01-alpha.md): T-01: alpha
- [T-02-beta.md](T-02-beta.md): T-02: beta
- [T-02b-beta-fix.md](T-02b-beta-fix.md): T-02b: beta fix
- [T-10-gamma.md](T-10-gamma.md): T-10: gamma
"""

DECISIONS_README = """# Decisions

- [0001-stack.md](0001-stack.md): 0001: stack
- [0002-ci.md](0002-ci.md): 0002: ci
- [0010-party.md](0010-party.md): 0010: party
"""


def make_fixture(root: Path) -> None:
    write(root / "docs/tasks/README.md", TASKS_README)
    for name, title in [("T-01-alpha", "T-01: alpha"), ("T-02-beta", "T-02: beta"),
                        ("T-02b-beta-fix", "T-02b: beta fix"), ("T-10-gamma", "T-10: gamma")]:
        write(root / f"docs/tasks/{name}.md", f"# {title}\n\nBody.\n")
    write(root / "docs/decisions/README.md", DECISIONS_README)
    for name in ["0001-stack", "0002-ci", "0010-party"]:
        write(root / f"docs/decisions/{name}.md", f"# {name}\n")
    write(root / "docs/progress/T-01.md", "## T-01: alpha\n\nAlpha notes.\n")
    write(root / "docs/progress/T-10.md", "## T-10: gamma\n\nGamma notes.\n")
    write(root / "docs/progress/T-02b.md", "## T-02b: beta fix\n\nSee [task](../tasks/T-02b-beta-fix.md).\n")
    write(root / "docs/progress/T-02.md", "## T-02: beta\n\nBeta notes.\n")
    write(root / "docs/progress/open-items.md", "## Repo settings\n\nNotes.\n")


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="docs-fixture-"))
        make_fixture(self.tmp)
        r = tool("gen-progress", root=self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def check(self) -> subprocess.CompletedProcess:
        return tool("check", root=self.tmp)

    def assertFailsWithFix(self, pattern: str) -> None:
        r = self.check()
        out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 1, out)
        self.assertRegex(out, pattern)
        self.assertIn("make docs-fix", out)


class CheckTest(Fixture):
    def test_clean_fixture_passes(self) -> None:
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_unsorted_task_index_fails(self) -> None:
        p = self.tmp / "docs/tasks/README.md"
        text = p.read_text()
        a = "- [T-02-beta.md](T-02-beta.md): T-02: beta\n"
        b = "- [T-02b-beta-fix.md](T-02b-beta-fix.md): T-02b: beta fix\n"
        p.write_text(text.replace(a + b, b + a))
        self.assertFailsWithFix(r"docs/tasks/README\.md.*out of order")

    def test_task_10_after_task_2_is_numeric(self) -> None:
        # T-10 sorts after T-02, not between T-01 and T-02 as plain text would.
        self.assertEqual(self.check().returncode, 0)

    def test_unsorted_decision_index_fails(self) -> None:
        p = self.tmp / "docs/decisions/README.md"
        lines = p.read_text().splitlines(keepends=True)
        lines[2], lines[4] = lines[4], lines[2]
        p.write_text("".join(lines))
        self.assertFailsWithFix(r"docs/decisions/README\.md.*out of order")

    def test_hand_edited_progress_fails(self) -> None:
        p = self.tmp / "docs/PROGRESS.md"
        p.write_text(p.read_text() + "\n- a hand-written line\n")
        self.assertFailsWithFix(r"docs/PROGRESS\.md.*generat")

    def test_progress_file_change_without_regenerating_fails(self) -> None:
        write(self.tmp / "docs/progress/T-01.md", "## T-01: alpha\n\nNew notes.\n")
        self.assertFailsWithFix(r"docs/PROGRESS\.md.*generat")

    def test_task_missing_from_index_fails(self) -> None:
        write(self.tmp / "docs/tasks/T-11-delta.md", "# T-11: delta\n")
        self.assertFailsWithFix(r"T-11-delta\.md.*not (linked|in)")

    def test_decision_missing_from_index_fails(self) -> None:
        write(self.tmp / "docs/decisions/0011-delta.md", "# 0011: delta\n")
        self.assertFailsWithFix(r"0011-delta\.md.*not (linked|in)")

    def test_broken_index_link_fails(self) -> None:
        (self.tmp / "docs/tasks/T-10-gamma.md").unlink()
        self.assertFailsWithFix(r"T-10-gamma\.md.*(missing|does not exist)")

    def test_order_is_checked_across_a_split_index(self) -> None:
        p = self.tmp / "docs/tasks/README.md"
        text = p.read_text().replace("- [T-02b-beta-fix.md]", "\nstray text\n\n- [T-02b-beta-fix.md]")
        text = text.replace("- [T-01-alpha.md](T-01-alpha.md): T-01: alpha\n", "")
        p.write_text(text + "- [T-01-alpha.md](T-01-alpha.md): T-01: alpha\n")
        self.assertFailsWithFix(r"split|out of order")
        self.assertEqual(tool("fix", root=self.tmp).returncode, 0)
        order = re.findall(r"^- \[(T-[^\]]+)\]", p.read_text(), re.M)
        self.assertEqual(order, ["T-01-alpha.md", "T-02-beta.md", "T-02b-beta-fix.md", "T-10-gamma.md"])

    def test_duplicate_index_line_fails(self) -> None:
        p = self.tmp / "docs/tasks/README.md"
        p.write_text(p.read_text() + "- [T-10-gamma.md](T-10-gamma.md): T-10: gamma\n")
        self.assertFailsWithFix(r"duplicate")

    def test_misnamed_progress_file_fails(self) -> None:
        write(self.tmp / "docs/progress/notes.md", "## Notes\n")
        self.assertFailsWithFix(r"docs/progress/notes\.md")

    def test_ui_task_files_are_accepted_and_sort_after_t_tasks(self) -> None:
        # UI tasks (UI-1, UI-2, ...) have their own task and progress files.
        p = self.tmp / "docs/tasks/README.md"
        write(self.tmp / "docs/tasks/UI-1-shell.md", "# UI-1: shell\n")
        p.write_text(p.read_text().replace(
            "- [T-01-alpha.md]", "- [UI-1-shell.md](UI-1-shell.md): UI-1: shell\n- [T-01-alpha.md]"))
        write(self.tmp / "docs/progress/UI-1.md", "## UI-1: shell\n\nShell notes.\n")
        self.assertEqual(self.check().returncode, 1)
        r = tool("fix", root=self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        order = re.findall(r"^- \[([^\]]+)\]", p.read_text(), re.M)
        self.assertEqual(order[-1], "UI-1-shell.md")
        self.assertIn("Shell notes.", (self.tmp / "docs/PROGRESS.md").read_text())

    def test_docs_fix_repairs_everything(self) -> None:
        p = self.tmp / "docs/tasks/README.md"
        lines = p.read_text().splitlines(keepends=True)
        idx = [i for i, l in enumerate(lines) if l.startswith("- [")]
        lines[idx[0]], lines[idx[-1]] = lines[idx[-1]], lines[idx[0]]
        p.write_text("".join(lines))
        write(self.tmp / "docs/tasks/T-03-delta.md", "# T-03: delta things\n")
        write(self.tmp / "docs/progress/T-03.md", "## T-03: delta things\n\nDelta.\n")
        prog = self.tmp / "docs/PROGRESS.md"
        prog.write_text(prog.read_text() + "hand edit\n")
        self.assertEqual(self.check().returncode, 1)
        r = tool("fix", root=self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        text = p.read_text()
        self.assertIn("- [T-03-delta.md](T-03-delta.md): T-03: delta things\n", text)
        order = re.findall(r"^- \[(T-[^\]]+)\]", text, re.M)
        self.assertEqual(order, ["T-01-alpha.md", "T-02-beta.md", "T-02b-beta-fix.md",
                                 "T-03-delta.md", "T-10-gamma.md"])
        # The text around the index is untouched.
        self.assertTrue(text.startswith("# Task files\n\nTemplate and rules.\n\n## Index\n\n"))
        # A second fix changes nothing.
        before = {f: f.read_bytes() for f in self.tmp.rglob("*.md")}
        tool("fix", root=self.tmp)
        self.assertEqual(before, {f: f.read_bytes() for f in self.tmp.rglob("*.md")})


class GenerateTest(Fixture):
    def test_header_and_task_order(self) -> None:
        text = (self.tmp / "docs/PROGRESS.md").read_text()
        self.assertTrue(text.startswith("# Progress\n"))
        self.assertRegex(text, r"(?i)generated.*do not edit")
        self.assertIn("docs/progress/T-xx.md", text)
        self.assertIn("make docs-fix", text)
        pos = [text.index(h) for h in ["## T-02: beta", "## T-02b: beta fix", "## T-10: gamma",
                                       "## Repo settings"]]
        self.assertEqual(pos, sorted(pos), "task-number order, open items last")

    def test_links_are_rewritten_for_docs(self) -> None:
        text = (self.tmp / "docs/PROGRESS.md").read_text()
        self.assertIn("[task](tasks/T-02b-beta-fix.md)", text)
        self.assertNotIn("../tasks/", text)

    def test_link_titles_and_code_spans(self) -> None:
        write(self.tmp / "docs/progress/T-01.md",
              '## T-01: alpha\n\n[t](../tasks/T-01-alpha.md "title") and `[x](../keep.md)`\n\n'
              '```\n[y](../keep2.md)\n```\n')
        tool("gen-progress", root=self.tmp)
        text = (self.tmp / "docs/PROGRESS.md").read_text()
        self.assertIn('[t](tasks/T-01-alpha.md "title")', text)
        self.assertIn("`[x](../keep.md)`", text)
        self.assertIn("[y](../keep2.md)", text)

    def test_generated_links_resolve(self) -> None:
        # Every relative link in the real generated PROGRESS.md points at a real file.
        text = (ROOT / "docs/PROGRESS.md").read_text()
        text = re.sub(r"(?ms)^```.*?^```", "", text)
        text = re.sub(r"`[^`]*`", "", text)
        broken = []
        for target in re.findall(r"\]\(([^)\s#]+)", text):
            if re.match(r"^[a-z][a-z0-9+.-]*:", target) or target.startswith("/"):
                continue
            if not (ROOT / "docs" / target).exists():
                broken.append(target)
        self.assertEqual(broken, [])

    def test_root_without_value_is_a_usage_error(self) -> None:
        r = subprocess.run(["node", str(TOOL), "check", "--root"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)
        self.assertIn("usage", r.stderr)

    def test_generator_is_deterministic(self) -> None:
        a = (self.tmp / "docs/PROGRESS.md").read_bytes()
        tool("gen-progress", root=self.tmp)
        self.assertEqual(a, (self.tmp / "docs/PROGRESS.md").read_bytes())

    def test_gen_progress_wrapper(self) -> None:
        (self.tmp / "docs/PROGRESS.md").unlink()
        r = subprocess.run([str(ROOT / "scripts/gen-progress"), "--root", str(self.tmp)],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.check().returncode, 0)


class PairingTest(Fixture):
    """T-49c: every task file has a progress file and every progress file a task file."""

    def test_task_without_progress_fails(self) -> None:
        (self.tmp / "docs/progress/T-10.md").unlink()
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"docs/tasks/T-10-gamma\.md: no docs/progress/T-10\.md")

    def test_progress_without_task_fails(self) -> None:
        write(self.tmp / "docs/progress/T-11.md", "## T-11: delta\n\nNotes.\n")
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"docs/progress/T-11\.md: no task file docs/tasks/T-11-\*\.md")

    def test_folded_into_task_needs_no_progress(self) -> None:
        write(self.tmp / "docs/tasks/T-10-gamma.md",
              "# T-10: gamma\n\n- Wave: 1\n- Status: done, folded into T-02 (notes in T-02's file).\n")
        (self.tmp / "docs/progress/T-10.md").unlink()
        tool("gen-progress", root=self.tmp)
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_folded_mention_in_prose_does_not_exempt(self) -> None:
        # Only the task's own "- Status:" header line can mark it folded.
        write(self.tmp / "docs/tasks/T-10-gamma.md",
              "# T-10: gamma\n\n## Goal\n\nT-04b was folded into T-04; this one is not.\n")
        (self.tmp / "docs/progress/T-10.md").unlink()
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"T-10-gamma\.md: no docs/progress/T-10\.md")

    def test_folded_into_unknown_prefix_does_not_exempt(self) -> None:
        write(self.tmp / "docs/tasks/T-10-gamma.md", "# T-10: gamma\n\n- Status: folded into abc-1\n")
        (self.tmp / "docs/progress/T-10.md").unlink()
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"T-10-gamma\.md: no docs/progress/T-10\.md")

    def test_folded_into_a_missing_task_does_not_exempt(self) -> None:
        write(self.tmp / "docs/tasks/T-10-gamma.md", "# T-10: gamma\n\n- Status: folded into T-99\n")
        (self.tmp / "docs/progress/T-10.md").unlink()
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"T-10-gamma\.md: .*folded into T-99.*no such task")

    def test_suffix_ids_do_not_pair_with_the_base_task(self) -> None:
        # T-02 and T-02b are different tasks: each needs its own pair.
        (self.tmp / "docs/progress/T-02b.md").unlink()
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"T-02b-beta-fix\.md: no docs/progress/T-02b\.md")

    def test_open_items_needs_no_task(self) -> None:
        self.assertEqual(self.check().returncode, 0)

    def test_ui_prefix_pairs_too(self) -> None:
        p = self.tmp / "docs/tasks/README.md"
        write(self.tmp / "docs/tasks/UI-1-shell.md", "# UI-1: shell\n")
        p.write_text(p.read_text() + "- [UI-1-shell.md](UI-1-shell.md): UI-1: shell\n")
        tool("gen-progress", root=self.tmp)
        self.assertFailsWithFix(r"UI-1-shell\.md: no docs/progress/UI-1\.md")
        write(self.tmp / "docs/progress/UI-1.md", "## UI-1: shell\n\nNotes.\n")
        tool("gen-progress", root=self.tmp)
        r = self.check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


class LinkRewriteTest(Fixture):
    """T-49c: reference-style and angle-bracket links survive the move to docs/."""

    def gen(self, body: str) -> str:
        write(self.tmp / "docs/progress/T-01.md", "## T-01: alpha\n\n" + body)
        r = tool("gen-progress", root=self.tmp)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return (self.tmp / "docs/PROGRESS.md").read_text()

    def test_reference_definition_is_rewritten(self) -> None:
        text = self.gen("See [the task][t].\n\n[t]: ../tasks/T-01-alpha.md\n"
                        '  [u]: ../tasks/T-02-beta.md#goal "Beta"\n')
        self.assertIn("[t]: tasks/T-01-alpha.md\n", text)
        self.assertIn('  [u]: tasks/T-02-beta.md#goal "Beta"\n', text)
        self.assertNotIn("../tasks/", text)

    def test_angle_bracket_links_are_rewritten(self) -> None:
        text = self.gen("[a](<../x y.md>), [b](<../tasks/T-01-alpha.md> \"t\") and "
                        "[c]: <../z w.md>\n\n[d]: <../tasks/T-02-beta.md>\n")
        self.assertIn("[a](<x y.md>)", text)
        self.assertIn('[b](<tasks/T-01-alpha.md> "t")', text)
        self.assertIn("[d]: <tasks/T-02-beta.md>", text)

    def test_reference_and_angle_links_resolve(self) -> None:
        text = self.gen("[t]: ../tasks/T-01-alpha.md\n\n[a](<../tasks/T-02-beta.md>)\n")
        targets = re.findall(r"^\[t\]: (\S+)$", text, re.M) + re.findall(r"\]\(<([^>]+)>\)", text)
        self.assertEqual(len(targets), 2)
        for t in targets:
            self.assertTrue((self.tmp / "docs" / t).is_file(), t)

    def test_absolute_anchor_and_code_are_kept(self) -> None:
        text = self.gen("[w]: https://example.com/x\n[h]: #top\n[r]: /docs/x.md\n"
                        "`[k]: ../keep.md`\n\n```\n[f]: ../keep2.md\n[g](<../keep3.md>)\n```\n")
        for keep in ["[w]: https://example.com/x", "[h]: #top", "[r]: /docs/x.md",
                     "`[k]: ../keep.md`", "[f]: ../keep2.md", "[g](<../keep3.md>)"]:
            self.assertIn(keep, text)

    def test_footnotes_are_left_alone(self) -> None:
        text = self.gen("A claim.[^1]\n\n[^1]: See the notes here\n[^n]: ../not-a-link.md\n")
        self.assertIn("[^1]: See the notes here\n", text)
        self.assertIn("[^n]: ../not-a-link.md\n", text)

    def test_prose_that_looks_like_a_definition_is_kept(self) -> None:
        text = self.gen("[Note]: see below for more\n[t]: ../tasks/T-01-alpha.md 'ok'\n")
        self.assertIn("[Note]: see below for more\n", text)
        self.assertIn("[t]: tasks/T-01-alpha.md 'ok'\n", text)

    def test_inline_links_still_work(self) -> None:
        text = self.gen("[t](../tasks/T-01-alpha.md) and [u](../tasks/T-02-beta.md#x 'q')\n")
        self.assertIn("[t](tasks/T-01-alpha.md)", text)
        self.assertIn("[u](tasks/T-02-beta.md#x 'q')", text)


class PrefixTest(unittest.TestCase):
    """T-49c: task prefixes live in one list in scripts/docs/docs.mjs."""

    def test_one_prefix_list(self) -> None:
        text = TOOL.read_text()
        m = re.search(r'(?m)^export const TASK_PREFIXES = \[([^\]]*)\];', text)
        self.assertIsNotNone(m, "TASK_PREFIXES list missing")
        self.assertEqual(re.findall(r'"([A-Z]+)"', m.group(1))[:2], ["T", "UI"])
        # No other hard-coded task-prefix pattern.
        body = text.replace(m.group(0), "")
        bad = re.findall(r".*(?:T\|UI|\(\?:T\||\^T-|\bT-\().*", body)
        self.assertEqual(bad, [], "a second hard-coded prefix list")

    def test_new_prefix_is_one_line(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="docs-prefix-"))
        try:
            src = TOOL.read_text().replace('export const TASK_PREFIXES = ["T", "UI"',
                                           'export const TASK_PREFIXES = ["T", "UI", "RS"', 1)
            (tmp / "scripts/docs").mkdir(parents=True)
            (tmp / "scripts/docs/docs.mjs").write_text(src)
            make_fixture(tmp)
            p = tmp / "docs/tasks/README.md"
            write(tmp / "docs/tasks/RS-1-scout.md", "# RS-1: scout\n")
            write(tmp / "docs/progress/RS-1.md", "## RS-1: scout\n\nNotes.\n")
            r = subprocess.run(["node", str(tmp / "scripts/docs/docs.mjs"), "fix", "--root", str(tmp)],
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            order = re.findall(r"^- \[([^\]]+)\]", p.read_text(), re.M)
            self.assertEqual(order[-1], "RS-1-scout.md")
            # Without the list entry the same tree fails loudly.
            r = tool("check", root=tmp)
            self.assertEqual(r.returncode, 1)
            self.assertIn("RS-1", r.stdout)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class PrCheckTest(unittest.TestCase):
    """T-49c: a PR that changes code must add or change its own docs/progress/<id>.md."""

    def git(self, *args: str) -> str:
        r = subprocess.run(["git", "-C", str(self.repo), *args], capture_output=True, text=True,
                           env=GIT_ENV, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return r.stdout

    def setUp(self) -> None:
        self.repo = Path(tempfile.mkdtemp(prefix="docs-pr-"))
        self.git("init", "-q", "-b", "main")
        make_fixture(self.repo)
        write(self.repo / "server/app.ts", "export const a = 1;\n")
        self.git("add", "-A")
        self.git("commit", "-qm", "base")
        self.git("checkout", "-qb", "work")
        self.summary = self.repo / "summary.md"

    def tearDown(self) -> None:
        shutil.rmtree(self.repo, ignore_errors=True)

    def commit(self, files: dict[str, str], msg: str = "change") -> None:
        for rel, text in files.items():
            write(self.repo / rel, text)
        self.git("add", "-A")
        self.git("commit", "-qm", msg)

    def pr_check(self, branch: str = "", title: str = "", labels: str = "") -> subprocess.CompletedProcess:
        env = {**os.environ, "GITHUB_STEP_SUMMARY": str(self.summary)}
        env.pop("BP_TASK", None)
        cmd = ["node", str(TOOL), "pr-check", "--root", str(self.repo), "--base", "main", "--head", "HEAD",
               "--branch", branch, "--title", title, "--labels", labels]
        return subprocess.run(cmd, capture_output=True, text=True, timeout=60, env=env)

    def assertFails(self, r: subprocess.CompletedProcess, pattern: str) -> None:
        out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 1, out)
        self.assertRegex(out, pattern)

    def assertPasses(self, r: subprocess.CompletedProcess) -> None:
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_code_only_pr_fails_then_passes_with_its_note(self) -> None:
        self.commit({"server/app.ts": "export const a = 2;\n"})
        r = self.pr_check(branch="task/T-10-gamma", title="T-10: gamma")
        self.assertFails(r, r"docs/progress/T-10\.md")
        self.assertRegex(r.stdout, r"(?m)^Fix: .*docs/progress/T-10\.md.*make docs-fix")
        self.commit({"docs/progress/T-10.md": "## T-10: gamma\n\nMore notes.\n"})
        self.assertPasses(self.pr_check(branch="task/T-10-gamma", title="T-10: gamma"))

    def test_another_tasks_note_does_not_count(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-02.md": "## T-02: beta\n\nx\n"})
        self.assertFails(self.pr_check(branch="task/T-10-gamma"), r"docs/progress/T-10\.md")

    def test_docs_only_pr_passes(self) -> None:
        self.commit({"docs/features/x.md": "# x\n"})
        self.assertPasses(self.pr_check(branch="claude/project-thread-abc"))

    def test_id_from_bp_task_in_commit_message(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-02b.md": "## T-02b\n\nx\n"},
                    msg="work\n\nBP_TASK=T-02b")
        self.assertPasses(self.pr_check(branch="claude/project-thread-4nokap"))

    def test_id_from_pr_title(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-15d.md": "## T-15d: incident\n"})
        self.assertPasses(self.pr_check(branch="claude/project-thread-9uj3o9", title="T-15d: fix flaky test job"))

    def test_incident_task_counts(self) -> None:
        self.commit({"server/app.ts": "x\n"})
        self.assertFails(self.pr_check(title="T-15d: incident fix"), r"docs/progress/T-15d\.md")

    def test_ui_task_id(self) -> None:
        self.commit({"app/x.ts": "x\n", "docs/progress/UI-2.md": "## UI-2\n"})
        self.assertPasses(self.pr_check(title="UI-2: board"))

    def test_unpadded_id_matches_padded_note(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-02.md": "## T-02\n\nx\n"})
        self.assertPasses(self.pr_check(title="T-2: beta"))

    def test_guard_style_branch_names(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-02.md": "## T-02\n"})
        self.assertPasses(self.pr_check(branch="t02-quick"))

    def test_no_task_id_fails_with_a_hint(self) -> None:
        self.commit({"server/app.ts": "x\n"})
        self.assertFails(self.pr_check(branch="claude/project-thread-abc", title="fix things"),
                         r"no task id.*(title|BP_TASK)")

    def test_no_progress_label_skips_and_logs(self) -> None:
        self.commit({"package-lock.json": "{}\n"})
        r = self.pr_check(branch="dependabot/npm/x", title="Bump x", labels="dependencies,no-progress")
        self.assertPasses(r)
        self.assertIn("skipped", r.stdout)
        self.assertIn("no-progress", self.summary.read_text())

    def test_no_progress_title_tag_skips_and_logs(self) -> None:
        self.commit({"package-lock.json": "{}\n"})
        r = self.pr_check(title="Bump x from 1 to 2 [no-progress]")
        self.assertPasses(r)
        self.assertIn("skipped", r.stdout)
        self.assertIn("no-progress", self.summary.read_text())

    def test_moving_code_into_docs_still_counts_as_code(self) -> None:
        self.git("mv", "server/app.ts", "docs/app.ts")
        self.git("commit", "-qm", "move")
        self.assertFails(self.pr_check(title="T-10: gamma"), r"docs/progress/T-10\.md")

    def test_type_change_counts_as_code(self) -> None:
        (self.repo / "server/app.ts").unlink()
        os.symlink("../docs/x.md", self.repo / "server/app.ts")
        self.git("add", "-A")
        self.git("commit", "-qm", "symlink")
        self.assertFails(self.pr_check(title="T-10: gamma"), r"docs/progress/T-10\.md")

    def test_renamed_note_from_another_task_does_not_count(self) -> None:
        self.commit({"server/app.ts": "x\n"})
        self.git("mv", "docs/progress/T-02.md", "docs/progress/T-10x.md")
        self.git("commit", "-qm", "mv")
        self.assertFails(self.pr_check(title="T-10: gamma"), r"docs/progress/T-10\.md")

    def test_bp_task_needs_a_word_boundary(self) -> None:
        self.commit({"server/app.ts": "x\n", "docs/progress/T-02.md": "## T-02\n"},
                    msg="work\n\nBP_TASK=T-02bfoo")
        r = self.pr_check(branch="claude/project-thread-abc")
        self.assertFails(r, r"no task id")

    def test_deleting_the_note_does_not_count(self) -> None:
        self.commit({"server/app.ts": "x\n"})
        (self.repo / "docs/progress/T-10.md").unlink()
        self.git("add", "-A")
        self.git("commit", "-qm", "rm")
        self.assertFails(self.pr_check(title="T-10: gamma"), r"docs/progress/T-10\.md")


class MergeTest(unittest.TestCase):
    """Two branches each add a task line and a progress file; both merge into main."""

    def git(self, repo: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
        return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                              env=GIT_ENV, check=check, timeout=60)

    def add_task(self, repo: Path, branch: str, tid: str, name: str) -> None:
        self.git(repo, "checkout", "-q", "-b", branch, "main")
        # Worst case on purpose: both branches add their line in the same spot (the end).
        readme = repo / "docs/tasks/README.md"
        readme.write_text(readme.read_text() + f"- [{tid}-{name}.md]({tid}-{name}.md): {tid}: {name}\n")
        write(repo / f"docs/tasks/{tid}-{name}.md", f"# {tid}: {name}\n")
        write(repo / f"docs/progress/{tid}.md", f"## {tid}: {name}\n\nNotes for {name}.\n")
        self.assertEqual(tool("fix", root=repo).returncode, 0)
        self.git(repo, "add", "-A")
        self.git(repo, "commit", "-qm", f"{tid}")

    def make_repo(self, attributes: bool) -> Path:
        repo = Path(tempfile.mkdtemp(prefix="docs-merge-"))
        self.addCleanup(shutil.rmtree, repo, True)
        self.git(repo, "init", "-q", "-b", "main")
        make_fixture(repo)
        if attributes:
            shutil.copy(ROOT / ".gitattributes", repo / ".gitattributes")
        self.assertEqual(tool("fix", root=repo).returncode, 0)
        self.git(repo, "add", "-A")
        self.git(repo, "commit", "-qm", "main")
        self.add_task(repo, "a", "T-20", "first")
        self.add_task(repo, "b", "T-21", "second")
        self.git(repo, "checkout", "-q", "main")
        self.git(repo, "merge", "-q", "--no-edit", "a")
        return repo

    def test_both_branches_merge_cleanly(self) -> None:
        repo = self.make_repo(attributes=True)
        r = self.git(repo, "merge", "--no-edit", "b", check=False)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for f in ["docs/tasks/README.md", "docs/PROGRESS.md"]:
            self.assertNotIn("<<<<<<<", (repo / f).read_text(), f)
        # After a merge: make docs-fix, and the check passes with both tasks in.
        self.assertEqual(tool("fix", root=repo).returncode, 0)
        r = tool("check", root=repo)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        index = (repo / "docs/tasks/README.md").read_text()
        progress = (repo / "docs/PROGRESS.md").read_text()
        for tid in ["T-20", "T-21"]:
            self.assertEqual(index.count(f"- [{tid}-"), 1)
            self.assertIn(f"## {tid}:", progress)

    def test_without_union_the_same_merge_conflicts(self) -> None:
        # The control case: this is the conflict .gitattributes removes.
        repo = self.make_repo(attributes=False)
        r = self.git(repo, "merge", "--no-edit", "b", check=False)
        self.assertNotEqual(r.returncode, 0)


class RepoTest(unittest.TestCase):
    def test_repo_docs_pass_the_check(self) -> None:
        start = time.monotonic()
        r = tool("check")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertLess(time.monotonic() - start, 20, "the docs check must stay fast")

    def test_progress_task_files_exist(self) -> None:
        self.assertTrue((ROOT / "docs/progress/T-49b.md").is_file())
        self.assertTrue((ROOT / "docs/progress/open-items.md").is_file())

    def test_gitattributes_union(self) -> None:
        text = (ROOT / ".gitattributes").read_text()
        for f in ["docs/tasks/README.md", "docs/decisions/README.md", "docs/PROGRESS.md"]:
            self.assertRegex(text, rf"(?m)^{re.escape(f)}\s+merge=union\s*$")

    def test_makefile_targets(self) -> None:
        text = (ROOT / "Makefile").read_text()
        self.assertRegex(text, r"(?m)^docs-fix:")
        self.assertRegex(text, r"(?m)^docs-check:")

    def job_block(self, name: str) -> str:
        text = (ROOT / ".github/workflows/ci.yml").read_text()
        m = re.search(rf"(?ms)^  {name}:\n(.*?)(?=^  [a-z][a-z0-9-]*:\n|\Z)", text)
        self.assertIsNotNone(m, f"no {name} job in ci.yml")
        return m.group(1)

    def test_docs_job_is_fast_and_light(self) -> None:
        block = self.job_block("docs")
        self.assertRegex(block, r"runs-on: ubuntu-")
        m = re.search(r"timeout-minutes: (\d+)", block)
        self.assertIsNotNone(m)
        self.assertLessEqual(int(m.group(1)), 2, "the docs job must finish in under 2 minutes")
        self.assertIn("make docs-check", block)
        for heavy in ["godot", "docker", "apt-install", "playwright", "npm ci", "make test"]:
            self.assertNotIn(heavy, block.lower())

    def test_docs_job_runs_the_pr_check_on_pull_requests_only(self) -> None:
        block = self.job_block("docs")
        m = re.search(r"(?ms)^      - name: [^\n]*progress note[^\n]*\n(.*?)(?=^      - |\Z)", block)
        self.assertIsNotNone(m, "no 'progress note' step in the docs job")
        step = m.group(1)
        self.assertRegex(step, r"if: github\.event_name == 'pull_request'")
        self.assertIn("docs.mjs pr-check", step)
        # PR text reaches the script through env, never spliced into the shell.
        run = re.search(r"(?ms)run: (.*)", step).group(1)
        self.assertNotIn("${{", run)
        self.assertRegex(block, r"fetch-depth: 0")

    def test_ci_gate_needs_docs_and_still_runs_the_check(self) -> None:
        # docs feeds the required ci gate, so no ruleset change is needed; the
        # other gate inputs are unchanged.
        block = self.job_block("ci")
        self.assertIn("needs: [docs, lint, test, games, godot-import, godot-test, web-export, "
<<<<<<< HEAD
                      "screenshot, check-local, image, party-e2e, world-e2e, remix-e2e, worker-eval]", block)
=======
                      "screenshot, roblox, check-local, image, party-e2e, world-e2e, remix-e2e]", block)
>>>>>>> 768efe2f6f372c50748f2c06e8dcda259d402a81
        docs_test = (ROOT / "tests/test_docs.py").read_text()
        self.assertIn("scripts/docs/docs.mjs", docs_test, "test_docs.py runs the docs check in ci")

    def test_rules_written_down(self) -> None:
        for f in ["CLAUDE.md", ".claude/agents/reviewer.md", "docs/features/docs-process.md"]:
            text = (ROOT / f).read_text()
            self.assertIn("docs/progress/T-xx.md", text, f)
            self.assertRegex(text, r"(?i)sorted position", f)
            self.assertIn("make docs-fix", text, f)

    def test_feature_page_cites_borrowed_methods(self) -> None:
        text = (ROOT / "docs/features/docs-process.md").read_text()
        borrowed = text.split("## Borrowed from", 1)[1]
        for name in ["towncrier", "changesets", "merge=union"]:
            self.assertIn(name, borrowed.lower() if name != "merge=union" else borrowed)


if __name__ == "__main__":
    unittest.main()
