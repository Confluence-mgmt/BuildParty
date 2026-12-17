# T-54c: "code decides" reviewer, calibrated on eval data

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-54c. Allowed protected paths: none.
Start NOW. Build the verdict logic and fixtures dry now. Calibration (step 3) runs once T-54's bundles exist. You own only the verdict and rubric files under server/harness/gates/. If T-34 is still open, keep your changes in new files (for example gates/verdict.ts and gates/rubric.ts) and wire them in with one call site after rebasing on T-34. This also covers the art-and-roles research item RS-3 (must and should tiers).
Research: /mnt/project-files/research/worker-reliability.md, section R5.

Files you own:
- the gate verdict logic and the reviewer prompt in server/harness/gates/
- a color-distance helper
- docs/features/gates.md

## Do
1. **Code decides hard facts.** These come before the model:
   - demo expectations;
   - the mutant and hands-off checks (T-47);
   - error lines;
   - the blank-frame check;
   - palette distance: the average CIEDE2000 distance of the frame's dominant colours to the style bible palette, below a threshold, instead of exact colours;
   - font checks become tolerant or are dropped.
2. **Rubric tiers** (RS-3). Every check is marked must or should. Style is compared with tolerance: palette delta-E, and fonts by class (for example "pixel font"), not exact face. A missed should is a note, not a reject. Calibrate on the batch 6 rejections: for each one, list whether a person would agree.
3. **The reviewer (Opus) judges only what code can't.** For each criterion, does the mapped evidence actually show it? It returns a verdict per criterion tied to the evidence ids. The look becomes a score (0 to 1), with a hard floor only for gross violations, such as the neon-pink-against-a-muted-bible case, not a pass or fail on the exact palette.
4. **Calibrate.** Use `make reviewer-rejudge` (T-54) on the stored bundles. Tune the prompt and thresholds until precision and recall against the hidden verifiers are both at or above about 0.85. Record each calibration round in docs/worker-eval-results.md. Re-judging costs about $0.10 per task, so keep calibration under about $15 in total.

## Tests (dry)
- Palette distance: near colours pass, and a gross violation fails.
- Per-criterion verdicts map to evidence ids.
- A hard-fact failure short-circuits before the reviewer runs.
- A fixture set of stored bundles with known labels gives the expected verdicts (mocked reviewer).

## Done when
- `ci` is green. Calibrated precision and recall are recorded.
- docs/features/gates.md is updated. PROGRESS.md marks T-54c done.

## Notes from the worker

- The gates live in `server/gates/` (not `server/harness/gates/`). New files:
  `server/gates/src/color.ts`, `rubric.ts`, `verdict.ts`, the prompt in
  `server/gates/agents/judge/AGENT.md`, tests in `server/gates/tests/`.
- Part 1 (this PR): modules, prompt, dry tests, docs. Not wired, so the
  live gates behave as before.
- Part 2 (follow-up PR, same task): the one call site in
  `server/gates/src/pipeline.ts` after T-34 merges, then calibration on
  T-54's stored bundles with `make reviewer-rejudge`.
- Batch 6 per-task reviewer verdicts live only in the studio-run artifacts;
  this sandbox can't download them (blob host blocked). The calibration
  list in docs/worker-eval-results.md is filled from T-54's bundles.

## Out of scope

- The mutant and hands-off replays themselves (T-47 item 9). The verdict
  takes their results as hard facts when present.
