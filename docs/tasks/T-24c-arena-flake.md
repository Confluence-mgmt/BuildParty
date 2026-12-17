# T-24c: fix the flaky arena save test, and harden call-out tests

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-24c. Allowed protected paths: none.
Urgent and tiny: this flake turns every PR red on main. Start now.

Files you may touch:

- kits.test.ts, and the arena kit's test hooks only;
- the call-out router (router.ts, T-21) and its tests.

Files you must not touch:

- server/livereload/ and games/_shared/reload/ (T-20, PR 43 is still open);
- server/mergequeue/ and the harness merge step (T-23).

## Do

1. **Flaky arena save test.** kits.test.ts:189 fails with "m-sam-a sees m-sam-b's xp as saved, 1 !== 0". The cause: the restored arena keeps playing, unseeded enemies spawn, and saws kill them, so xp rises before the first view. Make the test deterministic in one of these ways:
   - freeze the restored arena until the assertion (a test-only pause flag);
   - disable spawning in the test;
   - compare against the load report instead of the live state.
   Don't loosen the assertion. Run the test 20 times in a loop in the PR and show 20 of 20 passing.
2. **Promote two throwaway call-out checks to real tests:**
   - party B's member token and host token posting a call-out to party A both get 403;
   - a 1.6 MB body with a valid token gets 413.
3. **Reject bad screenshots.** In router.ts:196-201, a screenshot that isn't a real image is silently dropped and the call-out is still accepted. Instead, reject it with 400 and a clear error: check the magic bytes and decode the header (PNG or JPEG/WebP only). Add a test.

## Done when

- `ci` is green on main again, with the arena loop showing 20 of 20 passing in the PR.
- The three call-out tests exist and pass.
- PROGRESS.md marks T-24c done.
