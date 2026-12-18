# UI-2: invite, lobby, buddy chat

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-2. Allowed protected paths: none.
Rules: follow the M6 brief README "Rules for every UI task" and the hybrid UI spec v1.
Wave 2, after UI-1. Runs in parallel with UI-3, UI-5 and UI-6.

Files you own:

- the lobby and invite screens (ShareSheet, PartyPanel, the join page)
- ChatPanel and its subcomponents
- the room-code endpoint, if one is needed (server/app, an additive route only)

## Do (spec section 4, rows 2 and 3)

1. **Room code.** Generate a short code per party, 4 letters from a safe word
   list without offensive words, unique while the party is active. It maps to
   the party invite.
   - Show it as a 64 px RoomCode with a QR code and a Copy link button.
   - Add a join-by-code field on the landing page and the join page.
   - Codes are rate-limited (T-41) and are not a credential by themselves:
     joining still creates a member via the invite flow.
2. **Seats.** Seats 1 to 6 appear as circles in seat colours, with empty dashed
   "Invite" slots. The name field has a dice button that generates a fun name.
   The host button reads "Everyone's in, start", or "Play solo?" when the host
   is alone.
3. **Buddy chat.**
   - Bubbles have an edge in the owner's colour.
   - Buddy questions end with 2 to 4 quick-reply chips plus "Say it my way".
     The chip options come from the buddy's structured output: add an optional
     choices field to buddy-say, as an additive protocol change.
   - A mini StickyCard preview appears with "Posted to Board".
   - The dock header shows the buddy's name and a mood dot, with "needs you"
     questions pinned.

## Done when

- `ci` is green.
- Playwright: join by room code on a phone, and pick a quick-reply chip that
  posts a card.
- Screenshots of every state are in the PR. docs/progress/UI-2.md marks UI-2
  done.

## Rules for every UI task (from the M6 README)

- Playwright screenshots at 390x844 and 1440x900 for each screen touched,
  before and after side by side in the PR.
- No horizontal scroll at 360 px. Taps at least 48 px. Contrast at least 4.5:1
  (axe in e2e). prefers-reduced-motion respected.
- The T-48 strings check stays green: no $, budget, cost or spend outside admin.
- Existing e2e suites (party, world-e2e, remix-e2e) pass. Selectors move to
  data-testid, never text.
- Own only the listed files. Shared primitives come from UI-1's components/ui/.
