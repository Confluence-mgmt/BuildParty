# T-43: onboarding and first-run polish

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-43. Allowed protected paths: none.
Wave 2. Runs in parallel with T-35 and T-41.

Files you own: app/web: the landing page, onboarding, empty states, error pages, the share sheet, and the PWA manifest. Don't touch server code beyond one share-text endpoint if needed.

## Do

1. Landing page: what it is in one line ("Make games with your friends and your AI buddies"), a "Start a party" button that takes 2 taps to reach a lobby, a "Browse games" link to the gallery, and 3 short examples from the gallery.
2. First-run in the lobby:
   - the buddy greets and explains the three steps (ideate, realize, implement) in two sentences;
   - a 3-card skippable tour;
   - an invite share sheet (copy link, plus Discord-ready text with the game pitch);
   - a QR code for joining from a phone.
3. Empty states for my games, an empty gallery filter, a Board with no pitches yet, and a lone host ("invite friends or go solo").
4. Error pages: 404, expired invite, party full, game hidden, server busy. Each one is friendly and has one next step.
5. PWA manifest and icons, so the app can be added to the home screen on phones (no offline mode).
6. Playwright at phone and desktop sizes: a new visitor goes from the landing page to a lobby with an invite link in 2 taps. Error pages render.

## Done when

- `ci` is green. The PR shows phone screenshots of each new screen.
- PROGRESS.md marks T-43 done.

## Fold-ins agreed by the orchestrator

The orchestrator's hand-off for T-43 allowed two known UX follow-ups if they
fit these files:

- T-31b follow-up 2: the gallery's "turn on teen or mature games" gate, with
  the guest toggle sending `confirm: true`. Done.
- T-32c follow-up 1: show the global "not attributed" spend bucket. Not done:
  it needs a server read route, outside this task's files.
