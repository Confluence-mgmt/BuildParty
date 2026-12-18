# Accounts

## What it does

Guests play with no account. "Save my stuff" makes an account with a passkey
and claims every seat the browser holds. My games lists hosted and joined
games with Continue on any device; My devices signs a device out.

## How it works

- `server/auth/src/` (mounted at `/auth`): `router.ts` (SimpleWebAuthn
  passkeys, several per account), `store.ts`, `origin.ts` (`PUBLIC_URL`,
  `TRUSTED_PROXY`), `ticket.ts` (signed `/play` tickets), `providers.ts`
  (Discord, off without its client id and secret), `avatar.ts`.
- Session cookie httpOnly, Secure, SameSite=Strict (T-26d,
  [0026d](../decisions/0026d-build-origin.md); OAuth links keep the session
  that started the flow by its state), fresh id at each sign-in;
  CSRF checks on every mutating route. `isAdmin` comes only from
  `ADMIN_ACCOUNT_IDS`.
- Web: `/account`, `/account/devices`, `/me/games`.
- Decisions: [0027](../decisions/0027-m4-keep-share-remix.md),
  [0032a](../decisions/0032a-security.md).

## How to test it

- `make auth-test` (software passkey, session fixation, CSRF, claim race,
  admin escalation, mocked Discord); virtual-authenticator test in
  `make party-e2e`.

## Limits

- Passkey accounts need the real domain first (rpID); not hosted yet.
- Discord sign-in is parked.

## Borrowed from

SimpleWebAuthn (MIT).
