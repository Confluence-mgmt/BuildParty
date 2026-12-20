"""T-44 acceptance: launch readiness. Staging and production Fly configs,
the manual staging smoke workflow, `ops preflight` in the CI image job, and
Mike's launch checklist. Everything stays off until FLY_API_TOKEN exists.

The migration, shutdown and preflight behaviour is tested in server/app
(migrate.test.ts, shutdown.test.ts, preflight.test.ts).
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / "deploy"
WF = ROOT / ".github" / "workflows"
LAUNCH = ROOT / "docs" / "launch.md"

CONFIGS = {"production": DEPLOY / "fly.toml", "staging": DEPLOY / "fly.staging.toml"}


def load(env: str) -> dict:
    return tomllib.loads(CONFIGS[env].read_text())


class FlyEnvironmentsTest(unittest.TestCase):
    def test_two_apps(self) -> None:
        prod, staging = load("production"), load("staging")
        self.assertNotEqual(prod["app"], staging["app"], "staging must never deploy over production")
        self.assertIn("staging", staging["app"])

    def test_public_url_and_proxy_per_environment(self) -> None:
        for env in CONFIGS:
            cfg = load(env)
            e = cfg["env"]
            self.assertEqual(e["PUBLIC_URL"], f"https://{cfg['app']}.fly.dev", f"{env}: invite links follow its own app")
            self.assertEqual(e["TRUSTED_PROXY"], "private", f"{env}: Fly's proxy is on the private network")

    def test_health_gates_traffic_and_shutdown_has_time(self) -> None:
        for env in CONFIGS:
            cfg = load(env)
            http = cfg["http_service"]
            check = http["checks"][0]
            self.assertEqual(check["path"], "/health", env)
            self.assertEqual(check["method"], "GET", env)
            # Fly routes only to machines whose checks pass; deploys wait on them.
            self.assertLessEqual(int(check["timeout"].rstrip("s")), 10, env)
            self.assertGreaterEqual(int(cfg["kill_timeout"]), 30, f"{env}: worlds save, then the shutdown backup")
            self.assertEqual(cfg.get("kill_signal", "SIGTERM"), "SIGTERM", env)
            self.assertEqual(cfg["mounts"][0]["destination"], "/data", env)
            self.assertEqual(http["min_machines_running"], 0, f"{env}: about $0 when idle")

    def test_deploy_waits_for_health(self) -> None:
        for env in CONFIGS:
            d = load(env)["deploy"]
            self.assertIn(d["strategy"], {"rolling", "immediate", "bluegreen", "canary"}, env)
            self.assertIn("wait_timeout", d, f"{env}: a deploy fails when health never passes")

    def test_staging_is_fake_models_and_backups_on(self) -> None:
        e = load("staging")["env"]
        self.assertEqual(e["BUILDPARTY_MODELS"], "fake", "staging smoke costs $0")
        self.assertNotEqual(e.get("BACKUP_EVERY_MINUTES", "15"), "0")
        self.assertNotEqual(load("production")["env"].get("BACKUP_EVERY_MINUTES", "15"), "0")

    def test_deploy_script_takes_the_config(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "log"
            fake = Path(tmp) / "flyctl"
            fake.write_text(f'#!/bin/sh\necho "$@" >> {log}\n'
                            'case "$1" in volumes) echo buildparty_staging_data;; esac\nexit 0\n')
            fake.chmod(0o755)
            env = dict(os.environ, FLY_API_TOKEN="test-not-a-token", FLYCTL=str(fake),
                       BP_FLY_CONFIG="deploy/fly.staging.toml")
            r = subprocess.run([str(DEPLOY / "fly-deploy.sh")], capture_output=True, text=True, env=env, timeout=30)
            self.assertEqual(r.returncode, 0, r.stderr)
            app = load("staging")["app"]
            self.assertIn(f"deploy . --app {app} --config deploy/fly.staging.toml", log.read_text())


class StagingSmokeWorkflowTest(unittest.TestCase):
    text = (WF / "staging-smoke.yml").read_text()

    def test_manual_only(self) -> None:
        on = re.search(r"(?ms)^on:\n(.*?)^\S", self.text).group(1)
        self.assertIn("workflow_dispatch", on)
        for trigger in ("push", "pull_request", "schedule"):
            self.assertNotIn(trigger, on)

    def test_skips_without_token_and_scopes_it(self) -> None:
        self.assertIn("environment: staging", self.text)
        self.assertIn("::notice title=staging-smoke skipped::", self.text)
        self.assertIn("BP_FLY_CONFIG: deploy/fly.staging.toml", self.text)
        self.assertNotRegex(self.text, r"(?m)^env:", "no workflow-level env (the token stays in steps)")

    def test_runs_party_e2e_and_preflight_against_staging(self) -> None:
        self.assertIn("BP_E2E_BASE_URL", self.text)
        self.assertIn("party.e2e.spec.ts", self.text)
        self.assertIn("ops preflight", self.text)

    def test_not_in_ci_gate(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertNotIn("staging", ci)

    def test_party_e2e_takes_a_base_url(self) -> None:
        cfg = (ROOT / "app" / "web" / "playwright.party.config.ts").read_text()
        self.assertIn("BP_E2E_BASE_URL", cfg)


class PreflightInImageJobTest(unittest.TestCase):
    def test_ci_image_runs_preflight(self) -> None:
        script = (DEPLOY / "ci-image.sh").read_text()
        self.assertIn("/app/deploy/ops preflight", script)
        self.assertTrue(os.access(DEPLOY / "ops", os.X_OK))

    def test_production_deploy_names_its_config(self) -> None:
        wf = (WF / "deploy-app.yml").read_text()
        self.assertIn("BP_FLY_CONFIG: deploy/fly.toml", wf)


class LaunchChecklistTest(unittest.TestCase):
    text = LAUNCH.read_text()

    def section(self, title: str) -> str:
        m = re.search(rf"(?ms)^## {re.escape(title)}\n(.*?)(?=^## |\Z)", self.text)
        self.assertIsNotNone(m, f"docs/launch.md needs a '## {title}' section")
        return m.group(1)

    def test_ordered_checklist_with_times(self) -> None:
        body = self.section("Go-hosted checklist")
        items = re.findall(r"(?m)^(\d+)\. (.+)$", body)
        self.assertGreaterEqual(len(items), 10)
        self.assertEqual([int(n) for n, _ in items], list(range(1, len(items) + 1)), "numbered in order")
        for _, line in items:
            self.assertRegex(line, r"\(~?\d+( to \d+)? (min|h|hours|days?|weeks?)\b", f"time estimate missing: {line}")
        text = body.lower()
        for must in ("fly", "domain", "r2", "admin", "lawyer", "sentry", "discord", "image",
                     "roblox", "steam", "spend limit", "guild"):
            self.assertIn(must, text, f"checklist must cover {must}")

    def test_off_until_each_key(self) -> None:
        body = self.section("Off until its key exists")
        for key in ("FLY_API_TOKEN", "R2_ACCESS_KEY_ID", "ADMIN_ACCOUNT_IDS", "SENTRY_DSN", "DISCORD_CLIENT_ID",
                    "ROBLOX_API_KEY", "STEAM_APP_ID", "ANTHROPIC_API_KEY", "METRICS_TOKEN"):
            self.assertIn(key, body)

    def test_needs_mike_kept(self) -> None:
        self.section("Needs Mike")

    def test_preflight_named(self) -> None:
        self.assertIn("deploy/ops preflight", self.text)


if __name__ == "__main__":
    unittest.main()
