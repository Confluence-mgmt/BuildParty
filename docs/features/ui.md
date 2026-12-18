# UI: design system and Party Room shell

## What it does

One look for every screen: the colours, one colour per friend, Fredoka and
Inter, 48 px taps and motion that turns off under reduced motion. The Party
Room layout puts the phase bar on top, the seats on the left, the stage in
the middle and the buddy on the right. A tablet gets a slim avatar rail with
drawers, and a phone gets Buddy, Stage and Party bottom tabs.

## How it works

- Tokens in `app/web/party/src/styles.css` (`:root`), primitives in
  `app/web/party/src/components/ui/`, layout in
  `app/web/party/src/shell/PartyShell.tsx` (breakpoints 720 and 1100 px in
  `shell/useLayout.ts`), seat colours in `lib/seatColour.ts` (exposed from
  `lib/partyState.ts`), self-hosted fonts in `app/web/party/public/fonts/`.
- `PartyScreen` passes the existing screens into the shell unchanged.
- Full reference: [design-system.md](../ui/design-system.md). Decision:
  [0061](../decisions/0061-ui-design-system.md).
- UI-6 (landing, gallery, game and remix pages, admin): screen styles in
  `components/home/home.css`, hero clip and kit thumbnails in
  `app/web/party/public/landing/`; see [gallery.md](gallery.md),
  [onboarding in party.md](party.md) and decision
  [0061f](../decisions/0061f-landing-gallery.md).

## How to test it

- `cd app/web && npx vitest run tests/unit/ui.test.tsx tests/unit/shell.test.tsx`.
- `cd app/web && npx playwright test ui.spec` (axe, 48 px taps, 360 px,
  reduced motion; `BP_SCREENSHOT_DIR=<dir>` writes screenshots).
- Open `/dev/ui` and `/dev/ui/shell` (`?play=1`) in the running app.

## Limits

- The screens inside the shell are restyled by UI-2 to UI-6. Until then the
  rail lists members twice, and the chat log is left out of the axe check.
- Play mode and the top-bar extras (timer, needs-you, host menu) are not wired yet.

## Borrowed from

Patterns from the hybrid UI spec v1 (Jackbox, FigJam, Cursor, Lovable,
Summer Board and others; links in the spec). Fonts: Fredoka and Inter (OFL-1.1).
