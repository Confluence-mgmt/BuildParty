# T-24e: join reliability, short-lived world tickets, limiter gaps

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-24e. Allowed protected paths: none.
Wave 4f. Start after T-26b (PR 68, the per-party key) merges. It can run alongside T-26c, T-33 and T-34.
Evidence: /mnt/project-files/build-process/spot-checks/pr65-pr66.md. Read it first.

Files you own:

- games/_shared/net/net.gd (the client auth and join path)
- the app/web join and retry code
- the world-ticket minting endpoint and its TTL
- the /play proxy close logging
- server/app limits.ts

Files to stay out of: server/sandbox/ and every T-26c launcher file, the Dockerfile, and deploy/.

## Do (each needs a test)

1. **Join auth timeout.** In net.gd:155, set the client auth timeout to 15 s. On timeout or auth failure, retry once with a freshly fetched ticket, then show a clear error. The /play proxy logs every close with a reason code (auth timeout, bad ticket, slot full, peer closed). This is the likely cause of the "Cy" sign-in flake, so confirm it with the log after the fix.
   Test: a delayed auth recovers on retry, and a second failure shows the error.
2. **Short-lived world tickets.** Tickets have a ~2 minute TTL and are bound to party, game and member. The client fetches a fresh one right before every join and every retry, and never caches or reuses one.
   Test: an expired ticket is refused; a stolen ticket replayed after 2 minutes can't evict the real player; the normal join path always mints fresh.
3. **Loopback exemption.** The loopback exemption in limits.ts:426 applies only outside production (NODE_ENV !== production).
   Test: in production mode, loopback requests are limited.
4. **IPv6 tier.** Add a per-/48 IPv6 tier to the general limiter, matching party creation, alongside the per-address key.
   Test: many addresses in one /48 share the tier limit.

## Follow-ups (log in PROGRESS.md, don't do here)

- Shared-address lockout (many friends behind one NAT or address hitting the per-client limit).

## Done when

- `ci` is green with the tests above.
- PROGRESS.md marks T-24e done, logs the follow-up, and notes whether the Cy flake is gone.
