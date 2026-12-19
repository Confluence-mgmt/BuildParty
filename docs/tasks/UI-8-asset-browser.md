# UI-8: "pick a character, then change it": asset browser + real style frames

Repo: Confluence-mgmt/BuildParty ONLY. Set BP_TASK=UI-8. Allowed protected paths: none.
Rules: follow /mnt/project-files/build-process/m6-ui/README.md and /mnt/project-files/build-process/STANDING-RULES.md.
UI wave. Start after UI-1, UI-3, T-52, T-52c and T-26f merge (T-26f lets library 3D models run in live worlds). Research: the art-and-roles research, AL-3 and AL-4.

Files you own:

- app/web/party/src/assets-browser/ (new)
- the Board card type for an asset pin (additive)
- the art director's style-frame step (switching to kitbash frames)
- docs/features/asset-browser.md

## Do

1. **Asset browser panel** in the Party Room.
   - A grid with filters for kind, style and licence, and search through T-52.
   - "Start from this" pins an asset to the Board as a card that friends vote on, using UI-3 votes.
   - "Change these things" opens a task for the Asset Scout (T-53 if merged, otherwise the generic worker):
     - a palette remap (deterministic for 2D, material colours for 3D);
     - a swap;
     - a reference-based edit, only if a generation key exists. It is off now.
2. **Real style frames** (AL-4). The art director picks 3 library packs that fit each style option and renders a kitbash scene in headless Godot (sandbox.runGodot) as the style frame. A generated frame is used only when no pack fits and a key exists. A keyless run yields 3 real frames at $0.
3. Phone first. Follow the UI rules.

## Done when

- `ci` is green.
- Playwright: browse, pin, vote, open a change task. A keyless run yields 3 kitbash style frames.
- Screenshots are in the PR. Docs are written. PROGRESS.md marks UI-8 done.
