# Persona playtest: Fixture: a host and a friend

Scenario `host-and-friends` · 2026-12-17 22:42 UTC · dry run (no model, $0) · 2 personas · 0 min · content level everyone · seeded bugs: broken-invite

## Summary

2 high, 0 medium and 0 low findings; 1 moments of delight.

- **host** (party-host, desktop): success after 6 steps.
- **ben** (party-friend, phone): gave up after 2 steps.

## Scores

| Actor | Persona | Outcome | Fun | Clarity |
|---|---|---|---|---|
| host | party-host | success | 4 / 5 | 4 / 5 |
| ben | party-friend | gave up | 1 / 5 | 1 / 5 |

## Findings

## High severity

### F-01 Missing on /join/:id: I expected a button like "Join" or "Join the party" or "Let's go" or "Next" or "Continue"…

- Persona: party-friend (ben), step 2
- Screen: `/join/:id`
- Persona says: "I expected a button like "Join" or "Join the party" or "Let's go" or "Next" or "Continue" and there isn't one I can see. (thinking: "I don't see anything like "Join" or "Join the party" or "Let's go" or "Next" or "Continue".")"
- Suggested fix: Add the control or information this persona expected here, or point to where it lives.

Repro:

1. As party-friend on a phone, wait for a friend's invite link in the group chat
2. open the link `http://localhost:33345/join/tok2abcdef` from the group chat
3. See: /join/:id

![F-01 screen](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/ben-002.jpg)

### F-02 Dead end on /join/:id: Nothing on this screen moves me forward (0 things to tap, none fit)

- Persona: party-friend (ben), step 2
- Screen: `/join/:id`
- Persona says: "Nothing on this screen moves me forward (0 things to tap, none fit). (thinking: "I don't see anything like "Join" or "Join the party" or "Let's go" or "Next" or "Continue".")"
- Suggested fix: Give this screen a clear way forward (a primary button or a link back), and say what went wrong in plain words.

Repro:

1. As party-friend on a phone, wait for a friend's invite link in the group chat
2. open the link `http://localhost:33345/join/tok2abcdef` from the group chat
3. See: /join/:id

![F-02 screen](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/ben-002.jpg)

## Delight

- host, step 6: "I got where I wanted without help."

## Journey timeline

### host (party-host, desktop)

| Step | Time | Screen | Thought | Did | Notes |
|---|---|---|---|---|---|
| 1 | 0 s | [/](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/host-001.jpg) | "Start a party" looks like the way forward. | click button "Start a party" |  |
| 2 | 1 s | / | It wants something typed in "Your name". | type "Priya" into textbox "Your name" |  |
| 3 | 2 s | / | "Start a party" looks like the way forward. | click button "Start a party" |  |
| 4 | 3 s | / | "Open my lobby" looks like the way forward. | click button "Open my lobby" |  |
| 5 | 4 s | [/party/p2](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/host-005.jpg) | Got the invite link, sending it to the gang. | send to the group chat: "join my party `http://localhost:33345/join/tok2abcdef`" |  |
| 6 | 6 s | [/party/p2](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/host-006.jpg) | Made it, this is what I wanted. | stop: got what I came for | delight: I got where I wanted without help. |

### ben (party-friend, phone)

| Step | Time | Screen | Thought | Did | Notes |
|---|---|---|---|---|---|
| 1 | 3 s | [(blank page)](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/ben-001.jpg) | My friend sent a link, opening it. | open the link `http://localhost:33345/join/tok2abcdef` from the group chat |  |
| 2 | 5 s | [/join/:id](2026-12-17-host-and-friends-seeded-broken-invite-dry/shots/ben-002.jpg) | I don't see anything like "Join" or "Join the party" or "Let's go" or "Next" or "Continue". I'm stuck. | stop: give up | missing: I expected a button like "Join" or "Join the party" or "Let's go" or "Next" or "Continue" and there isn't one I can see.; dead_end: Nothing on this screen moves me forward (0 things to tap, none fit). |

## Group chat

- 3 s, host: join my party `http://localhost:33345/join/tok2abcdef`

## Cost

$0.00 (0 input, 0 cached, 0 output tokens). Dry runs are not logged.

## Calibration

Seeded: broken-invite. Found: broken-invite. Missed: none. Pass.

## Tasks for the coordinator

- [high] Fix missing on /join/:id (party-friend) (F-01). Done when: Re-run scenario host-and-friends: F-01 ("Missing on /join/:id: I expected a button like "Join" or "Join the pa…") no longer appears, and a Playwright check covers the fixed screen.
- [high] Fix dead end on /join/:id (party-friend) (F-02). Done when: Re-run scenario host-and-friends: F-02 ("Dead end on /join/:id: Nothing on this screen moves me forward (0 thi…") no longer appears, and a Playwright check covers the fixed screen.
