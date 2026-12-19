"""T-93: the $0 gate replay workflow and make target.

The replay re-runs the gates on a sweep's stored attempts. It must never be
able to spend: its workflow sees no secrets, and the sweep's artifact must
keep the per-attempt patches the replay rebuilds from.
"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github" / "workflows"


class GatesReplayWorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (WF / "gates-replay.yml").read_text()

    def test_manual_only(self) -> None:
        self.assertRegex(self.text, r"(?m)^on:\n  workflow_dispatch:")
        self.assertNotRegex(self.text, r"(?m)^\s+(push|pull_request|schedule):")

    def test_no_secrets_no_api_key(self) -> None:
        self.assertNotIn("secrets.", self.text)
        self.assertNotIn("ANTHROPIC", self.text.replace("# ", ""))

    def test_read_only_token(self) -> None:
        block = re.search(r"(?m)^permissions:\n((?:  .*\n)+)", self.text)
        self.assertIsNotNone(block)
        for line in block.group(1).splitlines():
            self.assertRegex(line, r":\s*read\s*$", line)

    def test_runs_the_make_target_on_the_downloaded_sweep(self) -> None:
        self.assertIn("actions/download-artifact@v4", self.text)
        self.assertIn("name: worker-eval-run", self.text)
        self.assertIn("make gates-replay RUN=", self.text)
        self.assertIn('BP_EVAL_REQUIRE_SANDBOX: "1"', self.text)
        self.assertIn("persist-credentials: false", self.text)


class SweepKeepsPatchesTest(unittest.TestCase):
    def test_bundles_are_uploaded(self) -> None:
        text = (WF / "worker-eval.yml").read_text()
        upload = text[text.index("name: Upload the evidence bundles"):]
        upload = upload[: upload.index("retention-days")]
        self.assertIn("build/worker-eval/run/", upload)
        # Copies travel as harness/attempt-n/bundle/copy.patch: only the raw folders are left out.
        self.assertNotRegex(upload, r"!build/worker-eval/run/\*/harness")


class MakeTargetTest(unittest.TestCase):
    def test_target(self) -> None:
        text = (ROOT / "Makefile").read_text()
        self.assertIn(".PHONY: gates-replay\n", text)
        body = text[text.index("gates-replay:\n"):]
        body = body.split("\n\n")[0]
        self.assertIn("worker-eval.mjs replay", body)
        self.assertIn("SWEEP", body)


if __name__ == "__main__":
    unittest.main()
