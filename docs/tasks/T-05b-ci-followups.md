# T-05b: Live harness workflow, Godot cache and checksum pins

- Wave: 3 · Depends on: T-02, T-05 · Milestone: M0
- Allowed protected paths: .github/workflows/

## Goal

Activate the live harness test drafted by T-05 as a real workflow, and close
the CI follow-ups left by T-02 and T-03: a Godot download cache in every
workflow that downloads Godot, and SHA-256 pins for the Godot and GUT
downloads. Small; runs in parallel with T-06 and T-07, so it touches only CI
and docs files (not `app/flow/`, not the gate code in `server/harness/`).

## Files

- `.github/workflows/harness-live.yml`: moved from
  `server/harness/ci/harness-live.yml`, unchanged except paths and triggers.
  Trigger: `workflow_dispatch` only. (The brief also asked for pushes to
  `main` touching `server/harness/`; dropped because a run can cost about $20
  and the key has no monthly cap.) Not a required check; skips with a notice when the
  `ANTHROPIC_API_KEY` secret is absent. The old copy becomes a pointer.
- `.github/workflows/ci.yml`, `.github/workflows/preview.yml`: Godot editor
  and Web export template caches keyed by the pinned version in every job
  that downloads Godot (including `test`, which had none), plus the small
  T-02 hardening fixes listed in `docs/PROGRESS.md`.
- `scripts/ci/install-godot.sh`, `scripts/ci/install-gut.sh`, new
  `scripts/ci/checksums.sha256`: verify SHA-256 of every download and fail on
  mismatch.
- `.claude/hooks/guard.py`: find the task file for a lettered task id
  (`T-05b`) exactly, so it does not read `T-05`'s permissions.
- `docs/PROGRESS.md`: T-05b done; the harness host-socket gap logged as a
  tracked item for T-07 or a later security task (not fixed here).

## Acceptance checks (each becomes a test or CI step, written first)

- `ci` is green. Godot steps show a cache hit on the second run.
- A tampered checksum fails (shown in the PR with a throwaway commit, then
  reverted).
- `harness-live.yml` appears in Actions and skips cleanly without the key.
- `docs/PROGRESS.md` updated; T-05b done.

## Out of scope

Fixing the sandbox host-socket gap; running the live test with a real key
(needs Mike's `ANTHROPIC_API_KEY` secret); T-04b deploy proof.
