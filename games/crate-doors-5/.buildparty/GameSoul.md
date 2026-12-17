# Crate & Plate

**Pitch:** You're a little robot shoving crates onto glowing plates until every door in the level swings open.

**Core loop (30s):** Scan the grid, plan where each crate needs to land, push it one tile at a time onto a glowing plate, and if the door stays shut, undo and rethink.

## Mechanics (three at most)

1. Push crates onto glowing plates to hold them down
2. Step on plates to open their matching doors
3. Undo a move to rewind and rethink your plan

## Feel

- **Tone:** Calm and cozy
- **Art direction:** Chunky pixel art, 16x16 tiles, small bright palette
- **Audio mood:** Soft acoustic with gentle ambience

## Build

- **Genre:** Puzzle (push, slide, solve)
- **Kit:** `2d-grid-puzzle`: Grid puzzle with crates, plates, keys and doors
- **Camera:** Fixed top-down view of the whole level
- **Controls:** Arrow keys or WASD to step one tile, R to restart; swipe on phones
- **Players:** 1
- **Platforms:** web
- **Scope:** one-sitting, 10 minutes: One level with a clear goal, about 10 minutes of play from title to win screen.
- **Win condition:** You push the last crate into place in the final room, the last door slides open, and the win screen appears.
- **Not this:** Not a long game or an online one. It is one player, one level and one sitting of about ten minutes, with no timers, no enemies to fight and nothing to collect beyond the solve.

## Later

- Nothing parked yet.

Written by the BuildParty question flow. Look and sound: [style-bible.md](style-bible.md). Build tasks: [plan.json](plan.json).
