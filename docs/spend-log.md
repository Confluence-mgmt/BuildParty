# Live spend log

Every paid live run (real Anthropic models) goes here: date, suite, task,
cost, result. `ci` stays dry with mocked models and costs $0.

Mike's line: **$300 total** of Anthropic API credits for live testing (raised from $200 on Dec 19, 08:02 UTC; hard stop $290).
**Stop at $290** and tell the coordinator (was $180 under the $200 line).

| Date | Suite | Task | Cost (USD) | Result |
|---|---|---|---|---|
| 2026-12-17 | studio (batch 1: mushrooms, crate-doors, robot-swarm) | T-08b | 13.78 | sandbox never started on GitHub runners; no task accepted |
| 2026-12-17 | studio (batch 2: crate-plates) | T-08b | 4.73 | Godot exit leak report counted as an error; no task accepted |
| 2026-12-17 | studio (batch 3: robot-arena-2) | T-08b | 3.36 | worker copy hidden by bind order; no task accepted |
| 2026-12-17 | studio (batch 4: crate-doors-3, robot-swarm-3) | T-08b | 10.08 | playtests stuck on title menus; no task accepted |
| 2026-12-17 | studio (batch 5: crate-doors-4, robot-swarm-4) | T-08b | 9.32 | worker tests broke the build gate; no task accepted |
| 2026-12-17 | studio (batch 6: crate-doors-5, fox-rooftops-5, robot-swarm-5) | T-08b / T-08c | 10.92 | crate 1 of 8 tasks accepted (first ever), fox 0 of 8, robots stopped at the $0 baseline |
| 2026-12-17 | question flow (unmetered, batches 1 to 6) | T-08b | about 11 (estimate) | not metered; under $1 a run |
| 2026-12-17 | studio (batch 7: crate-doors-6, fox-rooftops-6, robot-swarm-6; runs 50167739827, 50167743382, 50167746876; $4 cap each) | T-08b | 10.82 | 0 of 15 tasks accepted; robots passed the baseline |
| 2026-12-17 | question flow (unmetered, batch 7) | T-08b | about 3 (estimate) | not metered; under $1 a run |
| 2026-12-18 | worker-eval (baseline sweep, 26 tasks, main 887c7af, run 50216997114, $15 cap) | T-54 | 10.95 | pass@1 50% (13 of 26), solved 100%; gates recall 21%; T-54b reuses this baseline |
| 2026-12-18 | world (run 50238491531, T-47 real path, 1 of 4 changes started) | T-47 | at most 2 (task cap; artifact not readable from the worker sandbox) | the first change ("make jumps higher") did not land within 15 min; no outcome line reached the job log, so worker lines and a 12-min wall limit were added |
| 2026-12-18 | world (run 50241843087, T-47 live run 2, head 787b5de) | T-47 | 0 | the worker child refused (isolation probe failed on the runner), no model call; see docs/progress/T-47.md |
| 2026-12-18 | worker-eval (branch sweep run 50217187185, cancelled after ~13 min) | T-54b | 2.50 | estimate (no metered total; cancelled to add demo traps before measuring); re-run as 50231179263 |
| 2026-12-18 | worker-eval (branch sweep run 50231179263, 8760a71) | T-54b | 14.53 | T-54b worker eyes: pass@1 0% of 26 (every task blocked at self_check_failed: the worker's check() could not find Godot in the runner; the verifier says 26/26 solved) |
| 2026-12-19 | world (diagnostic run 50427840210, T-54e) | T-54e | 0 | refused before any model call: the probe said `mount: /: can't find UUID=...` (jail.sh read the runner's /etc/fstab); fixed with `mount -T <empty fstab>` |
| 2026-12-19 | world (run 50430526856, cancelled) | T-54e | 0 | cancelled before any worker started (superseded by the read-only bind remount fix) |
| 2026-12-19 | worker-eval (sweep run 50430524889) | T-54e | 0 | stopped by the $0 tools preflight (infra_error, exit 70): `mount: /: mount point not mounted or bad option`; fixed with `remount,bind,ro` |
| 2026-12-19 | world (T-47 live test 2, run 50431727919, 0b4394f) | T-54e | 1.07 | 4 of 4 real changes passed every gate (build, playtest, reviewer, merge) and went live on the server and 2 of 3 friends; Ben's client stayed 2 patches behind (live-patch sync bug, fixed in T-54e) so the e2e timed out |
| 2026-12-19 | world (T-47 live test 2 re-run, run 50436015136, 925b289) | T-54e | 0.90 | **PASSED**: three friends, 4 of 4 real worker changes live on the server and every client (about 2 min each from request to live), playtest round and server restart kept every change |
| 2026-12-19 | worker-eval (sweep run 50430840567, 0b4394f, $15 cap) | T-54e | 9.91 | pass@1 **96%** (25 of 26, baseline 50%); gates precision 96%, recall 81%; 1 false accept (brario-brick-ground) |
| 2026-12-19 | worker-eval (set-judge run 50447009851, T-95 branch, $5 cap) | T-95 | 5.17 | real reviewers on the 64-attempt wrong-change set (40 judged, cap hit): classic precision 80% recall 27%, code-first precision 100% recall 40%; no reviewer meets the bar |
| 2026-12-19 | worker-eval (blind contract smoke run 50456092279, $0.60 cap) | T-95 | 0.24 | 2 contracts (the cap skipped the rest: bug, fixed); pipeline checked end to end |
| 2026-12-19 | worker-eval (blind contracts v1, run 50461173602, $4.70 cap) | T-95 | 3.55 | 26 of 26 contracts by the lead model from the request alone; set replay precision 96%, recall 85% |
| 2026-12-19 | worker-eval (blind contracts v2 prompt, run 50465433579, $5 cap) | T-95 | 3.69 | 26 of 26; set replay precision 100%, recall 92% (2 arena references rejected); prompt tuned on v1's misses. Step 4 total $7.48, over the task's $5; blind-contract budget raised to $15 by the coordinator at 08:03 UTC |
| 2026-12-19 | world (T-94 party run 1 try 1, run 50443800680, f79fd7a) | T-94 | 0.80 | not counted: the first version built (2 of 2 real tasks passed) and all three friends joined, then the test missed the buddy's question (a live call-out model words it its own way); test fixed |
| 2026-12-19 | world (T-94 party run 1, run 50445336320, 5dc9dea) | T-94 | 0.78 | FAIL: both real build tasks passed their gates, but the party marked "Core loop" failed after them (not merged), so the build stopped at 1 of 8 and the world took no requests |
| 2026-12-19 | world (T-94 party run 2, run 50446531510, a1b7b0e) | T-94 | 5.47 | PASS (arena): 8 of 8 real build tasks merged ($4.45, 34.5 min); "enemies slower" live in 4.8 min, heart pickup in 10.8 min; over the $4 cap, so from run 3 the first version is published after 4 tasks |
| 2026-12-19 | world (T-94 party run 3, run 50453417140, 3795e55) | T-94 | 2.51 | FAIL (open-world): first version after 4 real tasks (4 of 4 merged, 23.8 min) published, Ana joined, Ben's client never joined the world (cause unread; Net lines now logged) |
| 2026-12-19 | world (T-94 party run 4, run 50456359308, 701f92c) | T-94 | 0.93 | FAIL (platformer): "Core loop" passed its gates, merge queue refused it (worker edited the kit's GUT test; the game has no GUT). Queue fixed |
| 2026-12-19 | world (T-94 party run 5, run 50457207622, 19a3592) | T-94 | 3.10 | FAIL (arena, together): first version 4 of 4 in 15.4 min ($1.98); "swarm bigger" merged, but one friend's client gave up catching up on live patches |
| 2026-12-19 | world (T-94 party run 6, run 50460511033, 1740e21) | T-94 | 1.61 | FAIL (open-world): 3 of 4 first-version tasks merged when the 25-min cap hit |
| 2026-12-19 | world (T-94 party run 7, run 50463296318, 5303d4e) | T-94 | 2.91 | FAIL (platformer, together): first version 3 of 3 in 10 min; "much higher" live in 5.9 min; "a bit lower" rejected by the reviewer twice (weak demo) |
| 2026-12-19 | world (T-94 party run 8, run 50465624047, 53ccbf1) | T-94 | 1.21 | FAIL (arena): "Core loop" rejected by the reviewer on both of its 2 attempts |
| 2026-12-19 | world (T-94 party run 9, run 50466791751, b5deb41) | T-94 | 1.61 | FAIL (open-world): first version 3 of 3 in 18.6 min; the second friend's 3D client did not join within 2 min (still booting) |
| 2026-12-19 | world (T-94 party run 10, run 50470054614, a92aa12) | T-94 | 3.68 | FAIL (platformer): first version 3 of 3 in 12.6 min; score counter live in 3 min; big coin parked after a clash with a background plan task (queue fixed). Series 1: 1 of 10 |
| 2026-12-19 | world (T-94 series 2 run 1, run 50472877039, f02356c) | T-94 | 2.27 | PASS (platformer): first version 3 of 3 in 10.4 min; both requests live in 3.1 and 4.7 min; 21.8 min idea to done |
| 2026-12-19 | world (T-94 series 2 run 2, run 50475170956, ec6106b) | T-94 | 2.46 | FAIL (arena): first version 3 of 3 in 13.9 min; "enemies slower" merged, but every client timed out downloading the patch and the world server crashed on the next one |
| 2026-12-19 | world (T-94 series 2 run 3, run 50478252281, 60ace73) | T-94 | 1.51 | FAIL (open-world): "Core loop" rejected 3 times by the classic reviewer on style colours although it played end to end |
| 2026-12-19 | world (T-94 series 2 run 4, run 50479941654, 31a8a51) | T-94 | 2.99 | PASS (platformer, code-first reviewer): first version 3 of 3 in 9.0 min; spring pad live in 4.4 min, "make it more fun" in 2.2 min |
| 2026-12-19 | world (T-94 series 2 run 5, run 50481851422, a6aa6df) | T-94 | 2.54 | FAIL (arena, together): the first ask was still building at 10 min beside two background plan tasks; the second never started |
| 2026-12-19 | world (T-94 series 2 run 6, run 50484463318, 6d5c00a) | T-94 | 1.49 | FAIL (open-world): first version 3 of 3 in 20.1 min; the phone friend's 3D client was not in the world after 4 min on the shared runner |
| 2026-12-19 | world (T-94 series 2 run 7, run 50488160803, 6aa6ce7) | T-94 | 2.35 | PASS (platformer, together): first version in 8.5 min; both conflicting asks live in about 6 min |
| 2026-12-19 | world (T-94 series 2 run 8, run 50490078806, 21824c2) | T-94 | 2.87 | PASS (arena): first version in 17.7 min; blue hero and "less hard" live in 6.3 and 5.2 min |
| 2026-12-19 | world (T-94 series 2 run 9, run 50493592576, bd9a55b) | T-94 | 1.58 | FAIL (open-world): the phone friend's 3D client waited 2.5 min for WebGL (tabs shared one GPU process; test fixed) |
| 2026-12-19 | world (T-94 series 2 run 10, run 50497273725, a19442e) | T-94 | 2.78 | PASS (platformer): score counter and big coin live; series 2 = 5 of 10 |
| 2026-12-19 | world (T-94 series 3 run 1, run 50500086516, ae7f8ad) | T-94 | 2.32 | PASS (platformer): 17.9 min idea to both changes live |
| 2026-12-19 | world (T-94 series 3 run 2, run 50502104798, 722f591) | T-94 | 3.13 | PASS (arena): first playable 14.6 min, both requests live; job red on temp-dir cleanup only (fixed) |
| 2026-12-19 | world (T-94 series 3 run 3, run 50505823337, 77b591a) | T-94 | 3.40 | FAIL (open-world): build 3/3 $1.36; two workers hit 12-min wall after 3D clients joined (spend of killed workers not reported; ~$2 est.) |
| 2026-12-19 | world (T-94 series 3 run 4, run 50509539166, 3353a4d) | T-94 | 2.51 | PASS (platformer): 15.1 min idea to both changes live |
| 2026-12-19 | world (T-94 series 3 run 5, run 50511561327, 38dd03b) | T-94 | 2.53 | PASS (arena): 22.9 min idea to both clashing changes live |
| 2026-12-19 | world (T-94 series 3 run 6, run 50514135918, d5f3239) | T-94 | 2.80 | FAIL (open-world): build 3/3 $1.36; worker CPU-starved after 3D clients joined (killed workers report no spend; est.) |
| 2026-12-19 | world (T-94 series 3 run 7, run 50518120344, 5cf1d2d) | T-94 | 1.58 | PASS (platformer): 13.6 min idea to both clashing changes live |
| 2026-12-19 | world (T-94 series 3 run 8, run 50520837325, d4bd523) | T-94 | 2.03 | PASS (arena): 21.5 min idea to both changes live |
| 2026-12-19 | world (T-94 series 3 run 9, run 50523595952, 4689161) | T-94 | 1.63 | FAIL (open-world): build 3/3 $1.63 live; test client screenshot timed out (runner CPU) before requests |
| 2026-12-19 | world (T-94 series 3 run 10, run 50526453283, 215f7d5) | T-94 | 1.66 | PASS (platformer): 15.2 min idea to both changes live |
| 2026-12-19 | world (T-96 live models run 1, run 50531354936, 8bc23c3) | T-96 | 0.35 | FAIL (platformer): build waited for the host's go-ahead on the usage card (test never said yes); role models $0.35, no worker spend |
| 2026-12-19 | world (T-96 live models run 2, run 50534439945, 7b33799) | T-96 | 3.78 | FAIL (platformer): live plan had no core-loop task; task 3 hit its cap, no first version in 25 min (workers $3.44, roles $0.34) |
| 2026-12-19 | world (T-96 live models run 3, run 50537846238, 2baaa30) | T-96 | 1.65 | FAIL (arena): task 3 (upgrade choice screen) hit the 12-min wall, no first version (workers $1.29, roles $0.36) |
| 2026-12-19 | world (T-96 strict run 1, run 50543481047, 3c7d848) | T-96 | 2.84 | FAIL (platformer): speed request rejected by reviewer on unprovable regression checks the call-out model added (workers $2.49, roles $0.35) |
| 2026-12-19 | world (T-96 strict run 2, run 50545711332, 4b8500d) | T-96 | 1.55 | FAIL (arena): test voted option a, got the 3D kit (workers $1.20, roles $0.35) |
| 2026-12-19 | world (T-96 strict run 3, run 50548158056, 3afa969) | T-96 | 1.67 | FAIL (platformer): jump request not done within the 10-min wait (workers $1.31, roles $0.36) |
| 2026-12-19 | world (T-96 strict run 4, run 50550715566, 58c847c) | T-96 | 3.10 | FAIL (arena, bar bug): both requests live and the speed was measured; the bar could not read a dark blue (workers $2.71, roles $0.39) |
| 2026-12-19 | world (T-96 strict run 5, run 50553694238, 4e00f07) | T-96 | 0.36 | FAIL (platformer): live realize recommended the puzzle kit and 1 player; build stopped (roles $0.36, no worker spend) |
| 2026-12-20 | world (T-96 strict run 6, run 50557078059, ca7959d) | T-96 | 2.94 | FAIL (arena): plan contract's invented ceiling refused "enemies faster" (workers $2.58, roles $0.36) |
| 2026-12-20 | world (T-96 strict run 7, run 50559454215, 1686827) | T-96 | 2.83 | FAIL (platformer, bar bug): both asks live, speed measured; the object check missed the kit's bounce block (workers $2.47, roles $0.36) |
| 2026-12-20 | world (T-96 strict run 8, run 50561530524, ef2caa2) | T-96 | 1.60 | FAIL (arena): wrong kit (buddy card dropped the genre) (workers $1.24, roles $0.36) |
| 2026-12-20 | world (T-96 strict run 9, run 50563239206, eec3f6f) | T-96 | 3.09 | FAIL (platformer): change took the restart path; clients reloaded onto the new base before it was served (404) and never came back (workers $2.73, roles $0.36) |
| 2026-12-20 | world (T-96 strict run 10, run 50568623286, 5174c2f) | T-96 | 2.40 | PASS (arena): first strict pass, both asks measured live (workers $2.03, roles $0.37) |
| 2026-12-20 | world (T-96 clean run 1, run 50571743896, 69fb35d) | T-96 | 0.35 | FAIL (platformer): wrong kit, realize flow recommended the racer (roles $0.35, no worker spend) |
| 2026-12-20 | world (T-96 clean run 2, run 50574425555, f4c30ca) | T-96 | 2.49 | FAIL (arena): shield pickup request hit the 12-min worker wall (workers $2.11 metered, roles $0.38) |
| 2026-12-20 | world (T-96 clean run 3, run 50577516381, 4659605) | T-96 | 2.43 | PASS (platformer): both asks measured live (workers $2.06, roles $0.37) |
| 2026-12-20 | world (T-96 clean run 4, run 50579588713, 4c50c21) | T-96 | 2.63 | PASS (arena): both asks measured live (workers $2.26, roles $0.37) |
| 2026-12-20 | world (T-96 clean run 5, run 50583088801, 66c749c) | T-96 | 2.55 | FAIL (platformer): Core loop refused 3 times by a plan contract that fixed level positions (workers $2.19, roles $0.36) |
| 2026-12-20 | world (T-96 clean run 6, run 50584707262, 9341f24) | T-96 | 3.13 | PASS (arena): both asks measured live (workers $2.75, roles $0.38) |
| 2026-12-20 | world (T-96 clean run 7, run 50587178734, a45359c) | T-96 | 1.55 | FAIL (platformer): Core loop refused by a plan contract that fixed level positions, 2nd time (workers $1.19, roles $0.36) |
| 2026-12-20 | world (T-96 clean run 8, run 50588286209, 8262b92) | T-96 | 2.48 | PASS (arena): both asks measured live (workers $2.11, roles $0.37) |
| 2026-12-20 | world (T-96 clean run 9, run 50591191312, 3bb63a8) | T-96 | 3.36 | FAIL (platformer): Core loop refused by a plan contract that fixed level layout, 3rd time (workers $3.00, roles $0.36) |
| 2026-12-20 | world (T-96 clean run 10, run 50593559066, cda7501) | T-96 | 1.94 | PASS (arena): both asks measured live (workers $1.57, roles $0.37) |
| 2026-12-20 | world (T-96 platformer check run 1, run 50596562018, 82e4065) | T-96 | 1.98 | PASS (platformer): both asks measured live (workers $1.62, roles $0.36) |
| 2026-12-20 | world (T-96 platformer check run 2, run 50598602945, 2683fc1) | T-96 | 2.02 | FAIL (platformer): reviewer refused a jump change over an invented call-out check (workers $1.65, roles $0.37) |
| 2026-12-20 | world (T-96 platformer check run 3, run 50600503901, 1e22586) | T-96 | 3.19 | FAIL (platformer): key-door request passed gates, sent back to redo after a plan task changed the same files; test gave up waiting at 5 min (workers $2.83, roles $0.36; redo unmetered) |
| 2026-12-20 | world (T-96 platformer check run 4, run 50603051937, c8c2e21) | T-96 | 2.56 | FAIL (platformer): spring-pad request redone after a plan task changed the level file; run-faster request queued behind it past the 13-min wait (workers $2.20, roles $0.36; killed worker unmetered) |
| 2026-12-20 | world (T-96 platformer check run 5, run 50605806725, 7368ba9) | T-96 | 3.26 | FAIL (platformer, test bug): walk-slower live in every world but the test patch floor ignored an earlier restart (workers $2.91, roles $0.35) |
| 2026-12-20 | world (T-98 void run, run 50611463297, 9b3bc76) | T-98 | 0.14 | VOID: test used pre-UI-3 Board selectors; stopped at the merged-card vote (roles $0.14) |
| 2026-12-20 | world (T-98 re-run 1, run 50612668447, bf0d5cb) | T-98 | 3.23 | PASS (platformer s5): key door and bigger hero, both first try (workers $2.87, roles $0.36) |
| 2026-12-20 | world (T-98 re-run 2, run 50614887390, 7fb8dc9) | T-98 | 2.19 | PASS (platformer s7): spring pad and faster hero, both first try; plan worker paused while each ran (workers $1.82, roles $0.37) |
| 2026-12-20 | world (T-98 re-run 3, run 50617014868, 830ad1b) | T-98 | 2.00 | PASS (platformer s9): orange background and slower hero, both first try; plan worker paused while each ran (workers $1.64, roles $0.36) |

**Total metered: $255.70** over 86 paid runs (from [PROGRESS.md](PROGRESS.md),
T-08b notes), plus about $16.50 unmetered or estimated. Treat cumulative spend as about
**$272** against the $300 line (raised by Mike, Dec 19 08:02; hard stop $290).

Paid studio batches are **paused** (coordinator, 23:00 UTC Dec 17): resume
only after T-54b (worker eyes) and T-54c (code-first reviewer) merge, and
run them through the T-54 eval suite's harness.

Rows come from the run's metered `cost` (the harness result JSON or the
workflow summary). Dry runs and $0 baselines are not logged.
