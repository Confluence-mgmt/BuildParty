# server/auth: accounts (T-27)

Guests keep playing with no sign-up. One tap on **Save my stuff** makes an
account with a passkey (fingerprint, face or phone lock; no password, no
email) and links every party seat the browser holds, so cards, lanes, votes
and hosted games follow the person to any device. Decision:
`docs/decisions/0027-m4-keep-share-remix.md`.

The party server mounts this package at `/auth` (`server/app/src/accounts.ts`)
and shares its SQLite file. Routes are listed at the top of `src/router.ts`.

## Settings (environment of the party server)

| Variable | What |
|---|---|
| `PUBLIC_URL` | The site's origin. Passkeys are bound to its hostname, only this origin may call `/auth`, and cookies are `Secure` unless it is plain `http://` off localhost. **Required with `NODE_ENV=production`**, and https there (plain http only for localhost or with `AUTH_INSECURE_COOKIES=1`): boot fails otherwise (T-27b). |
| `TRUSTED_PROXY` | Optional. Comma list of IPs, CIDR ranges, `loopback`, `private`: the only peers whose `X-Forwarded-Proto`/`-Host`/`-For` are believed (origin in dev, per-person rate limit). Everyone else's are ignored. |
| `AUTH_RP_ID` | Optional passkey domain override (default: the hostname of `PUBLIC_URL`, or of the request). |
| `ADMIN_ACCOUNT_IDS` | Comma separated account ids that are admins. Nothing else can make an admin. Sign up, read your id from `GET /auth/me`, add it, restart. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Optional. Turns on "Continue with Discord". Redirect URL to register in the Discord app: `<PUBLIC_URL>/auth/oauth/discord/callback`. |
| `AUTH_INSECURE_COOKIES=1` | Only for plain-http hosts that are not localhost (cookies lose `Secure`). |

## Security

- Session cookie `bp_session`: httpOnly, Secure, SameSite=Lax; a fresh random
  id at every sign-in; only its SHA-256 is stored.
- CSRF: mutating routes need JSON, an allowed `Origin`, not cross-site, and
  for signed-in actions the `X-CSRF-Token` from `GET /auth/me`.
- One account per member record (primary key), so a claim race has one winner.
- `isAdmin` is synced from `ADMIN_ACCOUNT_IDS` only; request bodies are strict
  and reject unknown fields.

## Tests

`make auth-test`: typecheck plus `tests/*.test.ts` with a software passkey
(`tests/softkey.ts`, real ES256 WebAuthn responses), the security tests
(session fixation, CSRF, claim race, isAdmin escalation) and Discord against a
mocked OAuth server. `server/app/tests/accounts.test.ts` runs it on the real
party server; `app/web/tests/party-e2e/account.e2e.spec.ts` runs it in Chrome
with the DevTools virtual authenticator.
