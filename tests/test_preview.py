"""T-04 acceptance checks for hosted web previews (Cloudflare Pages).

The deploy itself runs in GitHub Actions (`.github/workflows/preview.yml`).
These tests cover what can run without Cloudflare: the site builder, the
URL checker, and the workflow wiring (skips cleanly without secrets, never
touches the `ci` gate, posts one PR comment, deploys main to production).
"""
from __future__ import annotations

import functools
import http.server
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import re

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / ".github" / "workflows" / "preview.yml"
CI = ROOT / ".github" / "workflows" / "ci.yml"
SCRIPTS = ROOT / "scripts" / "preview"
GODOT_FILES = ("index.html", "index.js", "index.wasm", "index.pck")


def job(name: str) -> str:
    """Text of one job in preview.yml (stdlib only: the CI test job has no PyYAML)."""
    m = re.search(rf"(?ms)^  {re.escape(name)}:\n(.*?)(?=^  \S|\Z)", PREVIEW.read_text())
    if not m:
        raise AssertionError(f"job {name} not in preview.yml")
    return m.group(1)


def job_names() -> set[str]:
    jobs = PREVIEW.read_text().split("\njobs:\n", 1)[1]
    return set(re.findall(r"(?m)^  ([a-z0-9-]+):\n", jobs))


def fake_export(base: Path, game: str) -> Path:
    web = base / f"web-{game}"
    web.mkdir(parents=True)
    for name in GODOT_FILES:
        (web / name).write_text(f"{game} {name}")
    (web / "index.html").write_text(
        f'<html><head><title>{game}</title></head><body><script src="index.js"></script></body></html>')
    return web


def build_site(out: Path, *args: str, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / "build_site.py"), "--out", str(out), *args],
        capture_output=True, text=True, env={**os.environ, **(env or {})})


class SiteBuilderTest(unittest.TestCase):
    def test_index_lists_every_game_at_its_own_path(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            a, b = fake_export(base, "smoke"), fake_export(base, "pong")
            site = base / "site"
            res = build_site(site, f"smoke={a}", f"pong={b}")
            self.assertEqual(res.returncode, 0, res.stderr)
            index = (site / "index.html").read_text()
            self.assertIn('href="./smoke/"', index)
            self.assertIn('href="./pong/"', index)
            self.assertIn('name="viewport"', index, "index must be usable on a phone")
            for game in ("smoke", "pong"):
                for name in GODOT_FILES:
                    self.assertTrue((site / game / name).is_file(), f"{game}/{name} missing")

    def test_rejects_missing_godot_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            web = fake_export(base, "smoke")
            (web / "index.wasm").unlink()
            res = build_site(base / "site", f"smoke={web}")
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("index.wasm", res.stderr)

    def test_rejects_unsafe_game_names(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "x")
            for bad in ("../x", "a/b", "", "UPPER"):
                with self.subTest(name=bad):
                    self.assertNotEqual(build_site(Path(tmp) / "site", f"{bad}={web}").returncode, 0)

    def test_headers_file_ships_with_coop_coep_off_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "smoke")
            site = Path(tmp) / "site"
            self.assertEqual(build_site(site, f"smoke={web}").returncode, 0)
            headers = (site / "_headers").read_text()
            active = [line for line in headers.splitlines() if line.strip() and not line.lstrip().startswith("#")]
            self.assertFalse(any("Cross-Origin" in line for line in active), "COOP/COEP must be off by default")
            self.assertIn("Cross-Origin-Embedder-Policy", headers, "the off switch must be documented in the file")

    def test_headers_can_be_switched_on_for_threaded_builds(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "smoke")
            site = Path(tmp) / "site"
            res = build_site(site, f"smoke={web}", env={"BP_PREVIEW_COOP_COEP": "1"})
            self.assertEqual(res.returncode, 0, res.stderr)
            headers = (site / "_headers").read_text()
            self.assertRegex(headers, r"(?m)^  Cross-Origin-Opener-Policy: same-origin$")
            self.assertRegex(headers, r"(?m)^  Cross-Origin-Embedder-Policy: require-corp$")


class LargeFileTest(unittest.TestCase):
    """Cloudflare Pages rejects files over 25 MiB; Godot's wasm is about 36 MiB.

    Files over the threshold ship gzipped (name.gz) and a fetch shim injected
    into the game page decompresses them in the browser.
    """

    def build(self, tmp: Path, over: str = "10") -> Path:
        web = fake_export(tmp, "smoke")
        (web / "index.wasm").write_bytes(b"\0asm" + b"x" * 5000)
        site = tmp / "site"
        res = build_site(site, f"smoke={web}", env={"BP_PREVIEW_GZIP_OVER_BYTES": over})
        self.assertEqual(res.returncode, 0, res.stderr)
        return site

    def test_big_files_are_gzipped_and_shimmed(self) -> None:
        import gzip
        import json
        with tempfile.TemporaryDirectory() as tmp:
            site = self.build(Path(tmp))
            game = site / "smoke"
            self.assertFalse((game / "index.wasm").exists(), "the over-limit original must not ship")
            self.assertEqual(gzip.decompress((game / "index.wasm.gz").read_bytes())[:4], b"\0asm")
            page = (game / "index.html").read_text()
            self.assertIn('src="bp-gzip-shim.js"', page)
            self.assertLess(page.index("bp-gzip-shim.js"), page.index("index.js"), "shim must load before Godot")
            shim = (game / "bp-gzip-shim.js").read_text()
            self.assertIn("DecompressionStream", shim)
            self.assertIn('"index.wasm"', shim)
            manifest = json.loads((site / "manifest.json").read_text())
            self.assertIn("index.wasm.gz", manifest["smoke"])
            self.assertNotIn("index.wasm", manifest["smoke"])

    def test_gzip_over_the_part_size_ships_in_parts(self) -> None:
        import gzip
        import json
        import random
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            web = fake_export(tmp, "kit")
            rng = random.Random(1)
            pck = bytes(rng.getrandbits(8) for _ in range(30000))  # barely compressible
            (web / "index.pck").write_bytes(pck)
            site = tmp / "site"
            res = build_site(site, f"kit={web}", env={"BP_PREVIEW_GZIP_OVER_BYTES": "1000", "BP_PREVIEW_PART_BYTES": "12000"})
            self.assertEqual(res.returncode, 0, res.stderr)
            game = site / "kit"
            parts = sorted(game.glob("index.pck.gz.*"), key=lambda p: int(p.suffix[1:]))
            self.assertEqual(len(parts), 3)
            self.assertFalse((game / "index.pck.gz").exists())
            self.assertTrue(all(p.stat().st_size <= 12000 for p in parts))
            self.assertEqual(gzip.decompress(b"".join(p.read_bytes() for p in parts)), pck)
            shim = (game / "bp-gzip-shim.js").read_text()
            self.assertIn('"index.pck": 3', shim)
            self.assertIn('".gz." + i', shim)
            manifest = json.loads((site / "manifest.json").read_text())["kit"]
            self.assertIn("index.pck.gz.2", manifest)
            self.assertNotIn("index.pck", manifest)

    def test_shim_joins_parts_back_to_the_original_bytes(self) -> None:
        """Runs the real shim in Node against a local server (shim_check.mjs --browser does Chromium by hand)."""
        import functools
        import hashlib
        import random
        import shutil
        import threading
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            web = fake_export(tmp, "kit")
            rng = random.Random(2)
            pck = bytes(rng.getrandbits(8) for _ in range(40000))
            wasm = b"\0asm" + bytes(range(256)) * 200
            (web / "index.pck").write_bytes(pck)
            (web / "index.wasm").write_bytes(wasm)
            site = tmp / "site"
            res = build_site(site, f"kit={web}", env={"BP_PREVIEW_GZIP_OVER_BYTES": "1000", "BP_PREVIEW_PART_BYTES": "15000"})
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertTrue((site / "kit/index.pck.gz.2").is_file())
            self.assertTrue((site / "kit/index.wasm.gz").is_file())
            handler = functools.partial(_Quiet, directory=str(site))
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            self.addCleanup(srv.server_close)
            self.addCleanup(srv.shutdown)
            base = f"http://127.0.0.1:{srv.server_address[1]}"
            check = str(SCRIPTS / "shim_check.mjs")
            for name, data in (("index.pck", pck), ("index.wasm", wasm)):
                want = hashlib.sha256(data).hexdigest()
                r = subprocess.run([node, check, base, "kit", name, want], capture_output=True, text=True, timeout=60)
                self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
                self.assertEqual(r.stdout.count("OK"), 4, r.stdout)
            # A missing part makes the shim return the failed response, not wrong bytes.
            (site / "kit/index.pck.gz.1").unlink()
            r = subprocess.run([node, check, base, "kit", "index.pck", "0" * 64], capture_output=True, text=True, timeout=60)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("HTTP 404", r.stderr)

    def test_bad_part_size_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "kit")
            (web / "index.pck").write_bytes(b"x" * 5000)
            for bad in ("0", "-5", str(26 * 1024 * 1024), "20MiB"):
                res = build_site(Path(tmp) / f"site{bad}", f"kit={web}",
                                 env={"BP_PREVIEW_GZIP_OVER_BYTES": "1000", "BP_PREVIEW_PART_BYTES": bad})
                self.assertNotEqual(res.returncode, 0, bad)
                self.assertIn("BP_PREVIEW_PART_BYTES", res.stderr)

    def test_small_files_untouched(self) -> None:
        import json
        with tempfile.TemporaryDirectory() as tmp:
            site = self.build(Path(tmp), over=str(10 * 1024 * 1024))
            self.assertTrue((site / "smoke" / "index.wasm").is_file())
            self.assertNotIn("bp-gzip-shim", (site / "smoke" / "index.html").read_text())
            self.assertIn("index.wasm", json.loads((site / "manifest.json").read_text())["smoke"])

    def test_default_threshold_is_below_the_pages_limit(self) -> None:
        text = (SCRIPTS / "build_site.py").read_text()
        self.assertIn("PAGES_FILE_LIMIT = 25 * 1024 * 1024", text)
        self.assertRegex(text, r"DEFAULT_GZIP_OVER = 20 \* 1024 \* 1024")


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args) -> None:  # noqa: D401
        pass


class SiteCheckerTest(unittest.TestCase):
    def serve(self, root: Path) -> str:
        handler = functools.partial(_Quiet, directory=str(root))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}"

    def check(self, url: str, *games: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(SCRIPTS / "check_site.py"), url, *games, "--attempts", "1"],
            capture_output=True, text=True)

    def test_passes_on_complete_site(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "smoke")
            site = Path(tmp) / "site"
            self.assertEqual(build_site(site, f"smoke={web}").returncode, 0)
            res = self.check(self.serve(site), "smoke")
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_fails_on_non_200_for_wasm(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "smoke")
            site = Path(tmp) / "site"
            self.assertEqual(build_site(site, f"smoke={web}").returncode, 0)
            (site / "smoke" / "index.wasm").unlink()
            res = self.check(self.serve(site), "smoke")
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("index.wasm", res.stdout + res.stderr)

    def test_uses_manifest_for_gzipped_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web = fake_export(Path(tmp), "smoke")
            site = Path(tmp) / "site"
            res = build_site(site, f"smoke={web}", env={"BP_PREVIEW_GZIP_OVER_BYTES": "1"})
            self.assertEqual(res.returncode, 0, res.stderr)
            url = self.serve(site)
            self.assertEqual(self.check(url, "smoke").returncode, 0)
            (site / "smoke" / "index.wasm.gz").unlink()
            res = self.check(url, "smoke")
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("index.wasm.gz", res.stdout + res.stderr)

    def test_browser_check_script_exists(self) -> None:
        text = (SCRIPTS / "browser_check.mjs").read_text()
        self.assertIn("playwright", text)
        self.assertIn("#status", text, "must wait for the Godot loading overlay to go away")
        self.assertIn("screenshot", text)


class PreviewWorkflowTest(unittest.TestCase):
    def test_triggers_on_prs_and_main(self) -> None:
        head = PREVIEW.read_text().split("\njobs:\n", 1)[0]
        self.assertRegex(head, r"(?m)^  pull_request:")
        self.assertRegex(head, r"(?m)^  push:\n    branches: \[main\]")

    def test_deploys_with_wrangler_to_buildparty_project(self) -> None:
        deploy = job("deploy")
        self.assertIn("cloudflare/wrangler-action@", deploy)
        self.assertIn("--project-name=buildparty", deploy)
        self.assertIn("pages project create buildparty", deploy)

    def test_deploy_skips_with_notice_without_secrets(self) -> None:
        gate = job("secrets")
        self.assertIn("secrets.CLOUDFLARE_API_TOKEN", gate)
        self.assertIn("secrets.CLOUDFLARE_ACCOUNT_ID", gate)
        self.assertIn("::notice", gate)
        deploy = job("deploy")
        self.assertRegex(deploy, r"needs: \[[^\]]*\bsecrets\b")
        self.assertIn("needs.secrets.outputs.enabled == 'true'", deploy)

    def test_deploy_checks_the_live_build(self) -> None:
        deploy = job("deploy")
        self.assertIn("scripts/preview/check_site.py", deploy)
        self.assertIn("scripts/preview/browser_check.mjs", deploy)

    def test_site_is_checked_in_a_browser_even_without_secrets(self) -> None:
        site = job("site")
        self.assertNotRegex(site, r"(?m)^    if:", "the local browser check must always run")
        self.assertIn("scripts/preview/build_site.py", site)
        self.assertIn("scripts/preview/check_site.py", site)
        self.assertIn("scripts/preview/browser_check.mjs", site)

    def test_uses_the_t02_export_script_for_every_game(self) -> None:
        build = job("build")
        self.assertIn("matrix.game", build)
        self.assertIn("scripts/ci/export-web.sh", build)

    def test_pr_comment_and_main_production(self) -> None:
        deploy = job("deploy")
        self.assertIn("buildparty-preview", deploy, "one marked PR comment, updated in place")
        self.assertIn("--branch=", deploy)
        self.assertIn("refs/heads/main", deploy)

    def test_ci_gate_untouched(self) -> None:
        self.assertNotIn("ci", job_names(), "preview must not define or replace the ci check")
        ci = CI.read_text()
        self.assertNotIn("preview", ci)
        self.assertNotIn("CLOUDFLARE", ci)


class DocsTest(unittest.TestCase):
    def test_decision_recorded(self) -> None:
        text = (ROOT / "docs" / "decisions" / "0005-preview-hosting.md").read_text()
        self.assertIn("Cloudflare Pages", text)
        self.assertRegex(text, r"(?i)single-threaded")

    def test_progress_has_play_links(self) -> None:
        self.assertIn("## Play links", (ROOT / "docs" / "PROGRESS.md").read_text())


if __name__ == "__main__":
    unittest.main()
