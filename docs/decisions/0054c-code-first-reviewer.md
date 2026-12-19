# 0054c: code decides first, the reviewer judges per criterion

Status: accepted (T-54c, orchestrator call, reversible). Thresholds are
provisional until calibrated on T-54's stored bundles (part 2).

## What we chose

- **Order.** Hard facts in code (errors, blank frames, demo expectations,
  T-47's mutant and hands-off replays, missing mapped evidence, gross
  palette departure) run first. Any must failure rejects with no model call.
  Only then does the Opus reviewer run.
- **Tiers.** Every check is must or should. A missed should is a note, so
  close shades, another font face of the right class, or a nice-to-have
  never cost a whole attempt.
- **Palette by CIEDE2000.** Share-weighted mean distance of the dominant
  colours to the nearest style bible colour: under 12 on palette, 12 to 30
  a note, over 30 a must failure. We do not ask the model to compare hex
  codes.
- **Fonts by class.** pixel, serif, sans, monospace, handwritten, from the
  style bible's words; a mismatch is a note.
- **Evidence-tied answers.** The reviewer cites evidence ids per criterion;
  code drops claims without valid ids and fails closed on missing verdicts.
- **Look score 0 to 1**, a reject only under 0.25 or when marked gross.
- **Output stays a harness `Verdict`**, so the harness, merge queue and
  `verdictPasses` need no change; one call site in `pipeline.ts` (part 2).
- **Opt-in until calibrated (part 2; superseded Dec 19, see below).** `BP_REVIEWER=code-first` turns it
  on in live runs; the default stays the classic reviewer until T-54's
  re-judge shows precision and recall of at least 0.85, so the baseline
  sweep is not mixed with an uncalibrated reviewer. Every gate run stores
  an unlabelled evidence bundle either way.
- **Default since Dec 19 (coordinator, T-95 follow-up).** Unset now means
  code-first; `BP_REVIEWER=classic` opts out. The re-judge calibration
  never ran (paused Dec 18), but two measurements replaced it: T-95's set
  (code-first precision 100% / recall 40%, classic 80% / 27%, run
  50447009851) and T-94's live runs, where the classic reviewer rejected
  correct first versions 3 times. Thresholds stay provisional.

## Why

Batch 6 accepted 1 of 16 tasks; several rejections were the reviewer
checking exact palette colours and a pixel font face, and the reviewer was
asked to judge facts code can measure. Research R5
(/mnt/project-files/research/worker-reliability.md) and RS-3. Sources are
listed in docs/features/gates.md "Borrowed from".

## Alternatives

- Keep a pass/fail look verdict from the model: rejected, it is the
  over-strict behaviour we are fixing.
- RGB distance (T-07's `PaletteReviewer`): not perceptual; dark blues and
  greys measure far apart while bright hues measure close.
- Drop the palette check: loses the neon-pink guard Mike asked for in T-07.

## Mechanisms with no cited source (one line each)

- **Must/should tiers:** a plain rubric convention from our own research
  (RS-3); it stops nice-to-haves from costing a whole worker attempt.
- **Fonts by class:** a face can't be measured from pixels and batch 6
  rejected right-class fonts; the class is what a player notices.
- **Look score 0 to 1 with a 0.25 floor and a 0.5 note:** turns the old
  pass/fail look into a soft signal; the floor keeps only gross misses as
  rejects. Values are provisional until calibration.
- **Fail closed on a missing criterion verdict or an unreadable frame:** a
  gate that can't see the evidence must not pass the change.
- **Dominant colours from 4-bit buckets covering 90% of the frame:** the
  simplest histogram method, no dependencies; small accents don't count.
- **Blank when one bucket covers 99.5% or under 2 colours, failing past
  half the frames:** tolerates a fade or loading frame, catches a dead
  render.
