# 0061: design system and the Party Room shell

Status: accepted (UI-1; Mike approved the hybrid UI direction on Dec 17 2026).
Reversible: tokens and the shell are plain CSS and one layout component.

## What we chose

- **Tokens in `styles.css` `:root`, no component library.** The hybrid spec's
  colours, seat colours `--p1` to `--p6`, Fredoka plus Inter, type scale,
  radii, 48 px taps and two motion tokens. Older token names stay as aliases
  until UI-2 to UI-6 move their screens over.
- **`--brand-fill` and `--brand-text` beside `--brand`.** The spec's
  `#7C5CFF` fails 4.5:1 both under white text and as text on the ground, so
  fills and text use two nearby shades; `--brand` stays for focus and borders.
- **Fonts self-hosted** (OFL-1.1, a named policy exception for these two
  fonts), so no request leaves our origin and the licence page lists them.
- **One colour per friend by seat index** = place in `board.members`, exposed
  from the party state (`seatIndexOf`, `seatColourOf`).
- **Primitives in `components/ui/`** with a `/dev/ui` gallery; behaviour for
  votes, ready-check, lanes and rewind is left to UI-3, UI-4 and UI-5.
- **`PartyShell` is pure layout** with three breakpoints (720 and 1100 px).
  The existing screens mount inside it unchanged; phone tabs become Buddy,
  Stage and Party, found by `data-testid` (`tab-buddy`, `tab-stage`,
  `tab-party`) in every e2e suite.

## Why

Mike asked for a much better UI built from the best competitor patterns
before anyone tests it (hybrid UI spec v1). A shared token set, shell and
primitives let UI-2 to UI-6 restyle screens in parallel without clashing.

## Details

`docs/ui/design-system.md`.
