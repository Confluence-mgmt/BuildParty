# T-27b: deploy-safe origin for accounts

- Wave: m4 · Depends on: T-27 · Milestone: M4
- Allowed protected paths: (none)
- Status: done (PRs 37 and 40, Dec 17). This file was written afterwards by
  T-49c so that every progress file has a task file; the work and its notes
  are in [docs/progress/T-27b.md](../progress/T-27b.md).

## Goal

Passkeys, cookies and rate limits must not trust a client-chosen origin.
Behind a proxy (Fly), the server must know its public origin and believe
`X-Forwarded-*` headers only from a trusted proxy.

## Do

1. Require `PUBLIC_URL` when `NODE_ENV=production`; stop at boot with a clear
   error otherwise. Derive the Origin check, the passkey rpID and the cookie
   `Secure` flag from it.
2. Believe `X-Forwarded-Proto`/`-Host`/`-For` only from `TRUSTED_PROXY`
   (IPs, CIDR, `loopback`, `private`).

## Acceptance checks

- `server/auth/tests/proxy.test.ts` (in `make auth-test`) and
  `server/app/tests/boot-origin.test.ts` (in `make app-test`).
