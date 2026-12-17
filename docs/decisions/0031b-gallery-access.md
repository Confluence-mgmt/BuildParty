# 0031b: one view rule, takedowns, counted reporters, anchored audit, build hashes

Status: accepted (T-31b, Dec 2026)

## Context

A read-only check of main `ab2fb24` found that the old `/play/<slug>--vN/`
route served private, hidden and unpublished gallery games to anyone, the
viewer's content level was never enforced, a host could republish a game an
admin took down, the gallery's admin unpublish skipped the audit log, one
person with several accounts could auto-hide a game, the audit chain could be
rewritten end to end, and nothing checked that a served build was the one that
passed the publish checks.

## Decisions

- **One rule.** `canView(viewer, game, version)` in `server/gallery/src/access.ts`
  decides the game page, recipe, plays, reports, frozen builds and `/play`.
  Owners and admins always; hidden, unpublished or taken-down games nobody
  else; makers (any seat in a party that made it, account or guest token) any
  build; everyone else public games or link games with the key, **only
  published versions**, and only at or below their content level. A private
  game is a 404 before the level is looked at, so the level never reveals it.
- **/play for gallery games.** Makers get the party's folder as before. Other
  allowed viewers get the frozen build of that published version from the
  object store (the same bytes as `/gallery-files/`). Games not in the gallery
  are unchanged.
- **Content level.** Default "everyone". An account's setting
  (`PUT /safety/me/level`), or for guests a `bp_level` session cookie set by the
  same route with `confirm: true` (same-origin JSON only). The list caps
  `?level=` at the viewer's level; page, recipe and play answer 403
  `{gate: "level"}`; `/play` 403; export refused; no unfurl.
- **Takedown.** `gallery_games.taken_down_at`, set only by the moderation path
  (`GalleryControl.unpublish`), cleared by an admin restore. Publish answers
  403 `{reason: "taken-down"}`; the store refuses too (`TakenDownError`), so a
  publish racing a takedown loses. A host's own unpublish is not a takedown.
- **Audited admin actions.** The gallery's admin unpublish calls T-31's
  `moderate` (one audit row); the host's own unpublish writes none.
- **Auto-hide.** Runs unless the game is already hidden. Reporters are told
  the gallery's real state (`describe().hidden`). Reports carry the device
  (`bp_viewer` cookie, set when missing) and the network (IPv4 /24, IPv6 /48 of
  the trusted-proxy address); reports sharing an account, device or network
  count once. Accounts younger than `SAFETY_REPORTER_MIN_AGE_HOURS` (24) with
  no party seat don't count (their reports still reach the queue). 5 reports
  an hour and 20 a day per device, across accounts.
- **Audit anchor.** `safety_audit_head` holds the newest seq and hash, written
  in the same transaction as the row, and each head goes to the server log
  (`[safety] audit head <seq> <hash>`), the copy outside the database. Verified
  at boot (a loud log line when broken) and at `GET /safety/admin/audit/verify`.
  A log from before the table is anchored once, only if its chain is whole.
- **Build hashes.** At publish each file of the frozen build gets a SHA-256,
  plus one hash over the list, stored on the version next to its commit.
  Every served file is hashed and compared; a changed or unknown file is a 503
  and one `alert` audit row per game version per process. Versions published
  before T-31b have no hashes and are served as before.

## Trade-offs and follow-ups

- Party guests without an account open playtest links in a new tab with no
  credential, so after a game is published they can no longer open its
  unpublished versions there (owners and members with accounts can). T-32a's
  signed member ticket on playtest links fixes it.
- The network signal groups a household or a school as one reporter. That
  only slows auto-hide; the admin queue still gets every report.
- Hashing each served file costs one SHA-256 per request (builds are cached
  for 5 minutes by browsers).
