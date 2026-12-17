"""Tests for .claude/hooks/guard.py, the PreToolUse guard.

Each test builds a throwaway git repo, feeds the guard a hook payload and
checks that it blocks (exit 2) or allows (exit 0).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GUARD = Path(__file__).resolve().parents[2] / ".claude" / "hooks" / "guard.py"


class GuardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.git("init", "-q", "-b", "task/T-04-preview")
        (self.root / "docs" / "tasks").mkdir(parents=True)
        (self.root / "docs" / "tasks" / "T-04-preview.md").write_text("# T-04\n")
        (self.root / "docs" / "tasks" / "T-03-vendor.md").write_text(
            "# T-03\n\nAllowed protected paths: vendor/, .claude/skills/\n"
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def git(self, *args: str) -> None:
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def run_guard(self, tool: str, tool_input: dict, task: str | None = None) -> int:
        env = {k: v for k, v in os.environ.items() if k != "BP_TASK"}
        env["CLAUDE_PROJECT_DIR"] = str(self.root)
        if task:
            env["BP_TASK"] = task
        proc = subprocess.run(
            [sys.executable, str(GUARD)],
            input=json.dumps({"tool_name": tool, "tool_input": tool_input}),
            capture_output=True, text=True, env=env, cwd=self.root,
        )
        return proc.returncode

    def bash(self, cmd: str, task: str | None = None) -> int:
        return self.run_guard("Bash", {"command": cmd}, task)

    # git push
    def test_blocks_push_to_main(self) -> None:
        self.assertEqual(self.bash("git push origin main"), 2)
        self.assertEqual(self.bash("git push -u origin HEAD:main"), 2)
        self.assertEqual(self.bash("cd x && git push origin refs/heads/main"), 2)

    def test_blocks_force_push(self) -> None:
        self.assertEqual(self.bash("git push --force origin task/T-04-preview"), 2)
        self.assertEqual(self.bash("git push -f"), 2)
        self.assertEqual(self.bash("git push --force-with-lease origin x"), 2)
        self.assertEqual(self.bash("git push origin +task/T-04-preview"), 2)

    def test_blocks_bare_push_from_main(self) -> None:
        self.git("checkout", "-q", "-b", "main")
        self.assertEqual(self.bash("git push"), 2)

    def test_allows_push_to_task_branch(self) -> None:
        self.assertEqual(self.bash("git push -u origin task/T-04-preview"), 0)

    # protected paths
    def test_blocks_vendor_and_github_edits_without_permission(self) -> None:
        self.assertEqual(self.run_guard("Write", {"file_path": "vendor/x/LICENSE"}), 2)
        abs_ci = str(self.root / ".github" / "workflows" / "ci.yml")
        self.assertEqual(self.run_guard("Edit", {"file_path": abs_ci}), 2)
        self.assertEqual(self.bash("echo hi > vendor/notes.txt"), 2)

    def test_allows_vendor_when_task_file_allows_it(self) -> None:
        self.assertEqual(self.run_guard("Write", {"file_path": "vendor/x/LICENSE"}, task="T-03"), 0)
        self.assertEqual(
            self.run_guard("Write", {"file_path": ".github/workflows/ci.yml"}, task="T-03"), 2
        )

    def test_lettered_task_reads_its_own_file(self) -> None:
        tasks = self.root / "docs" / "tasks"
        (tasks / "T-05-harness.md").write_text("# T-05\n\n- Allowed protected paths: vendor/\n")
        (tasks / "T-05b-ci.md").write_text(
            "# T-05b\n\n- Allowed protected paths: .github/workflows/\n"
        )
        wf = {"file_path": ".github/workflows/x.yml"}
        vendor = {"file_path": "vendor/x/LICENSE"}
        self.assertEqual(self.run_guard("Write", wf, task="T-05b"), 0)
        self.assertEqual(self.run_guard("Write", vendor, task="T-05b"), 2)
        self.assertEqual(self.run_guard("Write", vendor, task="T-05"), 0)
        self.assertEqual(self.run_guard("Write", wf, task="T-05"), 2)
        (tasks / "T-07-gates.md").write_text("- **Allowed protected paths:** .github/workflows/\n")
        self.assertEqual(self.run_guard("Write", wf, task="T-07"), 0)
        self.git("checkout", "-q", "-b", "task/T-05b-ci")
        self.assertEqual(self.run_guard("Write", wf), 0)
        self.assertEqual(self.run_guard("Write", vendor), 2)

    def test_allows_normal_edits(self) -> None:
        self.assertEqual(self.run_guard("Write", {"file_path": "server/src/room.ts"}), 0)
        self.assertEqual(self.run_guard("Edit", {"file_path": "docs/PROGRESS.md"}), 0)

    # tests/
    def test_blocks_deleting_tests(self) -> None:
        self.assertEqual(self.bash("rm tests/hooks/test_guard.py"), 2)
        self.assertEqual(self.bash("rm -rf tests"), 2)
        self.assertEqual(self.bash("git rm -q tests/smoke/test_x.py"), 2)

    def test_allows_running_tests(self) -> None:
        self.assertEqual(self.bash("python3 -m unittest discover -s tests"), 0)

    # secrets
    def test_blocks_secret_files(self) -> None:
        for path in [".env", "server/.env.local", "api_key.txt", "credentials.json",
                     "certs/server.pem", "deploy/secret.yaml"]:
            with self.subTest(path=path):
                self.assertEqual(self.run_guard("Write", {"file_path": path}), 2)

    def test_allows_env_example(self) -> None:
        self.assertEqual(self.run_guard("Write", {"file_path": ".env.example"}), 0)

    def test_ignores_bad_payload(self) -> None:
        proc = subprocess.run([sys.executable, str(GUARD)], input="not json",
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0)

    # Review findings on PR 1
    def test_blocks_push_head_from_main(self) -> None:
        self.git("checkout", "-q", "-b", "main")
        self.assertEqual(self.bash("git push -u origin HEAD"), 2)
        self.assertEqual(self.bash("git push origin @"), 2)
        self.assertEqual(self.bash("git push --all"), 2)
        self.assertEqual(self.bash("git push -uf origin x"), 2)

    def test_allows_push_head_from_task_branch(self) -> None:
        self.assertEqual(self.bash("git push -u origin HEAD"), 0)

    def test_redirect_heuristic_has_no_false_positives(self) -> None:
        self.assertEqual(self.bash("git commit -m 'block secret files -> done'"), 0)
        self.assertEqual(self.bash("grep -rn secret . 2>&1 | head"), 0)
        self.assertEqual(self.bash("make test > /tmp/out.txt 2>&1"), 0)

    def test_blocks_protected_paths_via_bash(self) -> None:
        self.assertEqual(self.bash("sed -i 's/a/b/' .github/workflows/ci.yml"), 2)
        self.assertEqual(self.bash("git rm .github/workflows/ci.yml"), 2)
        self.assertEqual(self.bash("rm vendor/LICENSES.md"), 2)
        self.assertEqual(self.bash("cp /tmp/x vendor/y"), 2)
        self.assertEqual(self.bash("perl -pi -e 's/a/b/' .github/workflows/ci.yml"), 2)

    def test_blocks_test_deletes_in_other_forms(self) -> None:
        (self.root / "tests").mkdir()
        self.assertEqual(self.bash("cd tests && rm x.py"), 2)
        self.assertEqual(self.bash("git -C . rm tests/README.md"), 2)
        self.assertEqual(self.bash("mv tests/README.md /tmp/"), 2)
        self.assertEqual(self.bash("rm -rf ."), 2)

    def test_allows_pycache_cleanup(self) -> None:
        self.assertEqual(self.bash("rm -rf tests/__pycache__"), 0)
        self.assertEqual(self.bash("rm tests/hooks/x.pyc"), 0)

    def test_secret_patterns_do_not_block_source_files(self) -> None:
        for path in ["server/src/secrets.ts", "games/kit/keymap.json", "app/src/keyboard.ts", "server/src/apiKeys.ts",
                     "app/src/useApiKey.ts", "games/kit/hot_key.json",
                     "server/src/apiKeys.md"]:
            with self.subTest(path=path):
                self.assertEqual(self.run_guard("Write", {"file_path": path}), 0)
        for path in ["service-account-prod.json", "android/release.keystore", "config/api_key.json"]:
            with self.subTest(path=path):
                self.assertEqual(self.run_guard("Write", {"file_path": path}), 2)


if __name__ == "__main__":
    unittest.main()
