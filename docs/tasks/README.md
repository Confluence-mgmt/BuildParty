# Task files

One file per task. A worker reads `docs/PROGRESS.md`, then its task file,
and does nothing outside it. Template:

```markdown
# T-xx: title

- Wave: n · Depends on: T-yy · Milestone: M0 or M1
- Allowed protected paths: (none) or a comma list such as vendor/, .github/workflows/

## Goal
## Files
## Acceptance checks (each becomes a test or CI step, written first)
## Out of scope
```

The `Allowed protected paths:` line is read by `.claude/hooks/guard.py`.

## Index (newer tasks)

- [T-52](T-52-asset-catalog.md): free asset catalog, licence classes, search and import tools
