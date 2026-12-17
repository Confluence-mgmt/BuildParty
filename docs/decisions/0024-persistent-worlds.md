# 0024: Persistent worlds (T-24)

Status: accepted (M3 wave 2). Revisit when worlds move off the app container
(Edgegap, T-22) or when saves outgrow a few hundred KB.

## Decision

- **The game decides when to save; the app server keeps the files.** The
  `Persist` autoload (`games/_shared/persist/`) runs inside the game server.
  It autosaves every N seconds (default 30) while players are in, saves when
  the last player leaves and on a stop request, and never before it loaded.
  It writes plain files through a temp file and a rename. `server/worlds/`
  collects them (every 2 s and when the process exits). A `kill -9` loses at
  most one autosave interval, and the app server never has to talk to Godot
  over the network.
- **Files plus a SQLite index.** Saves are JSON files on the data volume; the
  `worlds` and `saves` tables (Drizzle, as in decision 0009) index them. The
  last 10 per world are kept. An autosave with the same state as the latest
  save is not stored again, so 10 backups means 10 different moments, not 5
  minutes of idle autosaves.
- **One envelope, typed state.** `{format, schema, state_version,
  game_version, reason, saved_at, state}`, with `state` in Godot's
  `JSON.from_native` form so ints and vectors survive exactly. The server
  checks the envelope and never edits the state.
- **Two versions.** `game_version` is the build (git tag or build id from the
  host), for people. `state_version` is the WorldState's `STATE_VERSION`, for
  code: a game bumps it when the state's shape changes and adds a
  `migrate_state(from, state)` step.
- **Fallback is the game's call.** At start the store lays out every kept save
  newest first. The game loads the first that works (migrating old shapes) and
  skips any it can't read, such as a save from a newer build after a rollback.
  It reports which one loaded and why in plain words, and that notice goes to
  the world and the Board. "Last compatible version" means the newest kept
  save that the running build can load; we don't start an older build.
- **Restore keeps history.** The host's restore adds a copy of the old save
  as the newest (`reason: restore`, `restoredFrom`), and a running world
  restarts on it through the launcher.
- **Thumbnails are uploaded.** A headless server can't take screenshots, so
  the last screenshot is a PNG a client uploads (`PUT .../thumbnail`).

## Why not

- Let the app server pull state from Godot over a socket or RPC. That needs a
  second protocol, and a crashed server can't answer anyway.
- Write saves into SQLite from Godot. That needs a GDExtension, and the web
  export doesn't need it.
- Keep only the latest save. A bad live edit (T-20) or a griefer would be
  permanent.

## Guesses to check

- Autosave every 30 s, keep 10 saves, 512 KiB thumbnails: numbers from
  nothing; check after the first M3 playtests.
- Thumbnails need a client to upload one. No client does yet (follow-up for
  T-20 or T-26: upload a canvas snapshot when a player leaves).
