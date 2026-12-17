# Call-out picker (T-21)

"That's not how I imagined it": a friend points at a thing in the live world
and says what's wrong. This folder is the in-game half; the party server's
router (`server/agents/callout`) turns the call-out into a task for the lane
that owns the thing.

Godot cannot load `res://` files from outside a project, so each kit carries
a copy in `addons/bp_callout/`, made by:

```sh
python3 scripts/game/sync_callout.py games/_kits/<kit>   # or --all, --check
```

Never edit a copy (`tests/games/test_callout_copies.py` fails on drift).
A kit adds the picker in `kit/world.gd` on every peer but the server:
`add_child(preload("res://addons/bp_callout/callout.gd").new())`.

## How a player uses it

| Where | Enter call-out mode | Pick |
|---|---|---|
| Desktop | C (or an input action `bp_callout`) | click the thing; Esc cancels |
| Phone | long-press 0.6 s, holding still | tap the thing |

## What a pick does

1. Physics first: a point query in 2D, a ray from the camera in 3D (areas
   and bodies). The hit's nearest ancestor with a `bp_id` meta is the thing.
2. Else the nearest `bp_id` node on screen within 56 px.
3. The call-out: `objectId` (bp_id), `label` (node name), `scene` and
   `script` (`res://` paths), `pos` (world position), `marker` (where on the
   screen, 0 to 1) and `screenshot` (JPEG data URL, at most 640 px wide; none
   in a headless run).

## Where it goes

- Web: `window.parent.postMessage(msg, location.origin)` (the party page's
  "Play here" frame), a `bp-callout` window event, BroadcastChannel
  `bp-callout` (a party tab of the same site), and `window.bpLastCallout`.
- Desktop: `--callout-ws=ws://host:port` sends it as one WebSocket text
  message (a desktop shell); `--callout-out=<file>` writes the JSON (CI).
- Scripted (CI, `scripts/ci/callout_check.py`): `--callout-object=<bp_id>`
  calls out that node once it is on screen; `--callout-quit` then quits.

The message is `{"type": "bp-callout", "v": 1, ...}`; the client shell adds
the caller's words and chips and posts a protocol `CalloutRequest` to
`POST /parties/:id/callouts`.
