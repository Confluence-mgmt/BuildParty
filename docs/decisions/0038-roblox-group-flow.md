# 0038: Roblox in the group flow (T-38)

## Context

M5 needs a party to pick Roblox and get a playable place without a live
Roblox world (Roblox servers can't host our world server).

## Decision

- Roblox is a fourth realize **target**; a new `robloxKit` step follows it only
  when Roblox wins. `REALIZE_STEPS` stays the Godot list so Godot flows are
  unchanged; `ROBLOX_REALIZE_STEP` names the extra step.
- `roblox` leaves the flow's IP word list: it is now a platform, not a brand
  a game copies.
- New `GateResult` value **`skipped`**. Roblox has no headless playtest, so the
  playtest gate is `skipped`; the Board accepts done with build and reviewer
  `pass` and playtest `pass` or `skipped`. Build and reviewer can never be
  skipped (schema excludes it).
- Roblox tasks bypass the merge queue and live reload; the play step builds an
  `.rbxl` and a download page instead (`RobloxPlayBuilder`). Joining the world
  returns a `no-live-world` notice.
- Place builds go under the server's play/work folder, never `/tmp`
  (the Roblox sandbox mounts a private `/tmp`).
- Export gains a generic `extra` hook in `exportGame` so the party server adds
  the built `.rbxl` beside the Rojo project.
- Remix of a Roblox game keeps the engine and kit by auto-settling those votes.

## Consequences

Publish to Roblox and real workers for Roblox wait on T-37 (Open Cloud and
non-visual gates); both plug into the same places (`robloxPublishStatus`,
the harness router in `agents.ts`).
