# 0024b: Kit saves key players by member id (T-24b)

Status: accepted (M3 wave 2b). Revisit when the game server can vouch for
who a connection is (see "Trust" below).

## Context

T-19's kits kept each hero's saved state under their display name. Names are
not unique (two friends can both be "Sam"; `KitUtil.clean_name` and the party
server don't dedupe), so one Sam's progress overwrote the other's in every
save. T-24b also turns saves on for the kits (Persist), so this now loses
real progress.

## Decision

- **Key players by a stable member id.** The client sends it once with
  `set_member_id` (`--member=` / `?member=`; the party's Join world link adds
  the member id). Without one, the kit uses a random device id kept in
  `user://`, so a browser or machine comes back as the same player. The name
  stays in each entry as `name`, for display only.
- **One shared roster** (`games/_shared/kit/player_roster.gd`) for every kit:
  restore a hero when their id is known, keep friends who left (a save while
  Ben is offline still holds Ben), cap at 32 players. A new connection
  with an id already online takes over the live hero (a phone that
  reconnects before its old connection dropped keeps its progress); the
  older connection becomes `<id>~2`, which is never saved.
- **State version 2 with a migration.** A version 1 save's name-keyed players
  move to `legacy_players`; a joining player with no saved entry takes the
  legacy entry with their name once (best effort), and from then on it is
  kept under their member id.
- **A refused state fails the load.** `persist.gd` now treats
  `set_state() == false` as a failed load, so Persist falls back to the next
  older save instead of starting a blank world while reporting success.

## Trust

The member id is the client's word, checked only for shape and set once per
connection. Anyone holding the party's game token could claim another
member's id and take over their hero's save. Party members already share
that token, so the risk is a friend playing as a friend. Because a new
connection takes over an online hero (so a reconnect keeps its save), a
claimed id also takes the real friend's hero mid-session and demotes them to
an unsaved `~2`, which makes the follow-up below more urgent. Ids with `~`
are reserved for the server: clients can't claim one. Follow-up: the
`/play` proxy (T-22) knows the member from their party token and could pass a
signed member ticket that the game server checks in Net's auth step.
