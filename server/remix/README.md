# server/remix (T-30)

Remix a published game: a new game repo from the published tag with a frozen
credit chain, the license block, remix counts, and "start from their world".
Decision: `docs/decisions/0030-remix.md`.

```ts
import { createRemix, creditChain, remixesOf, remixInfo, copyWorld, FilePublications } from "../remix/src/index.ts";
const published = new FilePublications(gamesDir).get; // in tests; the party server passes gallery.published
remixInfo(games, "crate-quest", published);           // page data: chain, remixCount, remixes, blockers
const { gameId } = createRemix(games, published, { gameId: "crate-quest" });
creditChain(games, gameId, published);                // [{ gameId, title, authors, status: "ok" | "removed" }]
copyWorld(worlds, games, { gameId: "crate-quest" }, { partyId, gameId });
```

Party server routes (`server/app/src/remix.ts`): `GET /games/:id/remix-info`,
`POST /games/:id/remix`, `GET /parties/:id/remix`. Web: `/remix/:gameId`
(remix page, Remixes tab) and the lobby banner.

Tests: `make remix-test` (3-generation chain, unpublished and deleted
originals, license block); routes in `make app-test`; the Director's opening
in `make director-test`; the browser flow in `make party-e2e`
(`app/web/tests/party-e2e/remix.e2e.spec.ts`).
