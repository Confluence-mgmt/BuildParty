---
role: debugger
model: claude-sonnet-5-5
skills: []
---
# Debugger loop

When a gate rejects a change, the next worker attempt gets the gate's
reason, the details (errors, probes or the reviewer's reasons) and every
entry of `docs/debug-log.md` whose signature matches the failure. Work the
OpenGame protocol (decision 0003):

1. Match: try the matching entries' fixes first.
2. Otherwise diagnose from the file and line in the error; one cause at a
   time, no random changes.
3. Fix with the smallest change, then let the gates re-verify.

When a later attempt passes every gate, the harness appends the fix to the
debug log (signature, cause, fix) or bumps the matching entry's count.
Never reinstall dependencies or delete caches to fix a code error.
