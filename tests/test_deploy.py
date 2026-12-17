"""T-17 acceptance: one app image, compose, CI image job, Fly config, deploy
workflow that skips cleanly without FLY_API_TOKEN.

The container itself runs in the CI `image` job (deploy/ci-image.sh: build,
compose up, /health, a party through the API, non-root, Godot inside, data
surviving a restart). These tests keep the wiring and the scripts honest
without Docker.
"""
from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import tempfile
import threading
import time
import tomllib
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = ROOT / "Dockerfile"
COMPOSE = ROOT / "docker-compose.yml"
DEPLOY = ROOT / "deploy"
WF = ROOT / ".github" / "workflows"
GODOT_VERSION = (ROOT / "scripts" / "ci" / "godot-version").read_text().strip()


def job_block(text: str, job: str) -> str:
    m = re.search(rf"(?ms)^  {re.escape(job)}:\n(.*?)(?=^  \S|\Z)", text)
    if not m:
        raise AssertionError(f"job {job} not found")
    return m.group(1)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get(url: str, method: str = "GET") -> tuple[int, str]:
    req = urllib.request.Request(url, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


class DockerfileTest(unittest.TestCase):
    text = DOCKERFILE.read_text()

    def test_node_lts_same_major_as_ci(self) -> None:
        ci_major = re.search(r'node-version:\s*"(\d+)"', (WF / "ci.yml").read_text()).group(1)
        bases = re.findall(r"(?m)^ARG \w+_IMAGE=node:(\d+)-", self.text)
        self.assertTrue(bases, "Dockerfile must build FROM a node image")
        self.assertEqual(set(bases), {ci_major}, "image Node major must match CI's setup-node")
        self.assertEqual(int(ci_major) % 2, 0, "Node LTS lines are even majors")

    def test_godot_uses_ci_pins(self) -> None:
        self.assertIn("scripts/ci/install-godot.sh", self.text)
        self.assertIn("scripts/ci/checksums.sha256", self.text)
        self.assertIn("install-godot.sh --templates", self.text)
        self.assertNotRegex(self.text, r"curl[^\n]*godot", "download Godot only through the pinned script")
        godot_env = re.search(r"GODOT=(\S+)", self.text).group(1)
        self.assertIn(f"/{GODOT_VERSION}/Godot_v{GODOT_VERSION}-stable_linux.x86_64", godot_env,
                      "GODOT env must follow scripts/ci/godot-version")

    def test_builds_every_part(self) -> None:
        build = (DEPLOY / "build-app.sh").read_text()
        for part in ("server/harness", "server/app", "app/web", "npm run build"):
            self.assertIn(part, build)

    def test_healthcheck_and_entrypoint(self) -> None:
        self.assertRegex(self.text, r"(?m)^HEALTHCHECK .*\n?.*?/health")
        self.assertIn('ENTRYPOINT ["/app/deploy/entrypoint.sh"]', self.text)
        self.assertIn('VOLUME ["/data"]', self.text)
        self.assertIn("DATABASE_PATH=/data/", self.text)

    def test_drops_to_non_root(self) -> None:
        entry = (DEPLOY / "entrypoint.sh").read_text()
        self.assertRegex(entry, r"setpriv --reuid=\"?\$APP_USER\"? --regid=\"?\$APP_USER\"? --init-groups")
        self.assertIn("APP_USER=node", entry)
        self.assertTrue(os.access(DEPLOY / "entrypoint.sh", os.X_OK))

    def test_dockerignore_keeps_secrets_and_junk_out(self) -> None:
        ignore = (ROOT / ".dockerignore").read_text().split()
        for entry in (".git", "**/node_modules", ".env", ".env.*", "**/.env", "**/.env.*", "build"):
            self.assertIn(entry, ignore)


class ComposeTest(unittest.TestCase):
    text = COMPOSE.read_text()

    def test_app_with_sqlite_volume(self) -> None:
        self.assertRegex(self.text, r"(?m)^  app:\n")
        self.assertIn("image: buildparty:local", self.text)
        self.assertRegex(self.text, r"- data:/data\b")
        self.assertRegex(self.text, r"(?m)^volumes:\n  data:")
        self.assertIn("init: true", self.text)
        self.assertIn("no-new-privileges:true", self.text)


class CiImageJobTest(unittest.TestCase):
    ci = (WF / "ci.yml").read_text()

    def test_image_job_in_ci_gate(self) -> None:
        job = job_block(self.ci, "image")
        self.assertIn("docker/build-push-action", job)
        self.assertIn("tags: buildparty:local", job)
        self.assertIn("deploy/ci-image.sh", job)
        needs = re.search(r"(?m)^    needs: \[(.*)\]", job_block(self.ci, "ci")).group(1)
        self.assertIn("image", [n.strip() for n in needs.split(",")])

    def test_ci_image_script_checks(self) -> None:
        script = (DEPLOY / "ci-image.sh").read_text()
        for check in ("--wait", "deploy/smoke.sh", "root", "--headless --version",
                      "web_nothreads_release.zip", "restart", "BP_CHECK_PARTY_FILE", "down -v"):
            self.assertIn(check, script)


class FlyConfigTest(unittest.TestCase):
    cfg = tomllib.loads((DEPLOY / "fly.toml").read_text())

    def test_one_machine_volume_health_autostop(self) -> None:
        cfg = self.cfg
        self.assertEqual(cfg["mounts"][0]["destination"], "/data")
        self.assertTrue(cfg["env"]["DATABASE_PATH"].startswith("/data/"))
        http = cfg["http_service"]
        self.assertEqual(str(http["internal_port"]), cfg["env"]["PORT"])
        self.assertEqual(http["auto_stop_machines"], "stop")
        self.assertTrue(http["auto_start_machines"])
        self.assertEqual(http["min_machines_running"], 0)
        self.assertEqual(http["checks"][0]["path"], "/health")
        self.assertEqual(cfg["env"]["PUBLIC_URL"], f"https://{cfg['app']}.fly.dev", "invite links follow the app name")
        self.assertIn("--ha=false", (DEPLOY / "fly-deploy.sh").read_text(), "one machine, not two")


class DeployWorkflowTest(unittest.TestCase):
    text = (WF / "deploy-app.yml").read_text()

    def test_triggers_and_token(self) -> None:
        self.assertRegex(self.text, r"(?ms)^on:\n  push:\n    branches: \[main\]")
        self.assertNotIn("pull_request", self.text, "never deploys from a PR")

    def test_main_only_and_token_scoped_to_deploy_step(self) -> None:
        job = job_block(self.text, "deploy")
        self.assertIn("if: github.ref == 'refs/heads/main'", job, "manual runs on other branches must not deploy")
        self.assertIn("environment: production", job, "token lives in a main-only environment")
        # The token appears only in step-level env blocks: the token check and Deploy.
        steps = re.split(r"(?m)^      - ", job)
        with_token = [st.splitlines()[0] for st in steps if "secrets.FLY_API_TOKEN" in st]
        self.assertEqual(len(with_token), 2, with_token)
        self.assertTrue(any("Deploy" in st for st in with_token))
        head = steps[0]
        self.assertNotIn("FLY_API_TOKEN", head, "no job-level token env")
        install = next(st for st in steps if "setup-flyctl" in st)
        self.assertNotIn("FLY_API_TOKEN", install)
        live = next(st for st in steps if "live health" in st)
        self.assertIn('BP_SKIP_PARTY: "1"', live, "never create parties in production")

    def test_not_part_of_ci_gate(self) -> None:
        self.assertNotIn("deploy", job_block((WF / "ci.yml").read_text(), "ci"))

    def test_skips_cleanly_without_token(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp) / "flyctl"
            marker = Path(tmp) / "called"
            fake.write_text(f"#!/bin/sh\ntouch {marker}\nexit 1\n")
            fake.chmod(0o755)
            env = {k: v for k, v in os.environ.items() if k != "FLY_API_TOKEN"}
            env["FLYCTL"] = str(fake)
            r = subprocess.run([str(DEPLOY / "fly-deploy.sh")], capture_output=True, text=True, env=env, timeout=30)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("::notice title=deploy-app skipped::", r.stdout)
            self.assertFalse(marker.exists(), "flyctl must not run without the token")

    def test_with_token_calls_flyctl_deploy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "log"
            fake = Path(tmp) / "flyctl"
            fake.write_text(f'#!/bin/sh\necho "$@" >> {log}\n'
                            'case "$1" in volumes) echo buildparty_data;; esac\nexit 0\n')
            fake.chmod(0o755)
            env = dict(os.environ, FLY_API_TOKEN="test-not-a-token", FLYCTL=str(fake))
            r = subprocess.run([str(DEPLOY / "fly-deploy.sh")], capture_output=True, text=True, env=env, timeout=30)
            self.assertEqual(r.returncode, 0, r.stderr)
            calls = log.read_text()
            self.assertIn("deploy . --app buildparty --config deploy/fly.toml --dockerfile Dockerfile", calls)
            self.assertNotIn("volumes create", calls, "existing volume is reused")


class FallbackServerTest(unittest.TestCase):
    """deploy/fallback-server.mjs: serves /health and the web build until T-10."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        web = Path(self.tmp.name) / "web"
        (web / "assets").mkdir(parents=True)
        (web / "index.html").write_text("<!doctype html><html><body>spa</body></html>")
        (web / "assets" / "app.js").write_text("console.log(1)")
        (Path(self.tmp.name) / "secret.txt").write_text("outside")
        self.port = free_port()
        env = dict(os.environ, PORT=str(self.port), HOST="127.0.0.1", WEB_DIR=str(web))
        self.proc = subprocess.Popen(["node", str(DEPLOY / "fallback-server.mjs")], env=env,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.base = f"http://127.0.0.1:{self.port}"
        for _ in range(100):
            try:
                get(self.base + "/health")
                break
            except OSError:
                time.sleep(0.05)

    def tearDown(self) -> None:
        self.proc.terminate()
        self.proc.wait(timeout=10)
        self.proc.stdout.close()
        self.proc.stderr.close()
        self.tmp.cleanup()

    def test_routes(self) -> None:
        code, body = get(self.base + "/health")
        self.assertEqual(code, 200)
        self.assertTrue(json.loads(body)["ok"])
        self.assertEqual(get(self.base + "/")[1], "<!doctype html><html><body>spa</body></html>")
        self.assertEqual(get(self.base + "/assets/app.js"), (200, "console.log(1)"))
        self.assertIn("spa", get(self.base + "/join/abc")[1], "SPA routes fall back to index.html")
        self.assertEqual(get(self.base + "/missing.js")[0], 404)
        self.assertEqual(get(self.base + "/parties", "POST")[0], 404)

    def test_unreadable_file_does_not_crash(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("root reads mode-000 files")
        locked = Path(self.tmp.name) / "web" / "locked.js"
        locked.write_text("x")
        locked.chmod(0)
        code, _ = get(self.base + "/locked.js")
        self.assertEqual(code, 500)
        self.assertEqual(get(self.base + "/health")[0], 200, "server still up")

    def test_no_path_traversal(self) -> None:
        for path in ("/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt"):
            with self.subTest(path=path):
                code, body = get(self.base + path)
                self.assertNotIn("outside", body)

    def test_smoke_script_passes_against_it(self) -> None:
        env = {k: v for k, v in os.environ.items() if k != "BP_REQUIRE_PARTY"}
        if (ROOT / "server" / "app" / "package.json").is_file():
            self.skipTest("server/app exists: the smoke now requires the party API (see SmokePartyTest)")
        r = subprocess.run([str(DEPLOY / "smoke.sh"), self.base], capture_output=True, text=True, env=env, timeout=30)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("party API check skipped", r.stdout)


class FakeParty(BaseHTTPRequestHandler):
    healthy = True
    invites: set[str] = set()

    def log_message(self, *args) -> None:  # quiet
        pass

    def send(self, code: int, body: str, ctype: str = "application/json") -> None:
        data = body.encode()
        self.send_response(code)
        self.send_header("content-type", ctype)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path == "/health":
            self.send(200, json.dumps({"ok": self.healthy}))
        elif self.path.startswith("/invite/") and self.path[8:] in self.invites:
            self.send(200, json.dumps({"partyId": "p1"}))
        elif self.path == "/":
            self.send(200, "<html></html>", "text/html")
        else:
            self.send(404, "{}")

    def do_POST(self) -> None:
        if self.path == "/parties":
            self.invites.add("tok123")
            self.send(201, json.dumps({"partyId": "p1", "inviteUrl": "http://x/join/tok123", "hostToken": "h"}))
        else:
            self.send(404, "{}")


class SmokePartyTest(unittest.TestCase):
    """deploy/smoke.sh against a fake party server: create, save, check after 'restart'."""

    def setUp(self) -> None:
        FakeParty.healthy = True
        FakeParty.invites = set()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeParty)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def smoke(self, **extra: str) -> subprocess.CompletedProcess:
        env = dict(os.environ, BP_REQUIRE_PARTY="1", **extra)
        return subprocess.run([str(DEPLOY / "smoke.sh"), self.base], capture_output=True, text=True, env=env, timeout=30)

    def test_creates_party_and_checks_it_survives(self) -> None:
        party = Path(self.tmp.name) / "party.json"
        r = self.smoke(BP_PARTY_FILE=str(party))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("POST /parties -> party created", r.stdout)
        self.assertEqual(json.loads(party.read_text())["partyId"], "p1")
        r = self.smoke(BP_CHECK_PARTY_FILE=str(party))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("party survived the restart", r.stdout)

    def test_lost_party_fails(self) -> None:
        party = Path(self.tmp.name) / "party.json"
        party.write_text(json.dumps({"partyId": "p9", "inviteUrl": "http://x/join/gone", "hostToken": "h"}))
        r = self.smoke(BP_CHECK_PARTY_FILE=str(party))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("after restart", r.stderr)

    def test_skip_party_never_posts(self) -> None:
        r = self.smoke(BP_SKIP_PARTY="1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(FakeParty.invites, set())

    def test_unhealthy_fails(self) -> None:
        FakeParty.healthy = False
        r = self.smoke()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("/health", r.stderr)


class DeployDocTest(unittest.TestCase):
    def test_doc_covers_targets_and_the_one_secret(self) -> None:
        doc = (ROOT / "docs" / "deploy.md").read_text()
        for word in ("FLY_API_TOKEN", "fly tokens create deploy", "Render", "VPS", "docker compose", "/data"):
            self.assertIn(word, doc)


if __name__ == "__main__":
    unittest.main()
