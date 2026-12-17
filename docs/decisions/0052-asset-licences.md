# 0052: asset licence classes and the library-first catalog

Status: accepted (T-52, orchestrator call from Mike's Dec 17 direction:
"no one should build from scratch", aggregate the free libraries so a party
picks an asset and changes it). Reversible for sources; the classes are
what later tasks (T-52b publish and remix checks, UI-8 asset browser) build on.

## Why classes

BuildParty remixes copy a game's whole folder, and the gallery serves it to
anyone. So an asset's licence decides where it may go, not just whether it
may be used. Every catalog card and every imported asset carries one class.

| Class | Licences | Where it may go |
|---|---|---|
| **A**, remixable | CC0 1.0; SIL OFL 1.1 for fonts only | Any game, the gallery, every remix. Credit optional (we still list it) |
| **B**, credit | CC-BY 3.0 or 4.0 with a named author | Any game, if the credit line is shown. The line is stored per asset (TASL: title, author, link, licence) and carried into the credits data, the recipe and the remix chain (T-52b wires the last two) |
| **C**, private only | Fab Standard, Mixamo, paid packs, user uploads | Only a private, non-remixable game that is not in the gallery. Never mirrored by us (no redistribution); arrives only as the owner's own upload (T-52b) |
| **X**, refused | Any NC, ND, SA, GPL/LGPL/AGPL art, no or unknown licence, NoAI when a model would edit the asset | Never imported or indexed |

Rules the classifier (`server/assets/catalog/licence.ts`) follows: refusal
wins (a "CC0, NonCommercial" text is X, and so are "all rights reserved",
"personal use", "no derivs" wordings); a text naming two licence families
("CC0 models, CC-BY textures") is X, and so is a pack whose licence files
disagree; anything it does not recognise is X;
CC-BY needs a version (3.0 or 4.0) and an author to credit; OFL outside a
font is X. SA is refused because share-alike would bind the whole game and
every remix to that licence.

## Sources (checked 2026-12-17)

| Source | Licence | How we mirror | Terms we follow |
|---|---|---|---|
| Kenney (kenney.nl) | CC0, credit optional, no logo use | Pack page, its zip link (kenney.nl only), cached and pinned | Polite: one request per pack, 250 ms apart, cached after |
| Quaternius (quaternius.com) | CC0 | Pack page zip link, or a pinned `download` URL per pack in `sources.json`; packs without either are skipped with a note | Same |
| Poly Haven (api.polyhaven.com) | CC0 assets; the live API needs a unique User-Agent and users told the assets came from Poly Haven | `GET /assets?type=all`, `GET /files/{id}`, 1k glTF models and 1k PNG maps | One generic User-Agent on every request (`BuildParty-AssetCatalog/1.0 (+docs link)`); every Poly Haven card carries "Assets from Poly Haven (polyhaven.com), CC0", listed in the game's credits |
| ambientCG (ambientcg.com/api/v3) | CC0 | `GET /api/v3/assets?type=material`, the 1K-PNG zip per material | Same User-Agent, cached |

The User-Agent names the product and its docs page, never a person, party or
email. Downloads are cached by URL and their sha256 is pinned in
`server/assets/catalog/catalog.lock.json`, committed, so every machine
checks the same bytes; a later different answer is refused until a person
deletes the pin.

## Search

Keyword search with a small synonym table, plus Haiku 5.5 query expansion
and re-rank when real models are on (`BUILDPARTY_MODELS=live` and a key).
Claude only, so no embedding vendor and no vector store; the catalog is
small enough (thousands of cards) for keyword scoring in memory. `ci` is dry:
the model is mocked.

## Alternatives not taken

- **Sketchfab, Freesound, OpenGameArt CC-BY**: class B is supported, but
  Sketchfab and Freesound originals need each user's OAuth login, and
  OpenGameArt has no API and mixed licences per file. Phase 2.
- **Fab and Mixamo in the catalog**: their licences forbid redistributing
  raw files and Fab has no public API, so they can only be class C uploads.
- **Generation first** (the T-25 router alone): slower, costs money, and
  3D GameDev Arena found more generated content did not improve looks. The
  router stays as the fallback, keyless placeholder last.
- **Embeddings** (Voyage, OpenAI): a second vendor and key for little gain
  at this size.

## Consequences

- `agents/asset-maker/AGENT.md` drops "never download art": the agent
  searches the library first, through the catalog only.
- `.buildparty/assets.json` gains an optional `library` list (version stays
  1); `.buildparty/credits.json` is written on every import.
- T-52b enforces classes at publish and remix and adds bring-your-own (C).
