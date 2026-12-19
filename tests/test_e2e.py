"""T-08: the end-to-end wiring outside server/e2e (which has its own tests).

Studio workflow (one sentence to a play link and a game PR), ci runnable by
dispatch, nightly redeploy and browser check, harness-live suites, the studio
page on the preview site, and the M1 backend decision.
"""
from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from tests.test_preview import build_site, fake_export

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github" / "workflows"


def triggers(text: str) -> str:
    return text.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]


class StudioWorkflowTest(unittest.TestCase):
    text = (WF / "studio.yml").read_text()

    def test_manual_only_with_one_sentence(self) -> None:
        on = triggers(self.text)
        self.assertIn("workflow_dispatch:", on)
        for t in ("pull_request", "push:", "schedule"):
            self.assertNotIn(t, on, "studio runs cost money: only by hand")
        self.assertRegex(on, r"idea:\n\s+description: .*\n\s+type: string\n\s+required: true")
        self.assertRegex(on, r"budget:[\s\S]*default: \"8\"")
        self.assertIn("dry_run:", on)

    def test_inputs_never_expanded_inside_scripts(self) -> None:
        # Player text reaches shell only through env vars, never ${{ inputs.* }} in run: blocks.
        for block in re.findall(r"(?m)^        run: \|\n((?:          .*\n|\n)*)", self.text):
            self.assertNotIn("${{", block)
        self.assertIn("IDEA: ${{ inputs.idea }}", self.text)

    def test_pipeline_deploy_link_and_pr(self) -> None:
        self.assertIn("server/e2e/bin/studio.mjs", self.text)
        self.assertIn('args+=(--fake)', self.text)
        self.assertIn("cloudflare/wrangler-action@", self.text)
        self.assertIn("--branch=studio-", self.text)
        self.assertIn("scripts/preview/check_site.py", self.text)
        self.assertIn("scripts/preview/browser_check.mjs", self.text)
        self.assertIn("::notice title=Play link::", self.text)
        self.assertIn("summary.md", self.text)
        self.assertIn("GITHUB_STEP_SUMMARY", self.text)
        # Own PR, ci started by dispatch, auto-merge.
        self.assertIn('repos/$GITHUB_REPOSITORY/pulls', self.text)
        self.assertIn("actions/workflows/ci.yml/dispatches", self.text)
        self.assertIn("--auto --squash", self.text)
        # Auto-merge only when Mike turns it on (rule 5 otherwise: a reviewer session merges).
        self.assertIn("AUTO_MERGE: ${{ vars.STUDIO_AUTO_MERGE }}", self.text)
        self.assertLess(self.text.index('"$AUTO_MERGE" != "true"'), self.text.index("--auto --squash"))
        self.assertIn("--branch=studio-${{ github.run_id }}", self.text)
        self.assertIn("inputs.dry_run == false", self.text)
        self.assertIn('branch="studio/$SLUG-$GITHUB_RUN_ID"', self.text)
        self.assertIn("Game too big for git", self.text)

    def test_ci_can_be_dispatched_and_gate_unchanged(self) -> None:
        ci = (WF / "ci.yml").read_text()
        on = triggers(ci)
        self.assertIn("workflow_dispatch:", on)
        self.assertRegex(on, r"(?m)^  pull_request:")
        self.assertNotIn("ANTHROPIC", ci)


class NightlyTest(unittest.TestCase):
    text = (WF / "nightly.yml").read_text()

    def test_scheduled_redeploy_and_report(self) -> None:
        on = triggers(self.text)
        self.assertIn("schedule:", on)
        self.assertIn("workflow_dispatch:", on)
        self.assertIn("uses: ./.github/workflows/preview.yml", self.text)
        self.assertIn("if: github.ref == 'refs/heads/main'", self.text)
        self.assertIn('RESULT === "skipped"', self.text)
        self.assertIn("issues.create", self.text)
        self.assertIn('state: "closed"', self.text)
        self.assertIn('RESULT === "cancelled"', self.text, "a run cancelled by a push is not a breakage")
        self.assertNotIn("ANTHROPIC", self.text, "the nightly spends nothing on models")

    def test_preview_is_callable(self) -> None:
        on = triggers((WF / "preview.yml").read_text())
        self.assertIn("workflow_call:", on)
        self.assertIn("workflow_dispatch:", on)


class HarnessLiveSuitesTest(unittest.TestCase):
    text = (WF / "harness-live.yml").read_text()

    def test_suite_choice_defaults_to_flow(self) -> None:
        on = triggers(self.text)
        self.assertRegex(on, r"suite:[\s\S]*type: choice[\s\S]*default: flow[\s\S]*options: \[flow, gates, harness(, [a-z]+)*, all(, [a-z]+)*\]")
        self.assertRegex(on, r"options: \[[^\]]*\bassets\b[^\]]*\]", "T-25's assets suite")
        for target in ("flow-live", "gates-live", "harness-live-core", "assets-live"):
            self.assertIn(target, self.text)
        self.assertIn("Rough cost", self.text)
        makefile = (ROOT / "Makefile").read_text()
        self.assertRegex(makefile, r"(?m)^harness-live: harness-live-core gates-live$")
        self.assertRegex(makefile, r"(?m)^harness-live-core:$")


class M2LiveSuitesTest(unittest.TestCase):
    """T-15: the M2 agents' live tests are suites of harness-live.yml, and none needs Godot."""

    text = (WF / "harness-live.yml").read_text()

    def test_m2_suites_run_their_make_targets(self) -> None:
        makefile = (ROOT / "Makefile").read_text()
        for suite in ("buddy", "director", "producer", "party"):
            self.assertRegex(triggers(self.text), rf"options: \[[^\]]*\b{suite}\b")
            self.assertRegex(self.text, rf'{suite}\) targets="{suite}-live"')
            self.assertRegex(makefile, rf"(?m)^{suite}-live:$")

    def test_only_godot_suites_install_godot(self) -> None:
        # T-26: the world suite runs real Godot worlds too.
        self.assertIn("""NEEDS_GODOT: ${{ contains(fromJSON('["gates", "harness", "all", "world", "remix"]'), inputs.suite) }}""", self.text)

    def test_world_suite_is_manual_and_capped(self) -> None:
        """T-26: `world` runs make live-world-live (under $10), only by hand, never in ci."""
        makefile = (ROOT / "Makefile").read_text()
        self.assertRegex(triggers(self.text), r"options: \[[^\]]*\bworld\b")
        self.assertIn('world) targets="live-world-live"; cost="under \\$10"', self.text)
        self.assertRegex(makefile, r"(?m)^live-world-live:$")
        self.assertIn("BP_WORLD_LIVE=1 $(MAKE) world-e2e", makefile)
        self.assertNotIn("live-world-live", (ROOT / ".github/workflows/ci.yml").read_text())


class PartyE2eJobTest(unittest.TestCase):
    """T-15: the three-browser party e2e is a CI job inside the `ci` gate, with video and screenshots."""

    def test_party_e2e_job_feeds_ci(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertRegex(ci, r"(?m)^  party-e2e:$")
        self.assertIn("run: make party-e2e", ci)
        self.assertRegex(ci, r"needs: \[[^\]]*\bparty-e2e\b[^\]]*\]")
        self.assertIn("app/web/test-results/party-e2e/videos/", ci)
        makefile = (ROOT / "Makefile").read_text()
        self.assertIn("playwright.party.config.ts", makefile)


class StudioPageTest(unittest.TestCase):
    def test_page_opens_the_workflow_form(self) -> None:
        page = (ROOT / "app/web/index.html").read_text()
        self.assertIn("actions/workflows/studio.yml", page)
        self.assertIn("Build it", page)
        self.assertIn('name="viewport"', page)
        self.assertIn("../manifest.json", page)
        # window.open must run in the tap, before the async clipboard copy (phone pop-up blockers).
        click = page.split('getElementById("build").addEventListener', 1)[1]
        self.assertLess(click.index("window.open("), click.index("clipboard.writeText"))

    def test_site_serves_the_page_at_studio(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            web = fake_export(base, "smoke")
            out = base / "site"
            r = build_site(out, "--app", str(ROOT / "app/web"), f"smoke={web}")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((out / "studio/index.html").is_file())
            self.assertIn('href="./studio/"', (out / "index.html").read_text())
            r = build_site(base / "site2", "--app", str(ROOT / "app/web"), f"studio={web}")
            self.assertNotEqual(r.returncode, 0)
            r = build_site(base / "site3", f"smoke={web}")
            self.assertNotIn("./studio/", (base / "site3/index.html").read_text())

    def test_preview_site_includes_the_page(self) -> None:
        self.assertIn("--app app/web", (WF / "preview.yml").read_text())


class DecisionTest(unittest.TestCase):
    def test_m1_backend_decision(self) -> None:
        text = (ROOT / "docs/decisions/0008-m1-backend.md").read_text()
        self.assertIn("workflow_dispatch", text)
        self.assertIn("studio.yml", text)


if __name__ == "__main__":
    unittest.main()


class WorldE2eJobTest(unittest.TestCase):
    """T-26: the three-friends live-world e2e is a CI job inside the `ci` gate, with videos and timings."""

    def test_world_e2e_job_feeds_ci(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertRegex(ci, r"(?m)^  world-e2e:$")
        self.assertIn("run: make world-e2e", ci)
        self.assertRegex(ci, r"needs: \[[^\]]*\bworld-e2e\b[^\]]*\]")
        self.assertIn("app/web/test-results/world-e2e/videos/", ci)
        self.assertIn("app/web/test-results/world-e2e/timings.json", ci)
        makefile = (ROOT / "Makefile").read_text()
        self.assertIn("playwright.world.config.ts", makefile)
        self.assertIn("install-godot.sh --templates", makefile)


class RemixE2eJobTest(unittest.TestCase):
    """T-33: the two-group publish and remix e2e is a CI job inside the `ci` gate; its live variant is manual."""

    def test_remix_e2e_job_feeds_ci(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertRegex(ci, r"(?m)^  remix-e2e:$")
        self.assertIn("run: make remix-e2e", ci)
        self.assertRegex(ci, r"needs: \[[^\]]*\bremix-e2e\b[^\]]*\]")
        self.assertIn("app/web/test-results/remix-e2e/videos/", ci)
        makefile = (ROOT / "Makefile").read_text()
        self.assertIn("playwright.remix.config.ts", makefile)
        self.assertRegex(makefile, r"(?m)^remix-e2e: app-test-deps$")

    def test_remix_suite_is_manual_and_capped(self) -> None:
        live = (WF / "harness-live.yml").read_text()
        makefile = (ROOT / "Makefile").read_text()
        self.assertRegex(triggers(live), r"options: \[[^\]]*\bremix\b")
        self.assertIn('remix) targets="remix-live"; cost="under \\$10"', live)
        self.assertIn('"world", "remix"]', live)
        self.assertRegex(makefile, r"(?m)^remix-live:$")
        self.assertIn("BP_REMIX_LIVE=1 $(MAKE) remix-e2e", makefile)
        self.assertNotIn("remix-live", (WF / "ci.yml").read_text())


class M5E2eJobTest(unittest.TestCase):
    """T-46: the M5 e2e (Godot group to desktop and Steam, pre-launch checks) is a CI job inside the `ci` gate; the Roblox group runs in the roblox job."""

    def test_m5_e2e_job_feeds_ci(self) -> None:
        ci = (WF / "ci.yml").read_text()
        self.assertRegex(ci, r"(?m)^  m5-e2e:$")
        self.assertIn("run: make m5-e2e", ci)
        self.assertRegex(ci, r"needs: \[[^\]]*\bm5-e2e\b[^\]]*\]")
        self.assertIn("app/web/test-results/m5-e2e/videos/", ci)
        self.assertIn("app/web/test-results/m5-e2e/results.json", ci)
        self.assertIn("godot-desktop-templates-", ci.split("  m5-e2e:")[1].split("\n  ci:")[0])
        makefile = (ROOT / "Makefile").read_text()
        self.assertIn("playwright.m5.config.ts", makefile)
        self.assertRegex(makefile, r"(?m)^m5-e2e: app-test-deps$")
        self.assertIn("install-godot.sh --desktop-templates", makefile.split("m5-e2e: app-test-deps")[1].split("\n\n")[0])

    def test_roblox_group_runs_in_the_roblox_job(self) -> None:
        pkg = (ROOT / "server/engines/package.json").read_text()
        self.assertIn("roblox/*.test.ts", pkg)
        self.assertTrue((ROOT / "server/engines/roblox/m5-group.test.ts").exists())

    def test_m5_e2e_stays_dry(self) -> None:
        spec = (ROOT / "app/web/tests/m5-e2e/m5.e2e.spec.ts").read_text()
        self.assertIn('BUILDPARTY_MODELS: "fake"', spec)
        self.assertIn('ANTHROPIC_API_KEY: ""', spec)
        self.assertNotIn("secrets.", (WF / "ci.yml").read_text().split("  m5-e2e:")[1].split("\n  ci:")[0])
