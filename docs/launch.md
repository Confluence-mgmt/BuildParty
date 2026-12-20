# Launch

T-44 owns this page except the "Needs Mike" section. Nothing here is bought
or switched on yet (Mike, Dec 17: no hosting or domain until the roadmap is
done). Every deploy step skips until `FLY_API_TOKEN` exists, so this page is
the whole "go hosted" session: Mike adds keys in the order below; the code,
config and checks are already in the repo ([deploy.md](deploy.md),
[features/launch.md](features/launch.md)).

## Go-hosted checklist

Do these in order; each line says how long it takes Mike. The ready bar is
`deploy/ops preflight --strict` passing on production (item 12).

1. **Anthropic API key spend limits** (~10 min): in the Anthropic Console, put a monthly spend limit on the key the hosted server will use (a separate key from the CI one), then add it as the Fly secret `ANTHROPIC_API_KEY`. Without it hosted parties show "AI building is paused".
2. **Fly account and tokens** (~20 min): sign up at fly.io (a card is required), create both apps and their 1 GB volumes once (`buildparty` with `buildparty_data`, `buildparty-staging` with `buildparty_staging_data`), make one app-scoped deploy token per app, and save each as `FLY_API_TOKEN` in its GitHub environment: `production` (main branch only) and `staging`. Exact commands: [deploy.md](deploy.md#flyio-automatic-needs-one-secret) and [deploy.md](deploy.md#staging-and-production-t-44).
3. **Staging smoke** (~20 min, mostly waiting): run the `staging-smoke` workflow by hand (Actions tab). It deploys `buildparty-staging`, smokes it, runs `ops preflight` on the machine and the three-browser party e2e against it with fake models ($0). Green = production is safe to turn on.
4. **Domain** (~30 min plus DNS wait): buy it on Cloudflare, point `play.<domain>` at Fly (`flyctl certs add play.<domain> --app buildparty`), then set `PUBLIC_URL = "https://play.<domain>"` in `deploy/fly.toml` (one-line PR). Passkeys bind to this hostname, so pick it once. A second domain for game builds (T-26d) is optional.
5. **R2 bucket and keys** (~15 min): in Cloudflare, create an R2 bucket and an API token scoped to it; add `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` as Fly secrets (`flyctl secrets set ... --app buildparty`). Backups and game builds then leave the data volume ([ops/backup.md](ops/backup.md)).
6. **Admin account** (~5 min): sign in on the hosted site with a passkey, copy the account id from My account, set `ADMIN_ACCOUNT_IDS` as a Fly secret. This opens `/admin` (moderation queue, health page).
7. **First production deploy** (~15 min): merge anything to main (or run `deploy-app` by hand). Check the logs show `database at migration N` and the sandbox's "egress locked" line (T-26g).
8. **Lawyer review** (~1 to 2 weeks, outside the repo): send [legal/](legal/README.md) and [legal/QUESTIONS.md](legal/QUESTIONS.md); drop the DRAFT banners after. Mike: ignored for the beta.
9. **Optional keys** (~10 min each, any order; each is a Fly secret and stays off without it):
   Sentry (`SENTRY_DSN`, error reports), a metrics scraper (`METRICS_TOKEN`),
   Discord login (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`), an image API key
   (`OPENAI_API_KEY` or `FAL_KEY`; Mike: free libraries first), hosted voices
   (`DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY`), game servers at scale (`EDGEGAP_TOKEN`).
10. **Roblox keys** (~20 min): a Roblox account, an Open Cloud API key with place publish rights, and the universe and place ids (`ROBLOX_API_KEY`, used by T-37's publish adapter). Until then groups download the `.rbxl`.
11. **Steam app id and builder** (~1 h plus days of Valve review): pay the Steam Direct fee, create the app and three depots, a builder account with a saved login token (`STEAM_APP_ID`, `STEAM_DEPOT_WINDOWS`, `STEAM_DEPOT_LINUX`, `STEAM_DEPOT_MACOS`, `STEAM_BUILDER_USER`, `STEAM_CONFIG_VDF`; [tools/steam](../tools/steam/README.md)). An Apple developer account signs macOS builds.
12. **Preflight** (~5 min): `flyctl ssh console --app buildparty -C "/app/deploy/ops preflight --strict"`. Every line PASS = ready; a SKIP names the key still missing.
13. **Guild alpha plan** (~1 h to plan, then 1 to 2 weeks): Mike's WoW guild is the first group. Invite 2 or 3 parties of 3 to 5 friends for one evening each week; the host pays (Anthropic key, item 1), friends join free by invite link. Watch the `/admin` health page and the spend log; collect one "what broke, what was fun" note per party; fix between sessions; widen to the whole guild when 2 evenings in a row have no blocker.

## Off until its key exists

Every adapter checks for its key at boot and stays off without it; nothing
fails or waits. `deploy/ops preflight` shows each as SKIP.

| Key (where) | Off without it | With it |
|---|---|---|
| `FLY_API_TOKEN` (GitHub environments `production`, `staging`) | `deploy-app` and `staging-smoke` print a notice and deploy nothing | deploys on every main push; staging by hand |
| `ANTHROPIC_API_KEY` (Fly secret) | hosted parties say "AI building is paused"; buddies use built-in wording | real buddies, Director and workers |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | builds and backups stay on the data volume | off-site backups, builds in R2 |
| `ADMIN_ACCOUNT_IDS` | `/admin` and `/api/admin/health` have no admin | moderation queue and health page |
| `SENTRY_DSN` | errors go to the logs only | Sentry reports |
| `METRICS_TOKEN` | `/metrics` for admins only | a scraper reads `/metrics` |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | passkeys and guest only | Discord sign-in |
| `OPENAI_API_KEY` or `FAL_KEY` | free asset libraries and drawn placeholders | generated images |
| `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY` | the browser's own voice | hosted voices |
| `EDGEGAP_TOKEN` | game worlds run on the app machine | game servers at scale |
| `ROBLOX_API_KEY` (+ universe and place ids) | `.rbxl` download only | Open Cloud publish |
| `STEAM_APP_ID` (+ depots, builder) | SteamPipe layout is a dry run | real Steam uploads |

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
| Faster or more CI runners (larger GitHub runners or a self-hosted VM): options, prices and monthly estimates in [features/ci.md](features/ci.md#runner-cost-options-needs-mike) | shorter PR queues when 10+ PRs are open; an 8-core runner also unblocks the 3D open-world party runs (T-94, T-96 credit plan) | optional; standard runners stay free (public repo) |
| Branch cleanup: delete `claude/t15e-docs-only-proof` (scratch branch of closed PR 96; agent tokens cannot delete branches) | a tidy branch list | optional, one click on the branches page |
| `SENTRY_DSN`, `METRICS_TOKEN` | error reports, a metrics scraper | optional |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Discord sign-in | optional, parked |
| `DEEPGRAM_API_KEY` and/or `ELEVENLABS_API_KEY` (paid plan for commercial use) | hosted buddy voices and speech-to-text ([voice](features/voice.md)); the free browser voice works without them | optional, waits for "go hosted" |
| Lawyer review of [legal/](legal/README.md) | dropping the DRAFT banners | ignored for the beta (Mike) |
| More than $200 of live test credits | live runs past the [spend log](spend-log.md) line | ask at $180 |

Done by Mike: `ANTHROPIC_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN` repo secrets; the "Protect main" ruleset; auto-merge.
