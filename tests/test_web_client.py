"""T-11 acceptance checks that live at repo level: the web client is wired into
`make test`, its one server switch is a single config value, and the preview
site still ships only the T-08 studio page from app/web (not the client's
sources or installs)."""
from __future__ import annotations

import re
import shutil
import tempfile
import unittest
from pathlib import Path

from tests.test_preview import build_site, fake_export

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "app/web"


class WebClientWiringTest(unittest.TestCase):
    def test_make_test_runs_the_web_client(self) -> None:
        make = (ROOT / "Makefile").read_text()
        self.assertRegex(make, r"(?m)^TEST_SUITES \+= web-test$")  # T-15h
        target = make.split("\nweb-test:", 1)[1].split("\n\n", 1)[0]
        for step in ("npm ci", "npm run typecheck", "npm test", "npm run build", "playwright test"):
            self.assertIn(step, target)

    def test_layout(self) -> None:
        for rel in (
            "package.json", "package-lock.json", "vite.config.ts", "playwright.config.ts",
            "party/index.html", "party/src/main.tsx", "mock/server.ts",
            "tests/e2e/party.spec.ts",
        ):
            self.assertTrue((WEB / rel).is_file(), rel)
        # The T-08 studio page is still the folder's index.html.
        self.assertIn("actions/workflows/studio.yml", (WEB / "index.html").read_text())

    def test_one_config_value_picks_the_server(self) -> None:
        src = WEB / "party/src"
        hits = [p for p in src.rglob("*.ts*") if "VITE_PARTY_SERVER" in p.read_text()]
        self.assertEqual([p.relative_to(src).as_posix() for p in hits], ["net/config.ts"])
        hard = [p for p in src.rglob("*.ts*") if re.search(r"localhost:\d+|ws://", p.read_text())]
        self.assertEqual(hard, [], "no server address hard-coded in the client")

    def test_uses_shared_packages_unchanged(self) -> None:
        pkg = (WEB / "package.json").read_text()
        self.assertIn('"@buildparty/protocol": "file:../../packages/protocol"', pkg)
        self.assertIn('"@buildparty/board": "file:../../packages/board"', pkg)


class PreviewSiteTest(unittest.TestCase):
    def test_site_ships_only_the_studio_page_from_app_web(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            app = base / "web"
            shutil.copytree(WEB, app, ignore=shutil.ignore_patterns("node_modules", "dist", "test-results"))
            for junk in ("node_modules/react", "dist/assets", "test-results/x"):
                (app / junk).mkdir(parents=True)
                (app / junk / "f.js").write_text("x")
            game = fake_export(base, "smoke")
            out = base / "site"
            r = build_site(out, "--app", str(app), f"smoke={game}")
            self.assertEqual(r.returncode, 0, r.stderr)
            shipped = sorted(p.relative_to(out / "studio").as_posix() for p in (out / "studio").rglob("*"))
            self.assertEqual(shipped, ["index.html"])


if __name__ == "__main__":
    unittest.main()
