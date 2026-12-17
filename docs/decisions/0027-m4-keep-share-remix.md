# Decision: M4 identity, game storage and sharing (made by orchestrator, reversible)

Status: accepted for M4. Revisit before a public launch.

## Identity: passkeys first, guests can claim later

- Guests (M2) keep working with no sign-up. Publishing, a profile, and "my games" need an account.
- Account = passkey (WebAuthn, using a maintained library such as SimpleWebAuthn). There's no password, no email provider and no third-party key needed, and it works on phones.
- A guest can "claim" their member identity into an account at any time; their cards, lanes and games carry over.
- Adapters for later, behind an `AuthProvider` interface: Discord OAuth (fits Mike's guild; active when DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET exist) and email magic links (when an email key exists).
- Reversible: accounts are our own table, so we can add or swap providers without migrating users.

## Game storage: one git repo per game, on our data volume

- User games leave the monorepo. games/ in BuildParty keeps only kits, the smoke games and fixtures. Games made through T-08's studio workflow get migrated by T-28.
- Each game is a bare git repo under data/games/<gameId>.git. Versions are tags. Builds are stored as artifacts next to it.
- An `ObjectStore` adapter: local disk by default, S3-compatible (Cloudflare R2) when keys exist, for builds and assets.
- Reversible: plain git plus files, so it can move to any host or to GitHub repos later.

## Sharing model

- Visibility per game: private, friends (anyone with the link), or public (listed in the gallery). Only an account that is a host of the game can change it.
- A published version is a frozen tag plus its web build, its recipe (GameSoul.md, style-bible.md, plan history, prompts, assets.json) and its credit chain.
- Remix = a new game repo cloned from a published tag, carrying a `remixOf` link. Remixes keep their own copy forever. If the original is unpublished, the credit shows "original removed".
- Playing a published game in the gallery is single-player or local play for now. Multiplayer play of published games uses the M3 game host when hosting secrets exist.

## Safety

- Publishing runs automated checks first: text (names, descriptions, recipe) through a claude-haiku-5-5 classifier, images through a vision check, and an IP and named-game check (reusing T-06's guard).
- Every published game has a report button. Reports beyond a threshold auto-hide the game pending review. The admin is Mike's account, flagged in config.
- A content level per party and per game (everyone / teen / mature) gates what buddies generate and what the gallery shows by default.

## How T-27 built identity (recorded by T-27)

- `server/auth/` is its own package (`@buildparty/auth`), mounted by the party
  server at `/auth` and sharing its SQLite file. Tables: `accounts`,
  `passkeys`, `sessions`, `account_members`, `oauth_identities`.
- Passkeys use SimpleWebAuthn 14 (`@simplewebauthn/server` and
  `@simplewebauthn/browser`): discoverable credentials, attestation `none`,
  user verification preferred, several passkeys per account ("Add a device").
- Sessions: httpOnly, Secure, SameSite=Lax cookie `bp_session`, a fresh random
  id at every sign-in (only its SHA-256 is stored), 30 days [guess].
- CSRF: every POST, PATCH and DELETE under `/auth` must be JSON, carry an
  allowed `Origin` and not be cross-site; signed-in actions also need
  `X-CSRF-Token` from `GET /auth/me`.
- Guest claim proves a seat with the member or host token the browser already
  holds. One account per member record (primary key), so a claim race has one
  winner. My games gets a fresh member token to continue on any device.
- `isAdmin` is set only from `ADMIN_ACCOUNT_IDS` at server start.
- Discord (`AuthProvider`) turns on only when `DISCORD_CLIENT_ID` and
  `DISCORD_CLIENT_SECRET` exist; scope `identify`, callback
  `<PUBLIC_URL>/auth/oauth/discord/callback`.
