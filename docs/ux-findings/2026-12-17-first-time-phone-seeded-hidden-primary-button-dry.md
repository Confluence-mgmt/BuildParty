# Persona playtest: Fixture: first-time phone user

Scenario `first-time-phone` · 2026-12-17 22:41 UTC · dry run (no model, $0) · 1 persona · 0 min · content level everyone · seeded bugs: hidden-primary-button

## Summary

2 high, 0 medium and 0 low findings; 0 moments of delight.

- **jordan** (first-time-phone, phone): gave up after 1 steps.

## Scores

| Actor | Persona | Outcome | Fun | Clarity |
|---|---|---|---|---|
| jordan | first-time-phone | gave up | 1 / 5 | 1 / 5 |

## Findings

## High severity

### F-01 Missing on /: I expected a button like "Start a party" or "Open my lobby" or "Start" or "Next" or "Cont…

- Persona: first-time-phone (jordan), step 1
- Screen: `/`
- Persona says: "I expected a button like "Start a party" or "Open my lobby" or "Start" or "Next" or "Continue" or "Skip" and there isn't one I can see. (thinking: "I don't see anything like "Start a party" or "Open my lobby" or "Start" or "Next" or "Continue" or "Skip".")"
- Suggested fix: Add the control or information this persona expected here, or point to where it lives.

Repro:

1. As first-time-phone on a phone, open `http://localhost:33345/`
2. See: /

![F-01 screen](2026-12-17-first-time-phone-seeded-hidden-primary-button-dry/shots/jordan-001.jpg)

### F-02 Dead end on /: Nothing on this screen moves me forward (1 things to tap, none fit)

- Persona: first-time-phone (jordan), step 1
- Screen: `/`
- Persona says: "Nothing on this screen moves me forward (1 things to tap, none fit). (thinking: "I don't see anything like "Start a party" or "Open my lobby" or "Start" or "Next" or "Continue" or "Skip".")"
- Suggested fix: Give this screen a clear way forward (a primary button or a link back), and say what went wrong in plain words.

Repro:

1. As first-time-phone on a phone, open `http://localhost:33345/`
2. See: /

![F-02 screen](2026-12-17-first-time-phone-seeded-hidden-primary-button-dry/shots/jordan-001.jpg)

## Delight

None noted.

## Journey timeline

### jordan (first-time-phone, phone)

| Step | Time | Screen | Thought | Did | Notes |
|---|---|---|---|---|---|
| 1 | 2 s | [/](2026-12-17-first-time-phone-seeded-hidden-primary-button-dry/shots/jordan-001.jpg) | I don't see anything like "Start a party" or "Open my lobby" or "Start" or "Next" or "Continue" or "Skip". I'm stuck. | stop: give up | missing: I expected a button like "Start a party" or "Open my lobby" or "Start" or "Next" or "Continue" or "Skip" and there isn't one I can see.; dead_end: Nothing on this screen moves me forward (1 things to tap, none fit). |

## Group chat

Nobody posted.

## Cost

$0.00 (0 input, 0 cached, 0 output tokens). Dry runs are not logged.

## Calibration

Seeded: hidden-primary-button. Found: hidden-primary-button. Missed: none. Pass.

## Tasks for the coordinator

- [high] Fix missing on / (first-time-phone) (F-01). Done when: Re-run scenario first-time-phone: F-01 ("Missing on /: I expected a button like "Start a party" or "Open my lo…") no longer appears, and a Playwright check covers the fixed screen.
- [high] Fix dead end on / (first-time-phone) (F-02). Done when: Re-run scenario first-time-phone: F-02 ("Dead end on /: Nothing on this screen moves me forward (1 things to t…") no longer appears, and a Playwright check covers the fixed screen.
