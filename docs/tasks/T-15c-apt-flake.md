# T-15c: fix the CI apt 403 flake

- Wave: M2 follow-up · Depends on: none · Milestone: M2
- Allowed protected paths: .github/workflows/

## Goal

CI jobs fail when `apt-get update` gets an HTTP 403. Seen on the Ubuntu
26.04 runner image (20261129.15): `packages.microsoft.com/ubuntu/26.04/prod`
answers `InRelease 403 Forbidden`, so `apt-get update` exits 100 in the
"Install xvfb and Mesa" step (run 50038195560, job `check-local (smoke)`)
and in `make test` (run 50038224500, job `test`, the Makefile's Xvfb
install). We never install anything from that repo.

## Files

- `scripts/ci/apt-install.sh` (new): the only way CI calls apt.
  - `apt-get update` with `-o Acquire::Retries=3`, 3 tries with backoff.
  - On a 403 from a third-party source (not the Ubuntu archive), on CI only,
    that source is switched off for the rest of the job (we install only
    Ubuntu packages). On a repeated 403 from the Ubuntu mirror, it switches
    to a fallback mirror (`http://archive.ubuntu.com/ubuntu`).
  - Fails with a clear message naming the packages and the mirror.
  - `.deb` cache: downloads into `~/.cache/buildparty/apt` (kept by
    `actions/cache`); a later run with the same image version and package
    list installs the cached files offline with `dpkg -i`, no network.
  - `--cache-key` prints the cache key; `--update-only` runs only the
    hardened update (before `playwright install --with-deps`, which runs its
    own `apt-get update`).
- `scripts/ci/display-packages.txt` (new): xvfb and Mesa package list.
- `.github/workflows/ci.yml`, `studio.yml`, `harness-live.yml`,
  `preview.yml`: use the wrapper plus the `.deb` cache; no direct `apt-get`.
- `Makefile`: the Xvfb fallback installs and `playwright --with-deps` go
  through the wrapper.
- `tests/test_apt_install.py` (new).
- `tests/test_ci_followups.py`: its "job uses Godot" heuristic (any
  `scripts/ci/` path) skips `scripts/ci/apt-install.sh`, which installs apt
  packages, not Godot. No job that was checked before stops being checked.

## Acceptance checks (each becomes a test or CI step, written first)

- No workflow or Makefile line calls `apt-get` directly (test).
- A 403 on the first try still succeeds on retry (test with a stub apt-get;
  plus a throwaway CI commit, reverted, described in the PR).
- A repeated 403 from a third-party source switches it off; a repeated 403
  from the Ubuntu mirror switches to the fallback mirror (tests).
- Every try failing exits non-zero and names the packages and the mirror
  (test).
- A cache hit installs offline with no apt-get call (test), and the cache
  hits on the second CI run (CI log: "cache hit").
- `ci` green; the required check keeps its name; no job tests less.

## Out of scope

- `Dockerfile` apt use (image build, not the runner).
- T-22's files (server/gamehost, /play proxy, party world wiring).
