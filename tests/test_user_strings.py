"""T-48: the user-facing strings check (tools/strings/check.py).

Players and hosts never see budget, cost, spend or dollars: the check scans
the web app's copy and the agents' chat lines and prompt templates, skips
admin pages, and honours a reasoned allowlist. Seeded violations must fail.
"""
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "tools" / "strings" / "check.py"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(CHECK), *args], capture_output=True, text=True)


class SeededRepo:
    """A throwaway repo root with the scanned layout."""

    def __init__(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def write(self, rel: str, text: str) -> Path:
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(textwrap.dedent(text))
        return p

    def check(self) -> subprocess.CompletedProcess:
        return run("--root", str(self.root))

    def close(self) -> None:
        self.tmp.cleanup()


class TestUserStrings(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = SeededRepo()
        # Clean files the check must accept.
        self.repo.write(
            "app/web/party/src/components/Ok.tsx",
            """
            import { usd } from "../lib/budget";
            // The budget meter's dollars live on the admin page.
            export function Ok({ budget }: { budget: number }) {
              const cls = `section usage`;
              return <p className={cls}>Building this month: {Math.round(budget)}%</p>;
            }
            """,
        )
        self.repo.write("tools/strings/allowlist.txt", "")

    def tearDown(self) -> None:
        self.repo.close()

    def test_repo_is_clean(self) -> None:
        r = run()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("no money words", r.stdout)

    def test_clean_seed_passes(self) -> None:
        r = self.repo.check()
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_seeded_violations_are_caught(self) -> None:
        seeds = {
            "app/web/party/src/components/A.tsx": 'export const A = () => <p>Your budget is low</p>;\n',
            "app/web/party/src/components/B.tsx": 'export const b = "This build costs about five";\n',
            "app/web/party/src/components/C.tsx": "export const c = (n: string) => `Raise to $${n} now`;\n",
            "app/web/party/src/lib/d.ts": 'export const d = "Only $4.00 left";\n',
            "app/web/party/src/lib/e.ts": "import { usd } from './x';\nexport const e = (n: number) => `about ${usd(n)} more`;\n",
            "server/agents/buddy/src/f.ts": 'export const f = "You have spent a lot today";\n',
            "server/budget/src/meter.ts": 'export const g = "The party\'s spend is high";\n',
            "agents/buddy/AGENT.md": "# Buddy\n\nTell the friend what it will cost.\n",
        }
        for rel, text in seeds.items():
            self.repo.write(rel, text)
        r = self.repo.check()
        self.assertEqual(r.returncode, 1, r.stdout)
        for rel in seeds:
            self.assertIn(rel, r.stdout, f"{rel} should be caught:\n{r.stdout}")
        self.assertIn("usd(...) money formatter", r.stdout)

    def test_admin_pages_may_show_dollars(self) -> None:
        self.repo.write("app/web/party/src/components/HealthPage.tsx", 'export const h = () => <p>Spend, last hour: $1.37</p>;\n')
        self.repo.write("app/web/party/src/components/UsageAdmin.tsx", "export const u = (n: number) => `Raise to $${n}`;\n")
        r = self.repo.check()
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_allowlist_needs_path_and_text(self) -> None:
        self.repo.write("app/web/party/src/lib/callout.ts", 'export const k = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2");\n')
        self.repo.write("app/web/party/src/lib/other.ts", 'export const o = "Pay $5 now";\n')
        r = self.repo.check()
        self.assertEqual(r.returncode, 1)
        self.repo.write("tools/strings/allowlist.txt", "app/web/party/src/lib/callout.ts: $1 $2  # regex backreference\n")
        r = self.repo.check()
        self.assertEqual(r.returncode, 1, "the other file is still caught")
        self.assertIn("other.ts", r.stdout)
        self.assertNotIn("callout.ts", r.stdout)

    def test_tests_and_comments_are_skipped(self) -> None:
        self.repo.write("app/web/party/src/tests/x.test.tsx", 'expect(t).toBe("costs about $6.00");\n')
        self.repo.write("server/agents/producer/src/p.ts", "/* the budget, in dollars */\n// cost: $1 per task\nexport const p = 1;\n")
        r = self.repo.check()
        self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == "__main__":
    unittest.main()
