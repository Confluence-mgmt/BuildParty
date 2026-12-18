"""T-49 acceptance checks: documentation is a repo rule (decision 0049)."""
from __future__ import annotations

import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
INDEX = DOCS / "README.md"

FEATURES = [
    "party", "board", "buddies", "director", "realize", "harness", "gates",
    "live-world", "hot-reload", "call-outs", "persistence", "accounts",
    "gallery", "remix", "safety", "usage", "assets", "observability", "backups",
    "docs-process",
]
SECTIONS = ["What it does", "How it works", "How to test it", "Limits", "Borrowed from"]

LINK = re.compile(r"\]\(([^)\s#]+)(?:#[^)]*)?\)")


def links(md: Path) -> set[Path]:
    """Local files a markdown file links to, resolved."""
    out = set()
    for target in LINK.findall(md.read_text(encoding="utf-8")):
        if re.match(r"^[a-z]+:", target):
            continue
        out.add((md.parent / target).resolve())
    return out


class DocsIndexTest(unittest.TestCase):
    def test_every_doc_is_indexed(self) -> None:
        top = links(INDEX)
        # A README.md the index links is a sub-index for its own folder.
        subs = {p.parent: links(p) for p in top if p.name == "README.md" and p != INDEX.resolve()}
        missing = []
        for md in sorted(DOCS.rglob("*.md")):
            r = md.resolve()
            if r == INDEX.resolve() or r in top:
                continue
            if r in subs.get(r.parent, set()):
                continue
            # T-49b: docs/progress/*.md are indexed by the generated PROGRESS.md
            # (linked above); scripts/docs/docs.mjs check enforces that.
            if r.parent == (DOCS / "progress").resolve():
                continue
            missing.append(md.relative_to(ROOT).as_posix())
        self.assertEqual(
            missing, [],
            "not linked from docs/README.md (or its folder's README.md that the index links): "
            "add a line for each",
        )

    def test_index_links_exist(self) -> None:
        index_and_subs = [INDEX] + [p for p in links(INDEX) if p.name == "README.md"]
        broken = []
        for md in index_and_subs:
            for p in links(md):
                if not p.exists():
                    broken.append(f"{md.relative_to(ROOT)} -> {p}")
        self.assertEqual(broken, [])


class DocsCheckTest(unittest.TestCase):
    def test_docs_check_passes(self) -> None:
        # T-49b: indexes sorted and complete, PROGRESS.md generated from
        # docs/progress/ (scripts/docs/docs.mjs check; fix: make docs-fix).
        r = subprocess.run(["node", str(ROOT / "scripts/docs/docs.mjs"), "check"],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


class FeaturePagesTest(unittest.TestCase):
    def test_feature_pages_have_five_sections(self) -> None:
        problems = []
        for name in FEATURES:
            page = DOCS / "features" / f"{name}.md"
            if not page.is_file():
                problems.append(f"missing docs/features/{name}.md")
                continue
            heads = re.findall(r"^## (.+)$", page.read_text(encoding="utf-8"), re.M)
            for s in SECTIONS:
                if s not in heads:
                    problems.append(f"docs/features/{name}.md has no '## {s}'")
        self.assertEqual(problems, [])

    def test_every_feature_page_has_the_sections(self) -> None:
        # New feature pages follow the same five-section shape.
        for page in sorted((DOCS / "features").glob("*.md")):
            heads = re.findall(r"^## (.+)$", page.read_text(encoding="utf-8"), re.M)
            self.assertEqual([h for h in heads if h in SECTIONS], SECTIONS, page.name)


class ArchitectureTest(unittest.TestCase):
    def test_netcode_decision_stated(self) -> None:
        text = (DOCS / "architecture.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"Godot's built-in WebSocket multiplayer")
        self.assertRegex(text, r"Colyseus runs only the party room")
        self.assertIn("decisions/0018-m3-live-world.md", text)
        self.assertRegex(text, r"## Lane disagreements")


class SpendLogTest(unittest.TestCase):
    def test_table_and_total(self) -> None:
        text = (DOCS / "spend-log.md").read_text(encoding="utf-8")
        self.assertIn("| Date | Suite | Task | Cost (USD) | Result |", text)
        self.assertRegex(text, r"\$180")
        self.assertRegex(text, r"Total metered: \$\d+\.\d\d")


class RulesTest(unittest.TestCase):
    def test_claude_md_rules(self) -> None:
        text = (ROOT / "CLAUDE.md").read_text(encoding="utf-8")
        self.assertLess(len(text.splitlines()), 100, "keep CLAUDE.md under 100 lines")
        for rule in [r"document everything", r"always away", r"docs/launch\.md.*Needs\s+Mike",
                     r"docs/spend-log\.md", r"\$180", r"borrow first", r"docs/README\.md"]:
            self.assertRegex(text, re.compile(rule, re.I | re.S), rule)

    def test_launch_needs_mike(self) -> None:
        text = (DOCS / "launch.md").read_text(encoding="utf-8")
        self.assertIn("## Needs Mike", text)

    def test_reviewer_docs_check(self) -> None:
        text = (ROOT / ".claude/agents/reviewer.md").read_text(encoding="utf-8")
        self.assertRegex(text, r"\*\*Docs \(decision 0049\)\.\*\*")
        self.assertRegex(text, r"name the missing page")
        decision = (DOCS / "decisions/0049-docs-rule.md").read_text(encoding="utf-8")
        self.assertRegex(decision, r"in-product reviewer gate")
        self.assertRegex(decision, r"code-blind")
        self.assertRegex(decision, r"not\s+given a docs check")


if __name__ == "__main__":
    unittest.main()
