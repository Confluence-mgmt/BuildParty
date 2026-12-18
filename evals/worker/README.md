# Worker eval tasks

Hidden tasks for the worker eval suite. Read `docs/features/worker-eval.md`
first. Workers never see this folder.

## Add a task

1. Make `tasks/<id>/task.json` (copy a neighbour): `base` from
   `bases.json`, `kind`, `mechanic`, the friend-style `request` (do not quote
   the verifier's labels), 1 to 6 `acceptance` lines with an `evidence`
   type, `origin`.
2. Bug fix: plant the bug in a prepared copy and save it as `setup.diff`.
3. Prepare a copy and write the reference solution in it:
   `cd tools/worker-eval && node bin/worker-eval.mjs prepare --task <id> --out /tmp/ref`
   then edit `/tmp/ref`, then
   `node bin/worker-eval.mjs make-diff --from <base copy> --to /tmp/ref --write evals/worker/tasks/<id>/reference/changes.diff`.
4. Write `verifier/check.gd` (`extends RefCounted`, `func run(v) -> void`)
   using `tools/worker-eval/godot/eval_api.gd`. Check behaviour, not code.
5. `node bin/worker-eval.mjs validate --tasks <id>` must say it fails on the
   base and passes on the reference. Then `npm test`.
