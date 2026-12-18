# BuildParty design system (UI-1)

The look and layout every screen shares. Source: the hybrid UI spec v1
(sections 1 to 3 and 6), which Mike approved on Dec 17 2026. Decision:
[0061](../decisions/0061-ui-design-system.md).

- **See it:** `/dev/ui` shows every primitive with its props; `/dev/ui/shell`
  shows the Party Room shell with sample content (`?play=1` for Play).
- **Code:** tokens in `app/web/party/src/styles.css` (`:root`), primitives in
  `app/web/party/src/components/ui/` (import from `components/ui`), shell in
  `app/web/party/src/shell/`, fonts in `app/web/party/public/fonts/`.
- **Tests:** `tests/unit/ui.test.tsx`, `tests/unit/shell.test.tsx`,
  `tests/e2e/ui.spec.ts` (axe, 48 px taps, no sideways scroll at 360 px,
  reduced motion, screenshots with `BP_SCREENSHOT_DIR=<dir>`).

## Principles

1. The game is the hero once a build exists.
2. The cycle is always visible: Ideate, Realize, Implement, Play.
3. Every friend has one colour, everywhere (seat index).
4. Agents are visible as teammates (on the card they work on, with one line).
5. Group decisions are short, fair games (capped, hidden votes, timer, ready-check).
6. No money talk for players (T-48 owns all usage wording and `UsageNote`).
7. Phone first, as a controller: 48 px taps, a 56 px primary action.
8. Save points, not versions.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0F0D18` | page ground |
| `--surface` | `#181527` | panels, rails, sheets |
| `--raised` | `#221E36` | cards, stickies |
| `--line` | `#302A4A` | 1 px borders |
| `--ink` | `#F4F2FA` | body text |
| `--muted` | `#A7A1BF` | secondary text (6.5:1 or more on every ground) |
| `--brand` | `#7C5CFF` | focus, phase bar active, borders |
| `--brand-fill` | `#6B4EF0` | filled buttons with `--brand-ink` text (5.3:1) |
| `--brand-text` | `#A996FF` | brand-coloured text on dark (6.5:1 or more) |
| `--brand-ink` | `#FFFFFF` | text on brand fills |
| `--ready` | `#2FD27A` | ready, passed, live only |
| `--warn` | `#FFB020` | needs-you, soft notes |
| `--stop` | `#FF4D5E` | errors and destructive only |
| `--on-colour` | `#0F0D18` | text on ready, warn, stop and seat colours |
| `--p1` to `--p6` | `#FF7A6B` coral, `#FFC23D` amber, `#8BE04E` lime, `#3DD6D0` cyan, `#FF72D2` pink, `#5B9DFF` sky | one per friend by seat |
| `--font-display` | Fredoka 600/700 | titles, room code, timer, big buttons (`.display`, `h1`) |
| `--font-ui` | Inter 400/500/600 | everything else |
| `--fs-13` to `--fs-64` | 13, 15, 17, 20, 26, 34, 48, 64 | 64 room code, 48 timer |
| `--s1` to `--s7` | 4, 8, 12, 16, 24, 32, 48 | 8 px grid |
| `--r-sm` / `--r-md` / `--r-lg` / `--r-pill` | 10 / 14 / 20 / 999 | inputs / bubbles / cards / buttons |
| `--tap` / `--tap-primary` | 48 / 56 px | every control / the primary action |
| `--shadow-card` | `0 1px 0 #ffffff0d inset, 0 8px 24px #0006` | raised cards only |
| `--motion-ui` / `--motion-spring` | 150 ms ease-out / 400 ms spring | UI / vote reveal and ready-check; both 0 under `prefers-reduced-motion` |

**One deviation from the spec, on purpose:** white text on `#7C5CFF` is
4.35:1, under the 4.5:1 rule, and the same colour as text on `--bg` is 4.4:1.
So `--brand` stays for focus rings, borders and the active phase outline,
filled buttons use `--brand-fill`, and brand-coloured text uses `--brand-text`.

**Older names** (`--panel`, `--card`, `--text`, `--accent`, `--good`, `--bad`,
`--info`, `--radius`) are aliases of the new tokens so screens that UI-2 to
UI-6 have not restyled yet still read right. New code uses the new names.
`--accent` now means `--brand-text` (it was yellow).

**Light board canvas (optional):** wrap a canvas in `.canvas-light` and the
tokens inside switch to a paper feel (`#F6F4FB` ground, dark ink). UI-3 adds
the toggle.

**Fonts:** Fredoka and Inter are self-hosted (latin woff2 from the Fontsource
builds, unmodified) with their OFL text beside them, and listed on
`/legal/licenses` through `tools/licenses/tools.json` (policy exception: OFL-1.1
for these two fonts only).

## Seat colours

`seatColour(index)`, `seatIndexOf(board, memberId)` and
`seatColourOf(board, memberId)` come from the party state
(`lib/partyState.ts`, implemented in `lib/seatColour.ts`). A member's seat is
their place in `board.members` (join order); agents have none and use
`--muted`. Primitives take a `seatIndex` prop and set `--seat` inline
(`seatStyle()`), so CSS reads `var(--seat)`.

## Primitives (`components/ui/`)

| Component | Props | Notes |
|---|---|---|
| `PhaseBar` | `phase`, `variant?: "bar" \| "stepper"` | `nav` "Party phase"; current step has `aria-current="step"`; stepper = 4 dots plus "Step n of 4" |
| `Seat` | `name`, `index`, `status?`, `host?`, `you?`, `online?`, `compact?` | `data-testid="seat"`; compact keeps the name as the label |
| `RoomCode` | `code`, `hint?` | display only (UI-2 wires join by code) |
| `PrimaryAction` | button props, `sticky?` | 56 px pill; sticky = full width above the phone tabs |
| `StickyCard` | `title`, `body?`, `author?`, `seatIndex?`, `kind?`, `agentLine?`, `children?` | article named by its title |
| `LaneCard` | `title`, `owner`, `seatIndex?`, `status`, `detail?`, `progress?`, `changes?`, `onOpenChanges?` | visual only (UI-4 renders T-47's lane state) |
| `ChangesChip` | `count`, `onOpen?` | "3 things changed" |
| `Toast` | `children`, `seatIndex?`, `tone?`, `action?`, `onDismiss?`, `floating?` | `WorldToast` moves onto it in UI-5 |
| `BottomTabs` | `label`, `tabs`, `value`, `onChange`, `panelId` | each tab has `data-testid="tab-<key>"`; arrow keys move |
| `Sheet` | `open`, `title`, `onClose`, `side?`, `testId?` | dialog; Escape and the scrim close it; focus moves in and back |
| `GameTile` | `title`, `href`, `cover?`, `makers?`, `loved?`, `friendsPlayed?` | 16:9 art (UI-6 gallery shelves) |
| `SavePointTimeline` | `points`, `current`, `onRewind?` | newest first; visual (UI-5 wires rewind) |
| `ReadyCheck` | `people` | visual shell (UI-4 adds behaviour) |
| `VoteSession` | `pick`, `secondsLeft`, `done`, `total`, `mineDone?`, `onDone?` | visual shell (UI-3 adds hidden votes and the timer) |

`UsageNote` is T-48's. A screen that needs a new primitive adds it in its own
folder and notes it for promotion here.

## Party Room shell (`shell/PartyShell.tsx`)

Breakpoints (`shell/useLayout.ts`): phone under 720 px, tablet 720 to
1099 px, desktop from 1100 px.

- **Desktop:** top bar (logo, party name, `PhaseBar`, extras slot) over three
  columns: the seats rail (240 px, `aside` "Party": seats, then the party
  panel), the Stage (`main` "Stage": the pinned phase banner, then the
  phase's view) and the buddy dock (360 px, `aside` "Buddy chat").
- **Tablet:** the rail shrinks to 64 px of avatars; the top bar has Party
  (`open-party`) and Buddy (`open-buddy`) buttons that open drawers.
- **Phone:** top bar with the 4-dot stepper, the pinned phase banner, one
  panel, a sticky 56 px primary action on the Stage, and the bottom tabs
  **Buddy · Stage · Party** (`tab-buddy`, `tab-stage`, `tab-party`). A phone
  opens on Buddy while the group is in the lobby or ideating and on the Stage
  after; the choice is made once, when the Board arrives, so a phase change
  never moves anyone mid-sentence.
- **Play (`playing`):** phone and tablet go full-bleed with a thin HUD ("Back
  to party", Buddy) and the buddy in a bottom sheet; desktop drops the rail
  and keeps the buddy dock. UI-5 turns it on for the Play stage.

The shell is pure layout: `PartyScreen` passes the existing screens in
(`PhaseBanner` and the tour as `pinned`; `CatchUpCard`, `NowPanel`,
`CalloutsPanel`, `BoardPanel` as `stage`; `PartyPanel` under the seats;
`ChatPanel` as `buddy`). UI-2 to UI-6 restyle those screens one by one.

## Rules for every UI task

- Screenshots at 390x844 and 1440x900 for each screen touched, before and
  after, in the PR.
- No sideways scroll at 360 px; taps at least 48 px; contrast at least 4.5:1
  (axe in e2e); `prefers-reduced-motion` respected (the motion tokens do it).
- Tests select by role or `data-testid`, never by visible text that a restyle
  may change.
- No `$`, budget, cost or spend outside admin (T-48's strings check).
