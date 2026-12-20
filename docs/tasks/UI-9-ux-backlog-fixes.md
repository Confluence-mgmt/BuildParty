# UI-9: fix the UX backlog's high and medium rows

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-9. Allowed protected paths: none.
Rules: the M6 brief README "Rules for every UI task" and the hybrid UI spec v1.
After UI-7. Fake models only, $0.

## Do

Fix rows 1 to 6 of [docs/ux-backlog.md](../ux-backlog.md) (found by the UI-7 journey):

1. **High.** A Publish entry point in the party once the game is built (host only).
2. Open (unclaimed) lanes read as open with one tap to claim, not "Director's buddy".
3. The cookie notice stays off the full-bleed world on phones.
4. Leaving the world clears its toast.
5. The sticky "Talk to <buddy>" button stays off the Board while a vote is open.
6. The host's phase buttons ("Start ideate", "Plan approved") are hidden in Play.

## Done when

- The UI-7 journey (`app/web/tests/e2e/journey.spec.ts`) checks each fix, and
  fails on the UI before it.
- `ci` is green. Before/after screenshots in the PR. Docs updated; the backlog
  marks rows 1 to 6 fixed.
