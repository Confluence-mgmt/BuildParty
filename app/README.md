# app/

Thin web shell: voice, chat, the Board, and the embedded Godot web build.

- `flow/index.html`: text-only page for the T-06 question flow. Served by
  `server/flow/bin/flow.mjs serve`.
- `web/index.html` (T-08): the studio page at `/studio/` on the preview
  site. One box for the sentence; "Build it" copies it and opens the studio
  workflow form; lists the games on the site. See decision 0008.
- `web/` (T-11): the party client (join, lobby, Board, buddy chat), React +
  Vite. See `web/README.md`. `web/index.html` is still the studio page.
