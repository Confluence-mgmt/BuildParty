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

    def test_ci_gate_needs_docs_and_still_runs_the_check(self) -> None:
        # docs feeds the required ci gate, so no ruleset change is needed; the
        # other gate inputs are unchanged.
        block = self.job_block("ci")
        self.assertIn("needs: [docs, lint, test, games, godot-import, godot-test, web-export, "
                      "screenshot, check-local, image, party-e2e, world-e2e, remix-e2e]", block)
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
