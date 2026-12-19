"""T-15e: CI speed. Superseded PR runs cancel, cheap jobs gate the expensive
ones, a PR skips the suites its files cannot affect, `make test` runs in
shards, and the `ci` gate passes a skipped job only when the change filter
said it was not needed."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github" / "workflows"
CI = WF / "ci.yml"
SCRIPTS = ROOT / "scripts" / "ci"

GAME_JOBS = ("godot-import", "godot-test", "web-export", "screenshot", "check-local")
HEAVY_JOBS = ("image", "party-e2e", "world-e2e", "remix-e2e", "m5-e2e")


def job_block(text: str, job: str) -> str:
    m = re.search(rf"(?ms)^  {re.escape(job)}:\n(.*?)(?=^  [a-z][a-z0-9-]*:\n|\Z)", text)
    if not m:
        raise AssertionError(f"job {job} not in workflow")
    return m.group(1)


def needs_of(block: str) -> set[str]:
    m = re.search(r"(?m)^    needs: \[([^\]]*)\]", block)
    if not m:
        m2 = re.search(r"(?m)^    needs: ([a-z0-9-]+)$", block)
        return {m2.group(1)} if m2 else set()
    return {n.strip() for n in m.group(1).split(",")}


def changes(files: list[str], event: str = "pull_request") -> dict[str, str]:
    out = subprocess.run(
        [sys.executable, str(SCRIPTS / "changes.py"), "--event", event],
        input="\n".join(files) + ("\n" if files else ""),
        capture_output=True, text=True, check=True).stdout
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)


def gate(needs: dict, flags: dict[str, str]) -> subprocess.CompletedProcess:
    env_needs = {k: {"result": v, "outputs": {}} for k, v in needs.items()}
    if "games" in env_needs:
        env_needs["games"]["outputs"] = flags
    return subprocess.run(
        [sys.executable, str(SCRIPTS / "gate.py")],
        env={"NEEDS": json.dumps(env_needs), "PATH": "/usr/bin:/bin"},
        capture_output=True, text=True)


# Always run (never skippable), but still wait for the cheap jobs.
OTHER_JOBS = ("test", "persona", "roblox", "desktop-export", "worker-eval")
ALL_JOBS = ("docs", "lint", "games") + OTHER_JOBS + GAME_JOBS + HEAVY_JOBS


class ConcurrencyTest(unittest.TestCase):
    def test_pr_runs_share_a_group_and_cancel(self) -> None:
        text = CI.read_text()
        top = text.split("\njobs:\n", 1)[0]
        self.assertIn("concurrency:", top)
        self.assertIn("github.event.pull_request.number", top)
        self.assertIn("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", top)

    def test_non_pr_runs_never_share_a_group(self) -> None:
        # Push and dispatch runs get their own run id as group, so a newer
        # push to main neither cancels nor replaces a pending older one.
        top = CI.read_text().split("\njobs:\n", 1)[0]
        self.assertIn("github.run_id", top)

    def test_harness_live_never_cancels_a_paid_run(self) -> None:
        top = (WF / "harness-live.yml").read_text().split("\njobs:\n", 1)[0]
        self.assertRegex(top, r"(?m)^concurrency:\n  group: harness-live\n  cancel-in-progress: false$")


class JobGraphTest(unittest.TestCase):
    text = CI.read_text()

    def test_gate_name_and_needs_unchanged(self) -> None:
        block = job_block(self.text, "ci")
        self.assertRegex(block, r"(?m)^    name: ci$")
        self.assertIn("if: always()", block)
        self.assertEqual(needs_of(block), set(ALL_JOBS))

    def test_expensive_jobs_wait_for_the_cheap_ones(self) -> None:
        for job in OTHER_JOBS + GAME_JOBS + HEAVY_JOBS:
            with self.subTest(job=job):
                self.assertTrue({"docs", "lint", "games"} <= needs_of(job_block(self.text, job)),
                                f"{job} must need docs, lint and games (the change filter)")

    def test_cheap_jobs_need_nothing(self) -> None:
        for job in ("docs", "lint", "games"):
            with self.subTest(job=job):
                self.assertEqual(needs_of(job_block(self.text, job)), set())

    def test_skips_follow_the_filter(self) -> None:
        for job in GAME_JOBS:
            with self.subTest(job=job):
                self.assertIn("needs.games.outputs.godot == 'true'", job_block(self.text, job))
        for job in HEAVY_JOBS:
            with self.subTest(job=job):
                self.assertIn("needs.games.outputs.heavy == 'true'", job_block(self.text, job))

    def test_gate_uses_the_gate_script(self) -> None:
        block = job_block(self.text, "ci")
        self.assertIn("scripts/ci/gate.py", block)
        self.assertIn("toJSON(needs)", block)

    def test_filter_diffs_the_merge_commit(self) -> None:
        block = job_block(self.text, "games")
        self.assertIn("fetch-depth: 2", block)
        # A move lists both paths: games/x.gd -> docs/x.md is a game change.
        self.assertIn("git diff --name-only --no-renames HEAD^1 HEAD", block)
        self.assertIn("scripts/ci/changes.py", block)
        self.assertIn("--event", block)

    def test_make_test_is_sharded(self) -> None:
        block = job_block(self.text, "test")
        self.assertIn("fromJson(needs.games.outputs.shards)", block)
        self.assertIn("scripts/ci/test_shard.py", block)


class CacheTest(unittest.TestCase):
    text = CI.read_text()

    def test_npm_cache_on_node_jobs(self) -> None:
        # test keeps the runner's own Node (no setup-node), so it caches ~/.npm directly.
        self.assertIn("path: ~/.npm", job_block(self.text, "test"))
        for job in ("party-e2e", "world-e2e", "remix-e2e", "m5-e2e"):
            with self.subTest(job=job):
                block = job_block(self.text, job)
                self.assertIn("cache: npm", block)
                self.assertIn("cache-dependency-path: '**/package-lock.json'", block)

    def test_playwright_browsers_cached(self) -> None:
        for job in ("test", "party-e2e", "world-e2e", "remix-e2e", "m5-e2e"):
            with self.subTest(job=job):
                self.assertIn("~/.cache/ms-playwright", job_block(self.text, job))

    def test_docker_layers_cached(self) -> None:
        block = job_block(self.text, "image")
        self.assertIn("cache-from: type=gha", block)
        self.assertIn("cache-to: type=gha", block)

    def test_godot_cached_on_godot_jobs(self) -> None:
        for job in ("test",) + GAME_JOBS + ("world-e2e", "remix-e2e", "m5-e2e"):
            with self.subTest(job=job):
                self.assertIn("~/.cache/buildparty/godot", job_block(self.text, job))


class TimingsDocTest(unittest.TestCase):
    def test_timings_and_cost_filled_in(self) -> None:
        page = (ROOT / "docs" / "features" / "ci.md").read_text()
        self.assertNotIn("AFTER_", page, "fill the measured after-timings and cost estimates")
        self.assertIn("## Timings", page)
        self.assertIn("## Runner cost options (Needs Mike)", page)


class ChangesTest(unittest.TestCase):
    def test_docs_only_skips_everything_heavy(self) -> None:
        c = changes(["docs/features/ci.md", "docs/progress/T-15e.md", "docs/tasks/README.md",
                     "docs/decisions/0015e-ci-speed.md", "docs/launch.md", "README.md"])
        self.assertEqual((c["godot"], c["heavy"]), ("false", "false"))
        self.assertEqual(json.loads(c["shards"]), ["py"])

    def test_server_or_web_change_skips_only_the_game_matrix(self) -> None:
        c = changes(["app/web/src/main.ts", "server/app/src/index.ts", "docs/x.md"])
        self.assertEqual((c["godot"], c["heavy"]), ("false", "true"))
        self.assertEqual(json.loads(c["shards"]), ["1", "2", "3"])

    def test_game_or_ci_change_runs_everything(self) -> None:
        for f in ("games/smoke/main.gd", "scripts/ci/test.sh", ".github/workflows/ci.yml",
                  "vendor/x/LICENSE", "Makefile", "agents/new.md"):
            with self.subTest(file=f):
                c = changes(["docs/a.md", f])
                self.assertEqual((c["godot"], c["heavy"]), ("true", "true"))

    def test_main_push_and_dispatch_run_everything(self) -> None:
        for event in ("push", "workflow_dispatch", "merge_group"):
            with self.subTest(event=event):
                c = changes(["docs/a.md"], event=event)
                self.assertEqual((c["godot"], c["heavy"]), ("true", "true"))
                self.assertEqual(json.loads(c["shards"]), ["1", "2", "3"])

    def test_no_files_means_run_everything(self) -> None:
        # An empty or failed diff must never skip a suite.
        c = changes([])
        self.assertEqual((c["godot"], c["heavy"]), ("true", "true"))

    def test_docs_that_code_reads_run_everything(self) -> None:
        for f in ("docs/ops/routes.md", "docs/policy/content.md", "docs/legal/terms.md",
                  "docs/debug-log.md", "docs/protocol.md", "docs/new-folder/x.md"):
            with self.subTest(file=f):
                self.assertEqual(changes([f])["heavy"], "true")

    def test_no_code_reads_a_docs_only_path(self) -> None:
        # Guards the allowlist: a quoted docs-only path in code (outside a
        # comment or a URL) means a suite reads it, so it must leave the list.
        sys.path.insert(0, str(SCRIPTS))
        try:
            import changes as ch  # noqa: PLC0415
        finally:
            sys.path.pop(0)
        prefixes = ch.DOCS_ONLY_DIRS + ch.DOCS_ONLY_FILES
        quoted = re.compile(r"""["'`]([^"'`\n]*docs/[^"'`\n]*)["'`]""")
        hits = []
        # Tracked source only: builds (app/web/dist) bundle docs on purpose.
        tracked = subprocess.run(
            ["git", "ls-files", "server", "app", "packages", "tools", "games", "deploy", "scripts/ci"],
            cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        for rel in tracked:
            f = ROOT / rel
            if f.name == "changes.py":
                continue  # the allowlist itself
            if not f.is_file() or f.suffix not in (".ts", ".tsx", ".js", ".mjs", ".gd", ".py", ".sh"):
                continue
            for line in f.read_text(errors="ignore").splitlines():
                if line.lstrip().startswith(("//", "*", "#", "/*")):
                    continue
                for m in quoted.finditer(line):
                    path = m.group(1)
                    if "://" in path:
                        continue
                    path = path[path.index("docs/"):]
                    if path.startswith(prefixes):
                        hits.append(f"{f.relative_to(ROOT)}: {path}")
        self.assertEqual(hits, [], "code reads a docs-only path: drop it from changes.py's allowlist")

    def test_spend_log_is_not_docs_only(self) -> None:
        # T-15g: tools/worker-eval reads docs/spend-log.md.
        self.assertEqual(changes(["docs/spend-log.md"])["heavy"], "true")

    def test_top_level_md_is_docs_only(self) -> None:
        # The python tests that read CLAUDE.md still run, in shard py.
        c = changes(["CLAUDE.md"])
        self.assertEqual((c["godot"], c["heavy"]), ("false", "false"))

    def test_nested_md_outside_docs_is_not_docs_only(self) -> None:
        c = changes(["server/app/README.md"])
        self.assertEqual(c["heavy"], "true")


class GateTest(unittest.TestCase):
    def all_ok(self) -> dict[str, str]:
        return {j: "success" for j in ALL_JOBS}

    def test_all_green_passes(self) -> None:
        self.assertEqual(gate(self.all_ok(), {"godot": "true", "heavy": "true"}).returncode, 0)

    def test_failure_or_cancel_fails(self) -> None:
        for bad in ("failure", "cancelled"):
            with self.subTest(result=bad):
                n = self.all_ok()
                n["world-e2e"] = bad
                self.assertEqual(gate(n, {"godot": "true", "heavy": "true"}).returncode, 1)

    def test_skip_passes_only_when_filter_says_not_needed(self) -> None:
        n = self.all_ok()
        for j in GAME_JOBS + HEAVY_JOBS:
            n[j] = "skipped"
        self.assertEqual(gate(n, {"godot": "false", "heavy": "false"}).returncode, 0)
        self.assertEqual(gate(n, {"godot": "true", "heavy": "false"}).returncode, 1)
        self.assertEqual(gate(n, {"godot": "false", "heavy": "true"}).returncode, 1)

    def test_always_needed_jobs_cannot_skip(self) -> None:
        for j in ("docs", "lint", "games") + OTHER_JOBS:
            with self.subTest(job=j):
                n = self.all_ok()
                n[j] = "skipped"
                self.assertEqual(gate(n, {"godot": "false", "heavy": "false"}).returncode, 1)

    def test_missing_flags_never_allow_a_skip(self) -> None:
        n = self.all_ok()
        n["image"] = "skipped"
        self.assertEqual(gate(n, {}).returncode, 1)

    def test_unknown_job_must_succeed(self) -> None:
        n = self.all_ok()
        n["new-job"] = "skipped"
        self.assertEqual(gate(n, {"godot": "false", "heavy": "false"}).returncode, 1)


class ShardTest(unittest.TestCase):
    def make_test_targets(self) -> list[str]:
        # T-15h: suites register with `TEST_SUITES +=`; make prints the list.
        return subprocess.run(["make", "--no-print-directory", "-s", "test-suites"], cwd=ROOT,
                              capture_output=True, text=True, check=True).stdout.split()

    def listed(self, shard: str) -> list[str]:
        out = subprocess.run([sys.executable, str(SCRIPTS / "test_shard.py"), "--list", shard],
                             capture_output=True, text=True, check=True).stdout
        return out.split()

    def test_shards_add_up_to_make_test(self) -> None:
        got = self.listed("1") + self.listed("2") + self.listed("3")
        self.assertEqual(sorted(got), sorted(self.make_test_targets()), "each target in exactly one shard")
        self.assertEqual(len(got), len(set(got)))

    def test_python_suite_runs_in_shard_1_and_py(self) -> None:
        text = (SCRIPTS / "test_shard.py").read_text()
        self.assertIn("unittest", text)
        self.assertEqual(self.listed("py"), ["packages-test"])

    def test_godot_shards_install_templates_first(self) -> None:
        # live-world's secrets test needs the Web templates that an earlier
        # target installed in one serial `make test`; a shard can't rely on order.
        text = (SCRIPTS / "test_shard.py").read_text()
        self.assertIn('"scripts/ci/install-godot.sh", "--templates"', text)
        # ...and gamehost's typecheck needs server/auth's node_modules.
        self.assertIn('"make", "app-test-deps"', text)
        self.assertIn("app-test-deps:", (ROOT / "Makefile").read_text())
        self.assertIn("~/.local/share/godot/export_templates", job_block(CI.read_text(), "test"))

    def test_unknown_shard_fails(self) -> None:
        r = subprocess.run([sys.executable, str(SCRIPTS / "test_shard.py"), "--list", "9"],
                           capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
