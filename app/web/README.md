# app/web

Two things live here:

- `index.html`: the T-08 studio page, served at `/studio/` on the preview
  site (only this file is shipped there).
- The T-11 web client: React + Vite + TypeScript. Friends open an invite
  link, pick a name, and land in the lobby with the Board, their buddy chat
  and the party panel. Decision: `docs/decisions/0011-web-client.md`.

## Run it

```sh
make packages-test            # once: builds packages/protocol and packages/board
cd app/web && npm ci
npm run mock                  # mock party server, prints its URL
VITE_PARTY_SERVER=http://localhost:2567 npm run dev
```

Open the dev URL, start a party, and open the invite link in a second
browser (or a phone-sized window). Tell your buddy
`pitch: Glow garden - grow glowing mushrooms` to post a card.

## Point it at a server

`VITE_PARTY_SERVER` (build time) is the only switch. Empty means same origin:
the party server serves `dist/` itself (T-17). Signed-in features (accounts,
gallery, My games) need the same origin: since T-26d the server sends no
credentialed CORS to any other origin (decision 0026d), so a client on another
origin works only for party play with tokens. `npm run build` writes
`dist/`; client routes `/join/:token` and `/party/:id` need the server's SPA
fallback to `dist/index.html`.

## Tests

- `npm test`: Vitest + Testing Library (components, state, the network layer
  against the mock).
- `npx playwright test`: two browsers against the mock (a new card and votes
  update live, 360 px width) plus `screenshots.spec.ts`, which writes phone
  and desktop PNGs to `screenshots/`.
- `make web-test` from the repo root runs all of it, as CI does.

The mock keeps every party in memory until it stops (no clean-up); it is for
development and tests only.
