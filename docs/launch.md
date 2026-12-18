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
| `ROBLOX_API_KEY`, a Roblox universe id and place id (a Roblox account) | Open Cloud publish and in-place Luau test runs for Roblox games (T-37); until then groups download the `.rbxl` | parked |
| Steamworks app (Steam Direct fee), its app id and three depot ids (Windows, Linux, macOS), a builder account and its saved login token: `STEAM_APP_ID`, `STEAM_DEPOT_WINDOWS`, `STEAM_DEPOT_LINUX`, `STEAM_DEPOT_MACOS`, `STEAM_BUILDER_USER`, `STEAM_CONFIG_VDF` | real Steam uploads of desktop builds (T-45, [tools/steam](../tools/steam/README.md)); until then the SteamPipe layout is a dry run | parked |
| Apple developer account (signing identity, notarization) | signed, notarized macOS builds; until then macOS downloads are marked unsigned (T-45) | parked |
| `OPENAI_API_KEY` or `FAL_KEY` | real image assets | not now (free asset libraries first, T-52) |
| R2 keys | game builds and backups off the data volume | parked |
| `SENTRY_DSN`, `METRICS_TOKEN` | error reports, a metrics scraper | optional |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord sign-in | optional, parked |
| Lawyer review of [legal/](legal/README.md) | dropping the DRAFT banners | ignored for the beta (Mike) |
| More than $200 of live test credits | live runs past the [spend log](spend-log.md) line | ask at $180 |

Done by Mike: `ANTHROPIC_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN` repo secrets; the "Protect main" ruleset; auto-merge.
