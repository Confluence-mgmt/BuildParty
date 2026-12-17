# server/remix (T-30)

Remix a published game: a new game repo made from ONE scrubbed snapshot of the
published version (no history: only what the public export holds, recipe
scrubbed with the gallery's `scrubFile`), a frozen credit chain, the license
block, remix counts, and "start from their world" (only the save frozen with
the published version). Decisions: `docs/decisions/0030-remix.md`,
`docs/decisions/0030b-remix-snapshot.md`.

```ts
import { createRemix, creditChain, remixesOf, remixInfo, copyWorld, PublishedWorlds, remixExportGuard, FilePublications } from "../remix/src/index.ts";
const published = new FilePublications(gamesDir).get; // in tests; the party server passes gallery.published
remixInfo(games, "crate-quest", published);           // page data: chain, remixCount, remixes, blockers
const { gameId } = createRemix(games, published, { gameId: "crate-quest" });
creditChain(games, gameId, published);                // [{ gameId, title, authors, status: "ok" | "removed" }]
const snaps = new PublishedWorlds(games.root);           // frozen saves, one per published version
copyWorld(worlds, games, snaps, published, { gameId: "crate-quest" }, { partyId, gameId });
remixExportGuard(games, gameId);                       // the export's recipe scrub for a remix's own party
```

Party server routes (`server/app/src/remix.ts`): `GET /games/:id/remix-info`,
`POST /games/:id/remix`, `GET /parties/:id/remix`. Web: `/remix/:gameId`
(remix page, Remixes tab) and the lobby banner.

Tests: `make remix-test` (3-generation chain, unpublished and deleted
originals, license block); routes in `make app-test`; the Director's opening
in `make director-test`; the browser flow in `make party-e2e`
(`app/web/tests/party-e2e/remix.e2e.spec.ts`).
