#!/usr/bin/env python3
"""T-15i: hold PR CI while main is red or a priority PR needs the runners.

  ci_hold.py red --source fast --sha SHA [--run-url URL] [--log FILE]
  ci_hold.py green --source fast --sha SHA
  ci_hold.py ci-completed --run-id ID        # a ci run on main finished
  ci_hold.py priority --pr N                 # label `priority` added
  ci_hold.py release-priority --pr N         # priority PR merged/closed/unlabelled
  ci_hold.py restart --pr N [--pr M ...]     # fresh ci run on these PRs

A hold cancels every queued or running `ci` run of an open PR (never a run
on main, never a PR labelled `priority`) and records the PRs in one GitHub
issue (label `main-red` or `ci-priority`; state in a hidden JSON comment).
Releasing it closes the issue and dispatches `ci` on each recorded PR with
its fresh merge commit (ci.yml inputs `pr` and `sha`): a plain re-run would
test the old merge commit, the one with the red main in it.

Talks to the REST API with $GITHUB_TOKEN (or $GH_TOKEN, or `gh auth token`).
Docs: the CI feature page, section "Main guard and priority".
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

CI_WORKFLOW = "ci.yml"
PRIORITY_LABEL = "priority"
RED_LABEL = "main-red"
HOLD_LABEL = "ci-priority"
ACTIVE = ("queued", "in_progress", "waiting", "pending", "requested")
STATE_RE = re.compile(r"<!-- ci-hold: (\{.*?\}) -->", re.S)
LOG_LINES = 40
LABEL_COLORS = {RED_LABEL: "b60205", HOLD_LABEL: "fbca04", PRIORITY_LABEL: "d93f0b"}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:  # noqa: D401
        return None


class Api:
    """Minimal GitHub REST client (stdlib only)."""

    def __init__(self, repo: str, token: str, base: str = "https://api.github.com") -> None:
        self.repo, self.token, self.base = repo, token, base.rstrip("/")

    def _req(self, method: str, path: str, body: Any = None) -> urllib.request.Request:
        url = path if path.startswith("http") else f"{self.base}/repos/{self.repo}"
        if path and not path.startswith("http"):
            url += "/" + path.lstrip("/")
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Authorization", f"Bearer {self.token}")
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("X-GitHub-Api-Version", "2022-11-28")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        return req

    def call(self, method: str, path: str, body: Any = None) -> Any:
        try:
            with urllib.request.urlopen(self._req(method, path, body), timeout=30) as r:
                raw = r.read()
        except urllib.error.HTTPError as e:
            raise ApiError(e.code, f"{method} {path}: {e.code} {e.read()[:300]!r}") from None
        return json.loads(raw) if raw.strip() else None

    def get(self, path: str) -> Any:
        return self.call("GET", path)

    def post(self, path: str, body: Any = None) -> Any:
        return self.call("POST", path, body if body is not None else {})

    def patch(self, path: str, body: Any) -> Any:
        return self.call("PATCH", path, body)

    def text(self, path: str) -> str:
        """GET a log: GitHub answers 302 to blob storage, which must not see our token."""
        opener = urllib.request.build_opener(_NoRedirect)
        try:
            with opener.open(self._req("GET", path), timeout=30) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location") if e.code in (301, 302, 303, 307) else None
            if not loc:
                raise ApiError(e.code, f"GET {path}: {e.code}") from None
        with urllib.request.urlopen(loc, timeout=60) as r:
            return r.read().decode("utf-8", "replace")


class ApiError(Exception):
    def __init__(self, code: int, msg: str) -> None:
        super().__init__(msg)
        self.code = code


def log(msg: str) -> None:
    print(msg, flush=True)


# ---------------------------------------------------------------- state ----

def read_state(issue: dict | None) -> dict:
    if not issue:
        return {}
    m = STATE_RE.search(issue.get("body") or "")
    return json.loads(m.group(1)) if m else {}


def render_body(state: dict, human: str) -> str:
    return f"{human.rstrip()}\n\n<!-- ci-hold: {json.dumps(state, sort_keys=True)} -->\n"


def open_issue(api: Api, label: str, match: str | None = None) -> dict | None:
    issues = api.get(f"issues?labels={label}&state=open&per_page=100") or []
    issues = [i for i in issues if "pull_request" not in i]
    if match is not None:
        issues = [i for i in issues if read_state(i).get("key") == match]
    issues.sort(key=lambda i: i["number"])
    return issues[0] if issues else None


def ensure_label(api: Api, name: str) -> None:
    try:
        api.get(f"labels/{name}")
    except ApiError as e:
        if e.code != 404:
            raise
        try:
            api.post("labels", {"name": name, "color": LABEL_COLORS.get(name, "ededed")})
        except ApiError as e2:
            if e2.code != 422:  # created meanwhile
                raise


def save_issue(api: Api, issue: dict | None, label: str, title: str, state: dict, human: str) -> dict:
    body = render_body(state, human)
    if issue:
        return api.patch(f"issues/{issue['number']}", {"body": body, "title": title})
    ensure_label(api, label)
    return api.post("issues", {"title": title, "body": body, "labels": [label]})


def close_issue(api: Api, issue: dict, comment: str) -> None:
    api.post(f"issues/{issue['number']}/comments", {"body": comment})
    api.patch(f"issues/{issue['number']}", {"state": "closed", "state_reason": "completed"})


# ----------------------------------------------------------------- runs ----

def open_prs(api: Api) -> list[dict]:
    prs: list[dict] = []
    page = 1
    while True:
        batch = api.get(f"pulls?state=open&per_page=100&page={page}") or []
        prs += batch
        if len(batch) < 100:
            return prs
        page += 1


def labels_of(pr: dict) -> set[str]:
    return {lb["name"] for lb in pr.get("labels") or []}


def active_ci_runs(api: Api) -> list[dict]:
    runs: dict[int, dict] = {}
    for status in ACTIVE:
        data = api.get(f"actions/workflows/{CI_WORKFLOW}/runs?status={status}&per_page=100") or {}
        for run in data.get("workflow_runs", []):
            runs[run["id"]] = run
    return sorted(runs.values(), key=lambda r: r["id"])


def pr_of_run(run: dict, by_branch: dict[str, dict], by_number: dict[int, dict]) -> dict | None:
    for ref in run.get("pull_requests") or []:
        if ref.get("number") in by_number:
            return by_number[ref["number"]]
    return by_branch.get(run.get("head_branch") or "")


def cancel_pr_runs(api: Api, keep: set[int]) -> list[int]:
    """Cancel every active ci run of an open PR not in `keep` and not labelled
    `priority`. Runs on main or on a branch with no open PR are left alone.
    Returns the PR numbers whose run was cancelled."""
    prs = open_prs(api)
    by_number = {p["number"]: p for p in prs}
    by_branch = {p["head"]["ref"]: p for p in prs}
    default = (api.get("") or {}).get("default_branch", "main")
    cancelled: set[int] = set()
    for run in active_ci_runs(api):
        if run.get("event") == "push" or run.get("head_branch") == default:
            continue
        pr = pr_of_run(run, by_branch, by_number)
        if pr is None or pr["number"] in keep or PRIORITY_LABEL in labels_of(pr):
            continue
        try:
            api.post(f"actions/runs/{run['id']}/cancel")
            log(f"cancelled ci run {run['id']} of PR #{pr['number']}")
            cancelled.add(pr["number"])
        except ApiError as e:
            if e.code != 409:  # 409: the run finished meanwhile
                raise
    return sorted(cancelled)


def failed_since(api: Api, since: str) -> list[int]:
    """Open PRs whose latest ci run on their head failed at or after `since`."""
    out = []
    for pr in open_prs(api):
        data = api.get(f"actions/workflows/{CI_WORKFLOW}/runs?head_sha={pr['head']['sha']}&per_page=1") or {}
        runs = data.get("workflow_runs") or []
        if runs and runs[0].get("conclusion") == "failure" and runs[0].get("created_at", "") >= since:
            out.append(pr["number"])
    return out


def restart(api: Api, numbers: list[int], sleep: Any = time.sleep, tries: int = 10) -> dict[str, list[int]]:
    """Dispatch a fresh ci run on each open same-repo PR, on its current merge
    commit with main. Returns {"started": [...], "skipped": [...]}."""
    result: dict[str, list[int]] = {"started": [], "skipped": []}
    default = (api.get("") or {}).get("default_branch", "main")
    main_sha = api.get(f"branches/{default}")["commit"]["sha"]
    for n in sorted(set(numbers)):
        pr = api.get(f"pulls/{n}")
        why = None
        if pr.get("state") != "open":
            why = "closed"
        elif (pr["head"].get("repo") or {}).get("full_name") != api.repo:
            why = "fork PR: re-run by hand after review"
        else:
            data = api.get(f"actions/workflows/{CI_WORKFLOW}/runs?head_sha={pr['head']['sha']}&per_page=20") or {}
            if any(r.get("status") in ACTIVE for r in data.get("workflow_runs") or []):
                why = "already has a ci run going"
        merge_sha = None
        for _ in range(tries if why is None else 0):
            if pr.get("mergeable") is False:
                why = "conflicts with main: merge main to restart"
                break
            if pr.get("mergeable") and pr.get("merge_commit_sha"):
                parents = api.get(f"commits/{pr['merge_commit_sha']}").get("parents") or []
                if parents and parents[0]["sha"] == main_sha:
                    merge_sha = pr["merge_commit_sha"]
                    break
            sleep(3)  # GitHub recomputes the test merge commit after main moves
            pr = api.get(f"pulls/{n}")
        if why is None and merge_sha is None:
            why = "merge commit not ready: re-run by hand"
        if why:
            log(f"PR #{n}: not restarted ({why})")
            result["skipped"].append(n)
            continue
        api.post(f"actions/workflows/{CI_WORKFLOW}/dispatches", {
            "ref": pr["head"]["ref"],
            "inputs": {
                "pr": str(n),
                "sha": merge_sha,
                "pr_branch": pr["head"]["ref"],
                "pr_title": pr.get("title") or "",
                "pr_labels": ",".join(sorted(labels_of(pr))),
            },
        })
        log(f"PR #{n}: ci restarted on {merge_sha[:7]}")
        result["started"].append(n)
    return result


# ------------------------------------------------------------ main red -----

def excerpt(text: str, lines: int = LOG_LINES) -> str:
    rows = [re.sub(r"^\d{4}-\d\d-\d\dT[\d:.]+Z ", "", ln) for ln in text.splitlines()]
    hits = [i for i, ln in enumerate(rows) if re.search(r"(?i)\b(error|fail(ed|ure)?|traceback)\b", ln)]
    end = (hits[-1] + 5) if hits else len(rows)
    return "\n".join(rows[max(0, end - lines):end]).replace("```", "'''")


def failed_jobs(api: Api, run_id: int) -> list[dict]:
    data = api.get(f"actions/runs/{run_id}/jobs?filter=latest&per_page=100") or {}
    return [j for j in data.get("jobs", []) if j.get("conclusion") == "failure"]


def red(api: Api, source: str, sha: str, run_url: str, log_text: str, now: str) -> dict:
    issue = open_issue(api, RED_LABEL)
    state = read_state(issue) or {"key": "main", "red_since": now, "red_sha": sha, "prs": []}
    state["source"] = "ci" if "ci" in (state.get("source"), source) else source
    state["last_red_sha"] = sha
    state["prs"] = sorted(set(state.get("prs", [])) | set(cancel_pr_runs(api, keep=set())))
    human = (
        f"**main is red** since {state['red_since']} (first red commit {state['red_sha'][:7]}).\n\n"
        f"Latest red: {sha[:7]}, {source} checks: {run_url}\n\n"
        f"Every open PR's `ci` run was cancelled so the fix PR gets all runners; "
        f"{len(state['prs'])} PR(s) restart by themselves when main is green: "
        f"{', '.join('#%d' % n for n in state['prs']) or 'none'}.\n\n"
        f"Fix PRs: add the `{PRIORITY_LABEL}` label. Runbook: \"Main guard and priority\" in the CI feature page.\n\n"
        f"```\n{log_text.strip()[-6000:]}\n```"
    )
    return save_issue(api, issue, RED_LABEL, "main is red: CI on open PRs is held", state, human)


def contains(api: Api, ancestor: str, sha: str) -> bool:
    if ancestor == sha:
        return True
    try:
        status = api.get(f"compare/{ancestor}...{sha}").get("status")
    except ApiError:
        return False
    return status in ("ahead", "identical")


def green(api: Api, source: str, sha: str, sleep: Any = time.sleep) -> dict | None:
    issue = open_issue(api, RED_LABEL)
    if not issue:
        log("main is green; no hold open")
        return None
    state = read_state(issue)
    if state.get("source") == "ci" and source != "ci":
        log("fast checks pass, but the hold came from a full ci failure: wait for a green ci on main")
        return None
    if not contains(api, state.get("last_red_sha", state.get("red_sha", "")), sha):
        log(f"{sha[:7]} does not contain the red commit; hold stays")
        return None
    prs = sorted(set(state.get("prs", [])) | set(failed_since(api, state.get("red_since", ""))))
    result = restart(api, prs, sleep=sleep)
    close_issue(api, issue, (
        f"main is green again at {sha[:7]} ({source} checks). "
        f"Restarted ci on: {', '.join('#%d' % n for n in result['started']) or 'none'}. "
        f"Not restarted: {', '.join('#%d' % n for n in result['skipped']) or 'none'} "
        "(see the workflow log; push or re-run those by hand)."))
    return result


def ci_completed(api: Api, run_id: int, now: str, sleep: Any = time.sleep,
                 poll: int = 60, wait_minutes: int = 45) -> str:
    """A ci run finished. On main: green releases, a first failure re-runs the
    failed jobs once and waits for them, a second failure holds."""
    run = api.get(f"actions/runs/{run_id}")
    default = (api.get("") or {}).get("default_branch", "main")
    if run.get("event") != "push" or run.get("head_branch") != default:
        return "ignored"
    if run.get("conclusion") == "success":
        green(api, "ci", run["head_sha"], sleep=sleep)
        return "green"
    if run.get("conclusion") != "failure":
        return "ignored"
    if int(run.get("run_attempt", 1)) == 1:
        log("ci failed on main: re-running the failed jobs once to rule out a flake")
        api.post(f"actions/runs/{run_id}/rerun-failed-jobs")
        for _ in range(wait_minutes * 60 // poll):
            sleep(poll)
            run = api.get(f"actions/runs/{run_id}")
            if run.get("status") == "completed" and int(run.get("run_attempt", 1)) > 1:
                break
        else:
            log("re-run did not finish in time; holding as red")
        if run.get("conclusion") == "success" and int(run.get("run_attempt", 1)) > 1:
            log("re-run passed: a flake, not a red main")
            green(api, "ci", run["head_sha"], sleep=sleep)
            return "flake"
    parts = []
    for job in failed_jobs(api, run_id)[:3]:
        try:
            parts.append(f"--- {job['name']} ---\n" + excerpt(api.text(f"actions/jobs/{job['id']}/logs")))
        except ApiError:
            parts.append(f"--- {job['name']} --- (log not readable)")
    red(api, "ci", run["head_sha"], run.get("html_url", ""), "\n".join(parts) or "(no failed job found)", now)
    return "red"


# ------------------------------------------------------------- priority ----

def priority(api: Api, pr: int, now: str) -> dict:
    key = f"pr-{pr}"
    issue = open_issue(api, HOLD_LABEL, match=key)
    state = read_state(issue) or {"key": key, "pr": pr, "since": now, "prs": []}
    state["prs"] = sorted(set(state["prs"]) | set(cancel_pr_runs(api, keep={pr})))
    human = (
        f"PR #{pr} has the `{PRIORITY_LABEL}` label, so every other PR's `ci` run was cancelled "
        f"to give it all runners. These restart when #{pr} merges, closes or loses the label: "
        f"{', '.join('#%d' % n for n in state['prs']) or 'none'}.")
    return save_issue(api, issue, HOLD_LABEL, f"CI held for priority PR #{pr}", state, human)


def release_priority(api: Api, pr: int, sleep: Any = time.sleep) -> dict | None:
    issue = open_issue(api, HOLD_LABEL, match=f"pr-{pr}")
    if not issue:
        return None
    prs = [n for n in read_state(issue).get("prs", []) if n != pr]
    red_issue = open_issue(api, RED_LABEL)
    if red_issue:
        # Main is still red: restarting now would test against red main.
        # Hand the PRs to the main-red hold; they restart when main is green.
        st = read_state(red_issue)
        st["prs"] = sorted(set(st.get("prs", [])) | set(prs))
        api.patch(f"issues/{red_issue['number']}", {"body": STATE_RE.sub(
            f"<!-- ci-hold: {json.dumps(st, sort_keys=True)} -->", red_issue["body"])})
        close_issue(api, issue, f"Priority PR #{pr} done. main is still red, so the held PRs "
                                f"restart with the main-red hold (#{red_issue['number']}).")
        return {"started": [], "skipped": [], "handed_over": prs}
    result = restart(api, prs, sleep=sleep)
    close_issue(api, issue, (
        f"Priority PR #{pr} done. Restarted ci on: "
        f"{', '.join('#%d' % n for n in result['started']) or 'none'}. Not restarted: "
        f"{', '.join('#%d' % n for n in result['skipped']) or 'none'}."))
    return result


# ------------------------------------------------------------------ cli ----

def make_api() -> Api:
    repo = os.environ.get("GITHUB_REPOSITORY", "Confluence-mgmt/BuildParty")
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if not token:
        token = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True).stdout.strip()
    if not token:
        raise SystemExit("no GITHUB_TOKEN, GH_TOKEN or gh auth token")
    return Api(repo, token, os.environ.get("GITHUB_API_URL", "https://api.github.com"))


def utcnow() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("red")
    r.add_argument("--source", choices=["fast", "ci"], required=True)
    r.add_argument("--sha", required=True)
    r.add_argument("--run-url", default="")
    r.add_argument("--log", default="")
    g = sub.add_parser("green")
    g.add_argument("--source", choices=["fast", "ci"], required=True)
    g.add_argument("--sha", required=True)
    c = sub.add_parser("ci-completed")
    c.add_argument("--run-id", type=int, required=True)
    for name in ("priority", "release-priority"):
        sub.add_parser(name).add_argument("--pr", type=int, required=True)
    s = sub.add_parser("restart")
    s.add_argument("--pr", type=int, action="append", required=True)
    a = p.parse_args(argv)
    api = make_api()
    if a.cmd == "red":
        text = Path(a.log).read_text(errors="replace") if a.log and Path(a.log).exists() else ""
        issue = red(api, a.source, a.sha, a.run_url, excerpt(text), utcnow())
        log(f"main-red issue: {issue.get('html_url')}")
    elif a.cmd == "green":
        green(api, a.source, a.sha)
    elif a.cmd == "ci-completed":
        log(ci_completed(api, a.run_id, utcnow()))
    elif a.cmd == "priority":
        log(f"hold issue: {priority(api, a.pr, utcnow()).get('html_url')}")
    elif a.cmd == "release-priority":
        log(json.dumps(release_priority(api, a.pr)))
    elif a.cmd == "restart":
        log(json.dumps(restart(api, a.pr)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
