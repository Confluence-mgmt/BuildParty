# Launch

T-44 owns this page except the "Needs Mike" section.

## Needs Mike

Mike is always away: work never waits on these. Park new Mike-only items
here (keys, accounts, domain, purchases, legal review) and carry on.

| Item | Unblocks | Status |
|---|---|---|
| Domain on Cloudflare plus a "go hosted" session | hosting, passkey accounts on a real origin (`PUBLIC_URL`) | parked until the roadmap is done |
| `ADMIN_ACCOUNT_IDS` (his admin account id) | the `/admin` moderation queue | waits for "go hosted" |
| `FLY_API_TOKEN` | hosted party server ([deploy.md](deploy.md)) | parked |
| `EDGEGAP_TOKEN` | game servers at scale | parked |
| A separate domain for game builds (e.g. `buildparty-games.<tld>`, T-26d) | party and gallery builds on their own origin, not only an opaque CSP sandbox on the app's | waits for "go hosted" |
| `ROBLOX_API_KEY`, a Roblox universe id and place id (a Roblox account) | Open Cloud publish and in-place Luau test runs for Roblox games (T-37); until then groups download the `.rbxl` | parked |
| `OPENAI_API_KEY` or `FAL_KEY` | real image assets | not now (free asset libraries first, T-52) |
| R2 keys | game builds and backups off the data volume | parked |
| Faster or more CI runners (larger GitHub runners or a self-hosted VM): options, prices and monthly estimates in [features/ci.md](features/ci.md#runner-cost-options-needs-mike) | shorter PR queues when 10+ PRs are open | optional; standard runners stay free (public repo) |
| Turn on GitHub merge queue for `main` (Settings, Rules, "Protect main" ruleset, Require merge queue; repo admin only) | green PRs stop going stale or conflicted while 10+ PRs merge; each PR is tested against the main it lands on (PR 76 lost three green runs to this race) | optional, recommended |
| Branch cleanup: delete `claude/t15e-docs-only-proof` (scratch branch of closed PR 96; agent tokens cannot delete branches) | a tidy branch list | optional, one click on the branches page |
| `SENTRY_DSN`, `METRICS_TOKEN` | error reports, a metrics scraper | optional |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord sign-in | optional, parked |
| `DEEPGRAM_API_KEY` and/or `ELEVENLABS_API_KEY` (paid plan for commercial use) | hosted buddy voices and speech-to-text ([voice](features/voice.md)); the free browser voice works without them | optional, waits for "go hosted" |
| Lawyer review of [legal/](legal/README.md) | dropping the DRAFT banners | ignored for the beta (Mike) |
| More than $200 of live test credits | live runs past the [spend log](spend-log.md) line | ask at $180 |

Done by Mike: `ANTHROPIC_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN` repo secrets; the "Protect main" ruleset; auto-merge.
