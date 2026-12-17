"""T-03 acceptance checks: vendored sources, licenses, byte identity, skills, templates."""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / "vendor" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


sync = load("sync")
build_skills = load("build_skills")
SOURCES = sync.load_sources()
VENDORED = [s for s in SOURCES if s["policy"] == "vendored"]
LICENSES_MD = (ROOT / "vendor" / "LICENSES.md").read_text()
TEMPLATES_MD = (ROOT / "vendor" / "summer" / "TEMPLATES.md").read_text()
STUBS_MD = (ROOT / "vendor" / "summer" / "CLOUD-STUBS.md").read_text()
# Hosted services we do not have. Any file naming one needs a stub note.
CLOUD = re.compile(
    r"summer-(board|parties|matchmaking|friends|match-results|leaderboards|player-data|world-saves"
    r"|world-chat|store|analytics)\b|summer\.games|Summer Games|Genex's relay|api\.genex\.games"
)


class SourcesTest(unittest.TestCase):
    def test_every_source_pinned_to_full_sha(self) -> None:
        names = [s["name"] for s in SOURCES]
        self.assertEqual(len(names), len(set(names)), "duplicate source names")
        for s in SOURCES:
            with self.subTest(source=s["name"]):
                self.assertRegex(s["commit"], r"^[0-9a-f]{40}$")
                self.assertTrue(s["repo"].startswith("https://github.com/"))
                self.assertIn(s["policy"], ("vendored", "on-demand"))
                self.assertTrue(s["dest"].startswith("vendor/"))

    def test_only_allowed_licenses(self) -> None:
        for s in SOURCES:
            with self.subTest(source=s["name"]):
                for lid in sync.license_ids(s):
                    self.assertIn(lid, sync.ALLOWED_LICENSES)

    def test_license_files_read_as_declared(self) -> None:
        for s in VENDORED:
            with self.subTest(source=s["name"]):
                self.assertEqual(sync.license_text_errors(s, ROOT / s["dest"]), [])

    def test_license_text_check_rejects_gpl(self) -> None:
        import tempfile

        fake = {"name": "fake", "license": "MIT", "license_files": ["LICENSE"]}
        with tempfile.TemporaryDirectory() as t:
            (Path(t) / "LICENSE").write_text(
                "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n"
                "Everyone is permitted to copy and distribute verbatim copies\n"
            )
            self.assertNotEqual(sync.license_text_errors(fake, Path(t)), [])
            (Path(t) / "LICENSE").write_text("MIT License\nPermission is hereby granted, free of charge, to any person\n")
            self.assertEqual(sync.license_text_errors(fake, Path(t)), [])

    def test_vendored_folders_have_license_file(self) -> None:
        for s in VENDORED:
            with self.subTest(source=s["name"]):
                for lic in s["license_files"]:
                    self.assertTrue((ROOT / s["dest"] / lic).is_file(), f"{s['dest']}/{lic} missing")

    def test_licenses_md_row_per_source(self) -> None:
        rows = [ln for ln in LICENSES_MD.splitlines() if ln.startswith("|")]
        for s in SOURCES:
            with self.subTest(source=s["name"]):
                row = [r for r in rows if f"`{s['name']}`" in r]
                self.assertEqual(len(row), 1, f"need one LICENSES.md row for {s['name']}")
                self.assertIn(s["commit"], row[0])
                self.assertIn(s["license"], row[0])
                self.assertIn(s["dest"], row[0])

    def test_every_vendor_folder_is_a_source(self) -> None:
        dests = {s["dest"] for s in VENDORED}
        for d in (ROOT / "vendor").iterdir():
            if d.is_dir() and d.name != "manifests":
                with self.subTest(folder=d.name):
                    self.assertIn(f"vendor/{d.name}", dests)

    def test_byte_identical_to_manifest(self) -> None:
        errors = [e for s in VENDORED for e in sync.check_offline(s)]
        self.assertEqual(errors, [])

    def test_manifest_matches_pinned_upstream(self) -> None:
        # Network: compares recorded blob ids with the pinned commit's tree.
        errors = [e for s in VENDORED for e in sync.check_upstream(s)]
        self.assertEqual(errors, [])

    def test_on_demand_templates_are_gitignored(self) -> None:
        for s in SOURCES:
            probe = f"{s['dest']}/project.godot"
            ignored = subprocess.run(["git", "check-ignore", "-q", probe], cwd=ROOT).returncode == 0
            with self.subTest(source=s["name"]):
                self.assertEqual(ignored, s["policy"] == "on-demand")


class SkillsTest(unittest.TestCase):
    def test_skills_generated_from_vendor(self) -> None:
        self.assertEqual(build_skills.main(["--check"]), 0)

    def test_required_skills_present_with_attribution(self) -> None:
        names = build_skills.SUMMER_SKILLS + list(build_skills.GENEX_SKILLS)
        self.assertEqual(len(names), 13)
        for name in names:
            with self.subTest(skill=name):
                text = (ROOT / ".claude" / "skills" / name / "SKILL.md").read_text()
                self.assertRegex(text, r"^---\nname: ")
                self.assertIn("**Borrowed.**", text)
                self.assertRegex(text, r"commit `[0-9a-f]{40}`")

    def test_cloud_references_have_stub_note(self) -> None:
        for f in (ROOT / ".claude" / "skills").rglob("*"):
            if f.is_file() and CLOUD.search(f.read_text(errors="ignore")):
                with self.subTest(file=str(f.relative_to(ROOT))):
                    if f.name == "SKILL.md":
                        self.assertIn("BuildParty stub", f.read_text())
                    else:
                        skill = f.parent / "SKILL.md"
                        self.assertIn("BuildParty stub", skill.read_text())

    def test_vendored_cloud_references_listed(self) -> None:
        # Our own notes (local_files) are the stub notes; upstream files must be listed.
        for s in VENDORED:
            local = {ROOT / s["dest"] / p for p in s.get("local_files", [])}
            for f in (ROOT / s["dest"]).rglob("*"):
                if f.is_file() and f not in local and CLOUD.search(f.read_text(errors="ignore")):
                    rel = str(f.relative_to(ROOT))
                    with self.subTest(file=rel):
                        self.assertIn(f"`{rel}`", STUBS_MD)


class TemplatesDocTest(unittest.TestCase):
    def rows(self) -> dict[str, list[str]]:
        out = {}
        for ln in TEMPLATES_MD.splitlines():
            m = re.match(r"\|\s*`([a-z0-9-]+)`\s*\|", ln)
            if m:
                out[m.group(1)] = [c.strip() for c in ln.strip("|").split("|")]
        return out

    def test_every_template_listed_with_result(self) -> None:
        manifests = ROOT / "vendor" / "summer" / "library" / "templates"
        slugs = sorted(d.name for d in manifests.iterdir() if (d / "resource.yaml").is_file())
        self.assertGreaterEqual(len(slugs), 18)
        rows = self.rows()
        for slug in slugs:
            with self.subTest(template=slug):
                self.assertIn(slug, rows)
                self.assertRegex(rows[slug][2], r"^(yes|no|n/a)\b")

    def test_at_least_three_work_on_stock_godot(self) -> None:
        works = [k for k, v in self.rows().items() if v[2].startswith("yes")]
        self.assertGreaterEqual(len(works), 3)

    def test_vendored_templates_marked_working(self) -> None:
        rows = self.rows()
        for s in VENDORED:
            if s["name"].startswith("summer-template-"):
                slug = s["name"].removeprefix("summer-template-")
                with self.subTest(template=slug):
                    self.assertTrue(rows[slug][2].startswith("yes"))


class DebugProtocolTest(unittest.TestCase):
    def test_decision_and_log_exist(self) -> None:
        decision = (ROOT / "docs" / "decisions" / "0003-debug-protocol.md").read_text()
        for word in ("signature", "cause", "fix"):
            self.assertIn(word, decision.lower())
        log = (ROOT / "docs" / "debug-log.md").read_text()
        self.assertIn("| Signature | Cause | Fix |", log)

    def test_no_phaser_code_vendored(self) -> None:
        opengame = next(s for s in VENDORED if s["name"] == "opengame")
        files = [p for p in (ROOT / opengame["dest"]).rglob("*") if p.is_file()]
        self.assertFalse([p for p in files if p.suffix in (".ts", ".js", ".tsx")])


if __name__ == "__main__":
    unittest.main()
