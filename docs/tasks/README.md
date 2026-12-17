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

- [T-54c](T-54c.md): code-first reviewer (must/should tiers, palette CIEDE2000, per-criterion evidence)
