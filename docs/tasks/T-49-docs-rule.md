# T-49: make "document everything" a repo rule

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=T-49. Allowed protected paths: none.
Milestone M7 (Mike's Dec 17 directives). Runs alongside everything else because
it touches docs and agent prompt files only.

Files you own:

- CLAUDE.md (the docs section only; keep it under about 100 lines)
- docs/README.md, docs/features/, docs/architecture.md, docs/spend-log.md
- docs/launch.md: only the "Needs Mike" section, created if missing; T-44 owns the rest
- .claude/agents/reviewer.md (the in-product reviewer prompt's docs-check
  line was in the brief; see the amendment below)
- tests/test_docs.py (the docs checks), docs/tasks/README.md and
  docs/decisions/README.md (sub-indexes)

## Do

1. **CLAUDE.md:** add the standing rules from
   `build-process/STANDING-RULES.md`, in short form: document everything;
   Mike is always away, so park Mike-only items in docs/launch.md "Needs
   Mike"; log live spend in docs/spend-log.md and stop at $180 of the $200
   line; borrow first.
2. **docs/README.md:** an index of every doc. Add a `ci` check that fails when
   a markdown file under docs/ isn't linked from the index.
3. **docs/features/:** one page per shipped area, written from the code and the
   merged PRs as they stand now: party, board, buddies, director, realize,
   harness, gates, live-world, hot-reload, call-outs, persistence, accounts,
   gallery, remix, safety, budget/usage, assets, observability, backups. Each
   page has 5 sections: what it does, how it works (with key files), how to
   test it (make targets), limits, and borrowed from. Keep each page short.
   Accuracy matters more than length.
4. **docs/architecture.md:** a one-page system map that states the netcode
   decision plainly. Games use Godot's built-in WebSocket multiplayer behind
   the Net module, and Colyseus runs only the party room. Link the M3 decision
   doc.
5. **docs/spend-log.md:** a table header, plus the past live runs
   reconstructed from PROGRESS.md (T-08 live runs).
6. **Reviewer:** both our dev reviewer agent and the in-product reviewer prompt
   fail a PR or task that changes user-visible behaviour or architecture
   without a docs update, and must name the missing page.

## Acceptance checks (each one is a test in `tests/test_docs.py`)

- Every markdown file under docs/ is linked from docs/README.md, or from a
  README.md in its own folder that docs/README.md links.
- Every link in docs/README.md points at a file that exists.
- Each listed feature page exists and has the 5 sections.
- docs/architecture.md states the netcode decision and links decision 0018.
- docs/spend-log.md has the table header and a total.
- CLAUDE.md states the four standing rules and stays under 100 lines.
- `.claude/agents/reviewer.md` carries the docs check. The in-product
  reviewer gate is code-blind and gets no docs line; decision 0049 records
  why (the test checks the decision says so).

## Done when

- `ci` is green with the docs-index check.
- Every listed feature page exists and is accurate (the reviewer spot-checks 3
  of them against the code).
- PROGRESS.md marks T-49 done.

## Amendment (worker, pending the orchestrator's OK)

The brief also asked for a docs-check line in the in-product reviewer prompt
(`server/gates/agents/reviewer/AGENT.md`). That gate is code-blind (decision
0007) and never sees files, so it cannot check docs, and the line would only
fail more party tasks. Decision 0049 records this; the orchestrator was asked
to confirm. If it says no, a follow-up adds the line.

## Out of scope

- docs/launch.md beyond the "Needs Mike" section (T-44).
- Any code or CI workflow change.
