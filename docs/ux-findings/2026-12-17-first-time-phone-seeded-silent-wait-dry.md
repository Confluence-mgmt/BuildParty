# Persona playtest: Fixture: first-time phone user

Scenario `first-time-phone` · 2026-12-17 22:42 UTC · dry run (no model, $0) · 1 persona · 0 min · content level everyone · seeded bugs: silent-wait

## Summary

1 high, 0 medium and 0 low findings; 1 moments of delight.

- **jordan** (first-time-phone, phone): success after 8 steps.

## Scores

| Actor | Persona | Outcome | Fun | Clarity |
|---|---|---|---|---|
| jordan | first-time-phone | success | 4 / 5 | 4 / 5 |

## Findings

## High severity

### F-01 Silent wait on /: Waited 4 s after "click button "Open my lobby"", with no visible change and nothing sayin…

- Persona: first-time-phone (jordan), step 6, flagged automatically
- Screen: `/`
- Persona says: "Nothing's happening yet, I'll give it a moment."
- Suggested fix: Show progress within 2 s (what is happening and roughly how long), and a way out if it takes over 30 s.

Repro:

1. As first-time-phone on a phone, open `http://localhost:33345/`
2. click button "Start a party"
3. type "Jordan" into textbox "Your name"
4. click button "Start a party"
5. click button "Open my lobby"
6. click button "Open my lobby"
7. wait 5 s

![F-01 screen](2026-12-17-first-time-phone-seeded-silent-wait-dry/shots/jordan-006.jpg)

## Delight

- jordan, step 8: "I got where I wanted without help."

## Journey timeline

### jordan (first-time-phone, phone)

| Step | Time | Screen | Thought | Did | Notes |
|---|---|---|---|---|---|
| 1 | 0 s | [/](2026-12-17-first-time-phone-seeded-silent-wait-dry/shots/jordan-001.jpg) | "Start a party" looks like the way forward. | click button "Start a party" |  |
| 2 | 1 s | / | It wants something typed in "Your name". | type "Jordan" into textbox "Your name" |  |
| 3 | 3 s | / | "Start a party" looks like the way forward. | click button "Start a party" |  |
| 4 | 4 s | / | "Open my lobby" looks like the way forward. | click button "Open my lobby" |  |
| 5 | 6 s | [/](2026-12-17-first-time-phone-seeded-silent-wait-dry/shots/jordan-005.jpg) | "Open my lobby" looks like the way forward. | click button "Open my lobby" |  |
| 6 | 8 s | [/](2026-12-17-first-time-phone-seeded-silent-wait-dry/shots/jordan-006.jpg) | Nothing's happening yet, I'll give it a moment. | wait 5 s | slow_wait (auto): Waited 4 s after "click button "Open my lobby"", with no visible change and nothing saying it was working. |
| 7 | 10 s | /party/p1 | Got the invite link, sending it to the gang. | send to the group chat: "join my party `http://localhost:33345/join/tok1abcdef`" |  |
| 8 | 11 s | [/party/p1](2026-12-17-first-time-phone-seeded-silent-wait-dry/shots/jordan-008.jpg) | Made it, this is what I wanted. | stop: got what I came for | delight: I got where I wanted without help. |

## Group chat

- 8 s, jordan: join my party `http://localhost:33345/join/tok1abcdef`

## Cost

$0.00 (0 input, 0 cached, 0 output tokens). Dry runs are not logged.

## Calibration

Seeded: silent-wait. Found: silent-wait. Missed: none. Pass.

## Tasks for the coordinator

- [high] Fix slow wait on / (first-time-phone) (F-01). Done when: Re-run scenario first-time-phone: F-01 ("Silent wait on /: Waited 4 s after "click button "Open my lobby"", wi…") no longer appears, and a Playwright check covers the fixed screen.
