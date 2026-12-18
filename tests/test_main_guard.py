"""T-15i: main-guard and the priority switch. A red main cancels every open
PR's ci run and opens one `main-red` issue; a green main closes it and starts
a fresh ci run (on the PR's new merge commit) for each held PR. The `priority`
label does the same for one PR. Runs against a fake GitHub API."""

from __future__ import annotations

import importlib.util
import json
import re
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github" / "workflows"
SPEC = importlib.util.spec_from_file_location("ci_hold", ROOT / "scripts" / "ci" / "ci_hold.py")
hold = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(hold)

REPO = "Confluence-mgmt/BuildParty"
MAIN = "m" * 40


def pr(n: int, labels=(), fork=False, mergeable=True) -> dict:
    return {
        "number": n, "state": "open", "title": f"T-{n}: thing",
        "labels": [{"name": x} for x in labels],
        "head": {"ref": f"task/t-{n}", "sha": f"h{n}".ljust(40, "0"),
                 "repo": {"full_name": "someone/fork" if fork else REPO}},
        "mergeable": mergeable, "merge_commit_sha": f"x{n}".ljust(40, "0"),
    }


def run(i: int, branch: str, status="in_progress", event="pull_request", prs=(), sha="", **kw) -> dict:
    return {"id": i, "head_branch": branch, "status": status, "event": event,
            "pull_requests": [{"number": n} for n in prs], "head_sha": sha or f"r{i}",
            "created_at": "2026-12-18T05:00:00Z", **kw}


class FakeApi(hold.Api):
    def __init__(self) -> None:
        super().__init__(REPO, "t")
        self.prs: dict[int, dict] = {}
        self.runs: dict[int, dict] = {}
        self.issues: dict[int, dict] = {}
        self.labels: set[str] = set()
        self.main = MAIN
        self.compare: dict[str, str] = {}
        self.calls: list[tuple[str, str, object]] = []
        self.logs: dict[int, str] = {}

    def text(self, path: str) -> str:
        return self.logs.get(int(path.split("/")[2]), "")

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        u = urlparse(path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        p = u.path
        if method == "GET":
            if p == "":
                return {"default_branch": "main"}
            if p == "pulls":
                return [x for x in self.prs.values() if x["state"] == "open"] if q.get("page", "1") == "1" else []
            if m := re.fullmatch(r"pulls/(\d+)", p):
                return dict(self.prs[int(m.group(1))])
            if p == f"actions/workflows/{hold.CI_WORKFLOW}/runs":
                rs = list(self.runs.values())
                if "status" in q:
                    rs = [r for r in rs if r["status"] == q["status"]]
                if "head_sha" in q:
                    rs = [r for r in rs if r["head_sha"] == q["head_sha"]]
                return {"workflow_runs": sorted(rs, key=lambda r: -r["id"])}
            if m := re.fullmatch(r"actions/runs/(\d+)", p):
                return self.runs[int(m.group(1))]
            if m := re.fullmatch(r"actions/runs/(\d+)/jobs", p):
                return {"jobs": self.runs[int(m.group(1))].get("jobs", [])}
            if p == "issues":
                lab = q["labels"]
                return [i for i in self.issues.values()
                        if i["state"] == "open" and lab in i["labels"]]
            if m := re.fullmatch(r"labels/(.+)", p):
                if m.group(1) in self.labels:
                    return {"name": m.group(1)}
                raise hold.ApiError(404, "no label")
            if p == "branches/main":
                return {"commit": {"sha": self.main}}
            if m := re.fullmatch(r"commits/(\w+)", p):
                return {"parents": [{"sha": self.main}]}
            if m := re.fullmatch(r"compare/(\w+)\.\.\.(\w+)", p):
                return {"status": self.compare.get(m.group(2), "ahead")}
        if method == "POST":
            if m := re.fullmatch(r"actions/runs/(\d+)/cancel", p):
                self.runs[int(m.group(1))]["status"] = "completed"
                self.runs[int(m.group(1))]["conclusion"] = "cancelled"
                return None
            if m := re.fullmatch(r"actions/runs/(\d+)/rerun-failed-jobs", p):
                r = self.runs[int(m.group(1))]
                r.update(r.pop("rerun_result"))
                return None
            if p == f"actions/workflows/{hold.CI_WORKFLOW}/dispatches":
                return None
            if p == "labels":
                self.labels.add(body["name"])
                return body
            if p == "issues":
                n = 900 + len(self.issues)
                self.issues[n] = {"number": n, "state": "open", "title": body["title"], "body": body["body"],
                                  "labels": body["labels"], "html_url": f"u/{n}", "comments": []}
                return self.issues[n]
            if m := re.fullmatch(r"issues/(\d+)/comments", p):
                self.issues[int(m.group(1))]["comments"].append(body["body"])
                return None
        if method == "PATCH":
            if m := re.fullmatch(r"issues/(\d+)", p):
                self.issues[int(m.group(1))].update(body)
                return self.issues[int(m.group(1))]
        raise AssertionError(f"unexpected {method} {path}")

    # helpers
    def dispatched(self) -> list[dict]:
        return [b for m, p, b in self.calls if m == "POST" and p.endswith("/dispatches")]

    def cancelled(self) -> set[int]:
        return {int(p.split("/")[2]) for m, p, _ in self.calls if m == "POST" and p.endswith("/cancel")}

    def open_issues(self, label: str) -> list[dict]:
        return [i for i in self.issues.values() if i["state"] == "open" and label in i["labels"]]


def world() -> FakeApi:
    api = FakeApi()
    for n, labels in ((1, ()), (2, ()), (3, ("priority",)), (4, ())):
        api.prs[n] = pr(n, labels)
    api.runs[10] = run(10, "task/t-1", prs=[1])
    api.runs[11] = run(11, "task/t-2", status="queued", prs=[2])
    api.runs[12] = run(12, "task/t-3", prs=[3])                       # priority PR: kept
    api.runs[13] = run(13, "main", event="push")                        # main: never
    api.runs[14] = run(14, "task/t-4", status="queued", event="workflow_dispatch")  # dispatch on a PR branch
    api.runs[15] = run(15, "game/no-pr", event="workflow_dispatch")    # no open PR: left alone
    return api


NOOP = lambda _s: None  # noqa: E731


class RedMainTest(unittest.TestCase):
    def test_red_cancels_pr_runs_only(self) -> None:
        api = world()
        hold.red(api, "fast", "a" * 40, "url", "boom", "2026-12-18T05:10:00Z")
        self.assertEqual(api.cancelled(), {10, 11, 14})
        issues = api.open_issues(hold.RED_LABEL)
        self.assertEqual(len(issues), 1)
        state = hold.read_state(issues[0])
        self.assertEqual(state["prs"], [1, 2, 4])
        self.assertEqual(state["source"], "fast")
        self.assertIn("boom", issues[0]["body"])
        self.assertIn(hold.RED_LABEL, api.labels)

    def test_second_red_updates_the_same_issue(self) -> None:
        api = world()
        hold.red(api, "fast", "a" * 40, "url", "one", "2026-12-18T05:10:00Z")
        api.runs[20] = run(20, "task/t-1", prs=[1])
        api.prs[5] = pr(5)
        api.runs[21] = run(21, "task/t-5", prs=[5])
        hold.red(api, "ci", "b" * 40, "url", "two", "2026-12-18T05:20:00Z")
        issues = api.open_issues(hold.RED_LABEL)
        self.assertEqual(len(issues), 1)
        state = hold.read_state(issues[0])
        self.assertEqual(state["prs"], [1, 2, 4, 5])
        self.assertEqual(state["red_since"], "2026-12-18T05:10:00Z")
        self.assertEqual(state["source"], "ci")


class GreenMainTest(unittest.TestCase):
    def red_world(self, source: str = "fast") -> FakeApi:
        api = world()
        hold.red(api, source, "a" * 40, "url", "boom", "2026-12-18T05:10:00Z")
        return api

    def test_green_closes_and_restarts_on_fresh_merge_commit(self) -> None:
        api = self.red_world()
        api.prs[2] = pr(2, fork=True)
        api.prs[4] = pr(4, mergeable=False)
        res = hold.green(api, "fast", "c" * 40, sleep=NOOP)
        self.assertEqual(res["started"], [1])
        self.assertEqual(res["skipped"], [2, 4])
        self.assertEqual(api.open_issues(hold.RED_LABEL), [])
        (d,) = api.dispatched()
        self.assertEqual(d["ref"], "task/t-1")
        self.assertEqual(d["inputs"]["pr"], "1")
        self.assertEqual(d["inputs"]["sha"], pr(1)["merge_commit_sha"])
        self.assertEqual(d["inputs"]["pr_branch"], "task/t-1")

    def test_green_also_restarts_prs_that_failed_while_red(self) -> None:
        api = self.red_world()
        api.prs[6] = pr(6)
        api.runs[30] = run(30, "task/t-6", status="completed", conclusion="failure",
                           sha=pr(6)["head"]["sha"], created_at="2026-12-18T05:15:00Z")
        res = hold.green(api, "fast", "c" * 40, sleep=NOOP)
        self.assertIn(6, res["started"])

    def test_pr_with_a_run_going_is_not_restarted(self) -> None:
        api = self.red_world()
        api.runs[31] = run(31, "task/t-1", sha=pr(1)["head"]["sha"], prs=[1])
        res = hold.green(api, "fast", "c" * 40, sleep=NOOP)
        self.assertNotIn(1, res["started"])
        self.assertIn(1, res["skipped"])

    def test_fast_pass_does_not_close_a_full_ci_hold(self) -> None:
        api = self.red_world("ci")
        self.assertIsNone(hold.green(api, "fast", "c" * 40, sleep=NOOP))
        self.assertEqual(len(api.open_issues(hold.RED_LABEL)), 1)
        self.assertIsNotNone(hold.green(api, "ci", "c" * 40, sleep=NOOP))

    def test_green_commit_without_the_red_one_closes_nothing(self) -> None:
        api = self.red_world()
        api.compare["c" * 40] = "behind"
        self.assertIsNone(hold.green(api, "fast", "c" * 40, sleep=NOOP))
        self.assertEqual(len(api.open_issues(hold.RED_LABEL)), 1)
        self.assertEqual(api.dispatched(), [])

    def test_green_with_no_hold_does_nothing(self) -> None:
        api = world()
        self.assertIsNone(hold.green(api, "fast", "c" * 40, sleep=NOOP))
        self.assertEqual(api.cancelled(), set())


class FullCiOnMainTest(unittest.TestCase):
    def test_first_failure_reruns_then_holds(self) -> None:
        api = world()
        api.runs[40] = run(40, "main", status="completed", event="push", conclusion="failure",
                           run_attempt=1, sha="a" * 40,
                           jobs=[{"id": 7, "name": "test (2)", "conclusion": "failure"}],
                           rerun_result={"run_attempt": 2, "conclusion": "failure", "status": "completed"})
        api.logs[7] = "ok\nFAIL: test_x\nAssertionError: nope\n"
        self.assertEqual(hold.ci_completed(api, 40, "2026-12-18T05:10:00Z", sleep=NOOP, poll=1), "red")
        self.assertIn(("POST", "actions/runs/40/rerun-failed-jobs", {}), api.calls)
        (issue,) = api.open_issues(hold.RED_LABEL)
        self.assertIn("test (2)", issue["body"])
        self.assertIn("AssertionError: nope", issue["body"])
        self.assertEqual(hold.read_state(issue)["source"], "ci")

    def test_rerun_that_passes_is_a_flake(self) -> None:
        api = world()
        api.runs[41] = run(41, "main", status="completed", event="push", conclusion="failure",
                           run_attempt=1, sha="a" * 40,
                           rerun_result={"run_attempt": 2, "conclusion": "success", "status": "completed"})
        self.assertEqual(hold.ci_completed(api, 41, "now", sleep=NOOP, poll=1), "flake")
        self.assertEqual(api.cancelled(), set())
        self.assertEqual(api.open_issues(hold.RED_LABEL), [])

    def test_pr_runs_are_ignored(self) -> None:
        api = world()
        api.runs[42] = run(42, "task/t-1", status="completed", conclusion="failure")
        self.assertEqual(hold.ci_completed(api, 42, "now", sleep=NOOP), "ignored")


class PriorityTest(unittest.TestCase):
    def test_priority_cancels_the_others_and_release_restarts_them(self) -> None:
        api = world()
        api.runs[50] = run(50, "task/t-2", prs=[2])
        hold.priority(api, 2, "2026-12-18T05:10:00Z")
        self.assertEqual(api.cancelled(), {10, 14})  # not its own runs, not the other priority PR
        (issue,) = api.open_issues(hold.HOLD_LABEL)
        self.assertEqual(hold.read_state(issue)["prs"], [1, 4])
        res = hold.release_priority(api, 2, sleep=NOOP)
        self.assertEqual(res["started"], [1, 4])
        self.assertEqual(api.open_issues(hold.HOLD_LABEL), [])

    def test_release_while_main_is_red_hands_over(self) -> None:
        api = world()
        hold.priority(api, 2, "2026-12-18T05:10:00Z")
        api.runs[60] = run(60, "task/t-2", prs=[2])
        hold.red(api, "fast", "a" * 40, "url", "boom", "2026-12-18T05:11:00Z")
        res = hold.release_priority(api, 2, sleep=NOOP)
        self.assertEqual(res["handed_over"], [1, 4])
        self.assertEqual(api.dispatched(), [])
        (red_issue,) = api.open_issues(hold.RED_LABEL)
        self.assertTrue({1, 4, 2} <= set(hold.read_state(red_issue)["prs"]))

    def test_release_without_a_hold_is_a_no_op(self) -> None:
        self.assertIsNone(hold.release_priority(world(), 9, sleep=NOOP))


class ExcerptTest(unittest.TestCase):
    def test_keeps_the_lines_around_the_last_error(self) -> None:
        text = "\n".join(f"2026-12-18T05:00:00.000Z line {i}" for i in range(200)) + "\nERROR: x\n"
        out = hold.excerpt(text)
        self.assertIn("ERROR: x", out)
        self.assertNotIn("2026-12-18T", out)
        self.assertLessEqual(len(out.splitlines()), hold.LOG_LINES)


class WorkflowTest(unittest.TestCase):
    def test_main_guard_triggers_and_permissions(self) -> None:
        text = (WF / "main-guard.yml").read_text()
        self.assertRegex(text, r"(?ms)^  push:\n    branches: \[main\]")
        self.assertRegex(text, r"(?ms)^  workflow_run:\n    workflows: \[ci\]\n    types: \[completed\]")
        self.assertIn("actions: write", text)
        self.assertIn("issues: write", text)
        self.assertIn("scripts/ci/main_guard_checks.sh", text)
        self.assertIn("ci_hold.py red --source fast", text)
        self.assertIn("ci_hold.py green --source fast", text)
        self.assertIn("ci_hold.py ci-completed", text)

    def test_fast_checks_are_docs_lint_and_python(self) -> None:
        text = (ROOT / "scripts" / "ci" / "main_guard_checks.sh").read_text()
        for cmd in ("make docs-check", "make lint", "scripts/ci/test_shard.py py"):
            self.assertIn(cmd, text)

    def test_priority_workflow_never_runs_pr_code(self) -> None:
        text = (WF / "ci-priority.yml").read_text()
        self.assertIn("pull_request_target:", text)
        self.assertIn("types: [labeled, unlabeled, closed]", text)
        self.assertNotIn("github.event.pull_request.head", text)
        self.assertNotIn("ref:", text)
        self.assertIn('scripts/ci/ci_hold.py "$cmd" --pr "$PR"', text)
        self.assertIn("cmd=priority", text)
        self.assertIn("cmd=release-priority", text)

    def test_every_ci_checkout_takes_the_restart_sha(self) -> None:
        text = (WF / "ci.yml").read_text()
        for name in ("pr", "sha", "pr_branch", "pr_title", "pr_labels"):
            self.assertRegex(text, rf"(?m)^      {name}:$")
        blocks = re.findall(r"(?m)^      - uses: actions/checkout@v4\n((?:        .*\n)*)", text)
        self.assertGreater(len(blocks), 10)
        for b in blocks:
            self.assertIn("ref: ${{ inputs.sha }}", b)

    def test_restart_runs_count_as_pr_runs(self) -> None:
        text = (WF / "ci.yml").read_text()
        self.assertIn("inputs.pr && 'pull_request' || github.event_name", text)
        self.assertIn("github.head_ref || inputs.pr_branch", text)

    def test_dispatch_payload_matches_ci_inputs(self) -> None:
        api = FakeApi()
        api.prs[1] = pr(1)
        hold.restart(api, [1], sleep=NOOP)
        (d,) = api.dispatched()
        text = (WF / "ci.yml").read_text()
        on = text.split("\njobs:\n", 1)[0]
        for key in d["inputs"]:
            self.assertRegex(on, rf"(?m)^      {key}:$")
        json.dumps(d)  # serialisable


if __name__ == "__main__":
    unittest.main()
