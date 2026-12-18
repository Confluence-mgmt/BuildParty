## UI-1: design system + Party Room shell

### Done

UI-1 (PR #80): Design system and Party Room shell (M6 wave 1, hybrid UI spec v1): tokens in `styles.css` (ink-violet grounds, `--brand` plus `--brand-fill`/`--brand-text` for 4.5:1, seat colours `--p1`..`--p6`, Fredoka + Inter self-hosted under OFL and listed on `/legal/licenses`, type scale, radii, 48 px taps, 150 ms / 400 ms motion off under reduced motion, optional `.canvas-light` board canvas); 14 primitives in `components/ui/` (PhaseBar with phone stepper, Seat, RoomCode, PrimaryAction, StickyCard, LaneCard, ChangesChip, Toast, BottomTabs, Sheet, GameTile, SavePointTimeline, ReadyCheck, VoteSession) with a `/dev/ui` gallery and `/dev/ui/shell`; `PartyShell` (desktop rail + stage + buddy dock, tablet 64 px rail + drawers, phone Buddy/Stage/Party bottom tabs + stepper + sticky primary action, full-bleed Play with the buddy in a sheet); seat colour helper from the party state; every e2e suite selects phone tabs by `data-testid`; `tests/e2e/ui.spec.ts` (axe WCAG 2.1 AA, 48 px taps, 360 px, reduced motion); [design-system.md](../ui/design-system.md), decision [0061](../decisions/0061-ui-design-system.md) ([task](../tasks/UI-1-design-system.md), feature page [ui.md](../features/ui.md)).

### Notes for UI-2 to UI-7

- Start from [design-system.md](../ui/design-system.md) and `/dev/ui`. Import primitives from
  `components/ui`; give a new one its own file in your screen folder first.
- Phone tabs are `tab-buddy`, `tab-stage`, `tab-party`; the old "Buddy chat"
  and "Board" tab names are gone. The e2e `tab(p, name)` helpers map the old
  names through `SHELL_TAB`.
- The desktop `main` landmark is now "Stage" (was "Board").
- `ChatPanel`'s messages are `<li>` inside `<ol role="log">`, which axe
  flags (listitem); `tests/e2e/ui.spec.ts` leaves `[role=log]` out of the
  party-page axe check until UI-2 restyles the chat.
- The shell's `playing` mode and `topExtras` slot (timer, needs-you, host
  menu) are not wired yet: UI-5 and UI-3/UI-4 turn them on.
- The Party rail shows the new seats above the old `PartyPanel`, which still
  lists members: UI-2 drops that list when it restyles the lobby.
