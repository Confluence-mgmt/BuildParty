# 0004: How borrowed code is vendored, pinned and checked

- Status: accepted (T-03 worker's call; Mike can overrule)
- Date: 2026-12-17

## Context

The brief asks for unchanged, pinned, licensed copies of Summer, Genex and
OpenGame parts. Two facts shaped the layout: Summer's 18 templates live in
separate repos (Summer's main repo holds only pin manifests), and together
they are about 2.5 GB, with single templates up to 900 MB.

## Decision

1. `vendor/sources.json` pins every source to a full commit SHA, with its
   license, the upstream paths we take and a policy.
2. `vendored` sources are committed under `vendor/<name>/`, mirroring
   upstream paths. `vendor/manifests/<name>.tsv` records each file's git blob
   id. Tests prove the files match the manifest (offline) and the manifest
   matches the pinned commit (`git fetch --filter=blob:none`, no blobs).
3. `on-demand` sources (big templates) are not committed.
   `scripts/vendor/sync.sh fetch <name>` puts them in their `vendor/` path,
   which `.gitignore` excludes. Same pin, same license rules.
4. Committed templates: the three small ones that pass on stock Godot
   (`3d-city-kit`, `3d-fps-old-school`, `3d-procedural-road-world`, under
   1 MB in all). They give CI a template to import without network.
5. `.claude/skills/` is generated from vendor by
   `scripts/vendor/build_skills.py`: upstream text plus a header
   (attribution, tool mapping, stub notes). A test fails if it drifts.
6. Licenses allowed: MIT, Apache-2.0, BSD-2/3-Clause; CC0-1.0 and CC-BY-4.0
   for art assets only. A source with no LICENSE file upstream is left out
   even if a manifest claims a license.

## Consequences

- Workers creating a game from a big template run one fetch first (T-05/T-06).
- Changing a pin = edit `sources.json`, `sync.sh fetch <name>`, rebuild
  skills, update `vendor/LICENSES.md`; the tests catch any step missed.
- The upstream check needs network in CI (GitHub Actions has it).
