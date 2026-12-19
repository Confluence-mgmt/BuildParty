# Launch

T-44 owns this page except the "Needs Mike" section.

Paused Dec 18 (Mike's plan usage); resume from
[handoff/2026-12-18-resume.md](handoff/2026-12-18-resume.md).

M5 is proven end to end, dry, by [features/m5-e2e.md](features/m5-e2e.md)
(T-46, CI job `m5-e2e`): what is left before an alpha is this page.

## Needs Mike

Mike is always away: work never waits on these. Park new Mike-only items
here (keys, accounts, domain, purchases, legal review) and carry on.

| Item | Unblocks | Status |
|---|---|---|
| Domain on Cloudflare plus a "go hosted" session | hosting, passkey accounts on a real origin (`PUBLIC_URL`) | parked until the roadmap is done |
| `ADMIN_ACCOUNT_IDS` (his admin account id) | the `/admin` moderation queue | waits for "go hosted" |
| `ANTHROPIC_API_KEY` on the hosted party server (with a spend cap on the key) | real AI workers in hosted parties (T-47); without it production shows "AI building is paused" | waits for "go hosted" |
| `FLY_API_TOKEN` | hosted party server ([deploy.md](deploy.md)) | parked |
| `EDGEGAP_TOKEN` | game servers at scale | parked |
| A separate domain for game builds (e.g. `buildparty-games.<tld>`, T-26d) | party and gallery builds on their own origin, not only an opaque CSP sandbox on the app's | waits for "go hosted" |
| On the first Fly deploy, in the "go hosted" session: check that the supervisor logs "egress locked" (T-26g firewall rule, never yet run on Fly) | game worlds on Fly: if the rule fails there, every world is refused (safe, but an outage) | waits for "go hosted" |
| Optional from Mike: `ROBLOX_API_KEY` plus universe and place ids to publish (`ROBLOX_UNIVERSE_ID`, `ROBLOX_PLACE_ID`; and `ROBLOX_TEST_PLACE_ID`, a private test place, for in-place Luau test runs). Key scopes: `universe:publish`, `universe-places:write`, `universe.place.luau-execution-session:write` ([roblox-agents.md](features/roblox-agents.md)) | Open Cloud publish and in-place Luau test runs for Roblox games: both built and tested against mocks (T-37), off until the keys exist; until then groups download the `.rbxl` | parked |
| Steamworks app (Steam Direct fee), its app id and three depot ids (Windows, Linux, macOS), a builder account and its saved login token: `STEAM_APP_ID`, `STEAM_DEPOT_WINDOWS`, `STEAM_DEPOT_LINUX`, `STEAM_DEPOT_MACOS`, `STEAM_BUILDER_USER`, `STEAM_CONFIG_VDF` | real Steam uploads of desktop builds (T-45, [tools/steam](../tools/steam/README.md)); until then the SteamPipe layout is a dry run | parked |
| Apple developer account (signing identity, notarization) | signed, notarized macOS builds; until then macOS downloads are marked unsigned (T-45) | parked |
| `OPENAI_API_KEY` or `FAL_KEY` | real image assets | not now (free asset libraries first, T-52) |
| R2 keys | game builds and backups off the data volume | parked |
| Faster or more CI runners (larger GitHub runners or a self-hosted VM): options, prices and monthly estimates in [features/ci.md](features/ci.md#runner-cost-options-needs-mike) | shorter PR queues when 10+ PRs are open | optional; standard runners stay free (public repo) |
| Branch cleanup: delete `claude/t15e-docs-only-proof` (scratch branch of closed PR 96; agent tokens cannot delete branches) | a tidy branch list | optional, one click on the branches page |
| `SENTRY_DSN`, `METRICS_TOKEN` | error reports, a metrics scraper | optional |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord sign-in | optional, parked |
| `DEEPGRAM_API_KEY` and/or `ELEVENLABS_API_KEY` (paid plan for commercial use) | hosted buddy voices and speech-to-text ([voice](features/voice.md)); the free browser voice works without them | optional, waits for "go hosted" |
| Lawyer review of [legal/](legal/README.md) | dropping the DRAFT banners | ignored for the beta (Mike) |
| More than $200 of live test credits | live runs past the [spend log](spend-log.md) line | ask at $180 |

Done by Mike: `ANTHROPIC_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN` repo secrets; the "Protect main" ruleset; auto-merge.
