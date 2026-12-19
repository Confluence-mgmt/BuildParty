# UI-4: plan approval + build lanes

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-4. Allowed protected paths: none.
Rules: follow /mnt/project-files/build-process/m6-ui/README.md "Rules for every UI task" and the hybrid spec /mnt/project-files/ui-redesign/hybrid-ui-spec.md.
Wave 2b. Start after UI-1 and T-48 merge, and ideally after T-47, so the lanes show real status.

Files you own:

- the plan-approval layout (NowPanel plan), outside T-48's usage text
- the build-lanes screen
- the ready-check logic in packages/board and the PartyRoom (additive protocol)

Use T-48's UsageNote as it is. Render the lane and task state that T-47 and the harness produce; don't change the server build wiring.

## Do (spec section 4, rows 6 and 7)

1. **Ready-check (server).** Each member taps "I'm in". The host can Lock it in, at any time or once everyone is in, depending on the mode (the leader mode uses the leader), or Send back with a note to the Producer (T-14 revise path). Lock it in triggers the existing approvePlan.
2. **Plan view.** 3 to 6 LaneCards (owner colour, one-line goal, task count) with an ETA ("about 8 min", using the harness estimate if there is one, otherwise a heuristic). Add the ReadyCheck row and the UsageNote (T-48).
3. **Build view.**
   - Kanban columns Queued, Building, Testing and Ready, made of LaneCards.
   - Each card shows the agent avatar in the owner's colour, a one-line status, a mini progress bar, and a ChangesChip that opens a plain-language list. Generate that list from the task's diff summary (T-47 evidence), not raw code.
   - Testing shows "Playtest bot passed" from the gates.
   - A live preview sits on the right at 40% on desktop, and as a tab on phone.

## Done when

- `ci` is green.
- Server tests for the ready-check in every mode, including send back.
- Playwright: 3 contexts tap "I'm in", the host locks it in, and the lanes move through the columns (dry workers).
- Screenshots are in the PR. PROGRESS.md marks UI-4 done.

Note (standing rule 8): "PROGRESS.md marks UI-4 done" means docs/progress/UI-4.md says so.
