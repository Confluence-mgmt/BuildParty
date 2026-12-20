<!-- Generated from packages/protocol/src/index.ts by `npm run docs -w @buildparty/protocol`. Do not edit by hand: a test fails when this file is stale. -->

# BuildParty protocol

Protocol version: **5**. Every message carries `v: 5`.
The party server rejects other versions with a `notice` of level `error`.

Records live on the shared Board (`BoardState`). Clients send `ClientMessage`s and
receive `ServerMessage`s. Board actions are pure functions in `packages/board`.

## Contents

- [Party](#party)
- [Member](#member)
- [Buddy](#buddy)
- [Card](#card)
- [CardLink](#cardlink)
- [Lane](#lane)
- [Task](#task)
- [TaskEvidence](#taskevidence)
- [Gate](#gate)
- [Claim](#claim)
- [StatusLine](#statusline)
- [Callout](#callout)
- [CalloutRequest](#calloutrequest)
- [ConflictCard](#conflictcard)
- [VoteSession](#votesession)
- [BoardState](#boardstate)
- [Session](#session)
- [PartyGame](#partygame)
- [WorldReload](#worldreload)
- [ClientMessage](#clientmessage)
- [ServerMessage](#servermessage)

## Party

One party: a host, friends, a mode and a phase

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "hostId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Member id of the host (pays, sets the mode)"
    },
    "mode": {
      "type": "string",
      "enum": [
        "everyone",
        "leader",
        "inspire"
      ],
      "description": "everyone: all pitch, Director merges, group votes. leader: one person leads, ties go to them. inspire: Director offers pitches."
    },
    "leaderId": {
      "description": "Set in leader mode: the member who breaks ties",
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$"
    },
    "phase": {
      "type": "string",
      "enum": [
        "lobby",
        "ideate",
        "realize",
        "implement",
        "play"
      ],
      "description": "The group's creation cycle: ideate, realize, implement, then play."
    },
    "gameSlug": {
      "description": "Folder name under games/ once a game exists",
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$"
    },
    "budgetUsd": {
      "type": "number",
      "minimum": 0,
      "maximum": 10000,
      "description": "Host's model and build budget for this party"
    },
    "planApproved": {
      "default": false,
      "description": "True once the host (or leader) approved the lanes and tasks",
      "type": "boolean"
    },
    "ready": {
      "description": "UI-4 ready-check: members who tapped \"I'm in\" for the plan waiting now (cleared by each new plan)",
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      }
    }
  },
  "required": [
    "id",
    "hostId",
    "mode",
    "phase",
    "budgetUsd",
    "planApproved"
  ],
  "additionalProperties": false,
  "description": "One party: a host, friends, a mode and a phase"
}
```

## Member

A person in the party (2 to 6 per party)

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "role": {
      "type": "string",
      "enum": [
        "host",
        "friend"
      ]
    },
    "buddy": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "voice": {
          "description": "Voice preset name; text only when absent",
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        }
      },
      "required": [
        "name"
      ],
      "additionalProperties": false,
      "description": "A member's own AI buddy"
    },
    "lanes": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "description": "Lane ids this member owns"
    },
    "connected": {
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "name",
    "role",
    "buddy",
    "lanes",
    "connected"
  ],
  "additionalProperties": false,
  "description": "A person in the party (2 to 6 per party)"
}
```

## Buddy

A member's own AI buddy

```json
{
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "voice": {
      "description": "Voice preset name; text only when absent",
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    }
  },
  "required": [
    "name"
  ],
  "additionalProperties": false,
  "description": "A member's own AI buddy"
}
```

## Card

A pitch, idea, objection, Director-merged pitch or pinned library asset on the Board

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "authorId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Member id, or \"director\""
    },
    "kind": {
      "type": "string",
      "enum": [
        "pitch",
        "idea",
        "objection",
        "merged",
        "asset"
      ],
      "description": "asset (UI-8): a free-library asset a friend pinned with \"Start from this\" (an `asset` link holds its catalog id)"
    },
    "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "oneLine": {
      "type": "string",
      "minLength": 1,
      "maxLength": 280
    },
    "refs": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "string",
        "maxLength": 512
      },
      "description": "Version 1 free-text references, kept so saved parties load; new cards use links"
    },
    "links": {
      "description": "Typed references: games, links, images, other cards, members, vibes",
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "kind": {
            "type": "string",
            "enum": [
              "game",
              "url",
              "image",
              "card",
              "member",
              "vibe",
              "asset"
            ],
            "description": "game: a game named as a reference. url, image: a link. card: another card's id. member: a member's id (e.g. the leader an idea is for). vibe: an inspire-mode vibe chip id. asset (UI-8): a free-library catalog id, \"<source>/<pack>/<name>\""
          },
          "value": {
            "type": "string",
            "minLength": 1,
            "maxLength": 512
          }
        },
        "required": [
          "kind",
          "value"
        ],
        "additionalProperties": false,
        "description": "A typed reference on a card (version 2; replaces the free-text refs)"
      }
    },
    "imageUrl": {
      "type": "string",
      "maxLength": 2048,
      "format": "uri"
    },
    "votes": {
      "type": "object",
      "propertyNames": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "additionalProperties": {
        "anyOf": [
          {
            "type": "number",
            "const": 1
          },
          {
            "type": "number",
            "const": -1
          }
        ]
      },
      "description": "memberId to +1 or -1; a member has at most one vote per card"
    },
    "parentIds": {
      "description": "For merged cards: the cards it merges",
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      }
    }
  },
  "required": [
    "id",
    "authorId",
    "kind",
    "title",
    "oneLine",
    "refs",
    "votes"
  ],
  "additionalProperties": false,
  "description": "A pitch, idea, objection, Director-merged pitch or pinned library asset on the Board"
}
```

## CardLink

A typed reference on a card (version 2; replaces the free-text refs)

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "type": "string",
      "enum": [
        "game",
        "url",
        "image",
        "card",
        "member",
        "vibe",
        "asset"
      ],
      "description": "game: a game named as a reference. url, image: a link. card: another card's id. member: a member's id (e.g. the leader an idea is for). vibe: an inspire-mode vibe chip id. asset (UI-8): a free-library catalog id, \"<source>/<pack>/<name>\""
    },
    "value": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  },
  "required": [
    "kind",
    "value"
  ],
  "additionalProperties": false,
  "description": "A typed reference on a card (version 2; replaces the free-text refs)"
}
```

## Lane

A slice of the game (combat, world, UI, audio...) one person directs

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "ownerId": {
      "description": "Member id, or \"director\" when unowned",
      "anyOf": [
        {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        {
          "type": "string",
          "const": "director"
        }
      ]
    }
  },
  "required": [
    "id",
    "name"
  ],
  "additionalProperties": false,
  "description": "A slice of the game (combat, world, UI, audio...) one person directs"
}
```

## Task

One unit of work in a lane, built by the studio harness

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "laneId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "acceptance": {
      "minItems": 1,
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 500
      }
    },
    "status": {
      "type": "string",
      "enum": [
        "todo",
        "doing",
        "review",
        "done",
        "failed"
      ]
    },
    "agent": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "Agent role doing the work, e.g. worker, art-director"
    },
    "gate": {
      "type": "object",
      "properties": {
        "build": {
          "type": "string",
          "enum": [
            "pending",
            "pass",
            "fail"
          ]
        },
        "playtest": {
          "type": "string",
          "enum": [
            "pending",
            "pass",
            "fail",
            "skipped"
          ],
          "description": "\"skipped\" (T-38): the engine has no headless playtest (Roblox), so the playtest gate did not run; only the playtest gate can be skipped"
        },
        "reviewer": {
          "type": "string",
          "enum": [
            "pending",
            "pass",
            "fail"
          ]
        }
      },
      "required": [
        "build",
        "playtest",
        "reviewer"
      ],
      "additionalProperties": false,
      "description": "Gate results (T-07): build check, headless playtest, Reviewer judge"
    },
    "progress": {
      "description": "One-line plain status and progress from the harness",
      "type": "object",
      "properties": {
        "pct": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100
        },
        "line": {
          "type": "string",
          "minLength": 1,
          "maxLength": 140
        }
      },
      "required": [
        "pct",
        "line"
      ],
      "additionalProperties": false
    },
    "changes": {
      "description": "Plain-language list of what changed (from the worker's diff summary), never code",
      "maxItems": 8,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 140
      }
    },
    "etaMin": {
      "description": "Harness estimate in minutes",
      "type": "number",
      "minimum": 0,
      "maximum": 600
    },
    "evidence": {
      "type": "object",
      "properties": {
        "mode": {
          "type": "string",
          "enum": [
            "real",
            "dry"
          ],
          "description": "real: Claude workers and the gates; dry: T-15's $0 stand-ins"
        },
        "frames": {
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 500
          },
          "description": "Demo frames (T-08c), absolute or /play/ URLs"
        },
        "demo": {
          "description": "The input demo's expectations",
          "type": "object",
          "properties": {
            "passed": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            },
            "failed": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            }
          },
          "required": [
            "passed",
            "failed"
          ],
          "additionalProperties": false
        },
        "files": {
          "description": "How many files the merged change touched",
          "type": "integer",
          "minimum": 0,
          "maximum": 10000
        }
      },
      "required": [
        "mode",
        "frames"
      ],
      "additionalProperties": false,
      "description": "Evidence behind a task's result (T-47)"
    }
  },
  "required": [
    "id",
    "laneId",
    "title",
    "acceptance",
    "status",
    "agent"
  ],
  "additionalProperties": false,
  "description": "One unit of work in a lane, built by the studio harness"
}
```

## TaskEvidence

Evidence behind a task's result (T-47)

```json
{
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "real",
        "dry"
      ],
      "description": "real: Claude workers and the gates; dry: T-15's $0 stand-ins"
    },
    "frames": {
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 500
      },
      "description": "Demo frames (T-08c), absolute or /play/ URLs"
    },
    "demo": {
      "description": "The input demo's expectations",
      "type": "object",
      "properties": {
        "passed": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "failed": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "passed",
        "failed"
      ],
      "additionalProperties": false
    },
    "files": {
      "description": "How many files the merged change touched",
      "type": "integer",
      "minimum": 0,
      "maximum": 10000
    }
  },
  "required": [
    "mode",
    "frames"
  ],
  "additionalProperties": false,
  "description": "Evidence behind a task's result (T-47)"
}
```

## Gate

Gate results (T-07): build check, headless playtest, Reviewer judge

```json
{
  "type": "object",
  "properties": {
    "build": {
      "type": "string",
      "enum": [
        "pending",
        "pass",
        "fail"
      ]
    },
    "playtest": {
      "type": "string",
      "enum": [
        "pending",
        "pass",
        "fail",
        "skipped"
      ],
      "description": "\"skipped\" (T-38): the engine has no headless playtest (Roblox), so the playtest gate did not run; only the playtest gate can be skipped"
    },
    "reviewer": {
      "type": "string",
      "enum": [
        "pending",
        "pass",
        "fail"
      ]
    }
  },
  "required": [
    "build",
    "playtest",
    "reviewer"
  ],
  "additionalProperties": false,
  "description": "Gate results (T-07): build check, headless playtest, Reviewer judge"
}
```

## Claim

A lane's hold on a file or folder while a task edits it

```json
{
  "type": "object",
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Path relative to the game folder; a trailing / claims a whole folder"
    },
    "laneId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "taskId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    }
  },
  "required": [
    "path",
    "laneId",
    "taskId"
  ],
  "additionalProperties": false,
  "description": "A lane's hold on a file or folder while a task edits it"
}
```

## StatusLine

Live status line for one agent (latest per agent is kept)

```json
{
  "type": "object",
  "properties": {
    "agent": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 280
    },
    "pct": {
      "type": "number",
      "minimum": 0,
      "maximum": 100
    },
    "cardIds": {
      "description": "UI-3: the cards the agent is working on (its avatar shows on them)",
      "maxItems": 12,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      }
    }
  },
  "required": [
    "agent",
    "text",
    "pct"
  ],
  "additionalProperties": false,
  "description": "Live status line for one agent (latest per agent is kept)"
}
```

## Callout

"That's not how I imagined it": a pointer at the live world (T-21)

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "memberId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4000
    },
    "screenshotUrl": {
      "type": "string",
      "maxLength": 2048,
      "format": "uri"
    },
    "pos": {
      "description": "World position the member pointed at",
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "z": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y",
        "z"
      ],
      "additionalProperties": false
    },
    "objectId": {
      "type": "string",
      "maxLength": 256
    },
    "routedTo": {
      "description": "Lane id or agent the call-out went to",
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "chips": {
      "description": "Quick chips the caller picked",
      "maxItems": 4,
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "too-fast",
          "wrong-color",
          "too-big",
          "broken"
        ],
        "description": "Quick chips on the call-out sheet: too fast, wrong color, too big, broken"
      }
    },
    "label": {
      "description": "The thing's node name in the game",
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "scene": {
      "description": "Scene file of the thing, relative to the game folder",
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "script": {
      "description": "Script file of the thing, relative to the game folder",
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "marker": {
      "description": "Where on the screenshot the caller pointed",
      "type": "object",
      "properties": {
        "x": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "y": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "status": {
      "type": "string",
      "enum": [
        "confirming",
        "open",
        "fixed",
        "dropped",
        "failed"
      ],
      "description": "confirming: the caller's buddy asked to confirm. open: a task exists. fixed: the task is done and the world updated. dropped: the caller said no. failed: the task failed its gates"
    },
    "confirm": {
      "description": "The one-line question the caller's buddy asked",
      "type": "string",
      "maxLength": 280
    },
    "laneId": {
      "description": "The lane whose agent got the task",
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$"
    },
    "taskId": {
      "description": "The Board task made from it",
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$"
    },
    "at": {
      "description": "Epoch ms when it was made",
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    }
  },
  "required": [
    "id",
    "memberId",
    "text"
  ],
  "additionalProperties": false,
  "description": "\"That's not how I imagined it\": a pointer at the live world (T-21)"
}
```

## CalloutRequest

POST /parties/:id/callouts body (member token as Bearer): one call-out from the call-out sheet (T-21)

```json
{
  "type": "object",
  "properties": {
    "text": {
      "default": "",
      "description": "What's wrong, in the caller's words (may be empty when a chip says it)",
      "type": "string",
      "maxLength": 4000
    },
    "chips": {
      "default": [],
      "maxItems": 4,
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "too-fast",
          "wrong-color",
          "too-big",
          "broken"
        ],
        "description": "Quick chips on the call-out sheet: too fast, wrong color, too big, broken"
      }
    },
    "objectId": {
      "description": "The picked node's bp_id; absent when nothing was hit",
      "type": "string",
      "maxLength": 256
    },
    "label": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "scene": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Path relative to the game folder; a trailing / claims a whole folder"
    },
    "script": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512,
      "description": "Path relative to the game folder; a trailing / claims a whole folder"
    },
    "pos": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number"
        },
        "y": {
          "type": "number"
        },
        "z": {
          "type": "number"
        }
      },
      "required": [
        "x",
        "y",
        "z"
      ],
      "additionalProperties": false
    },
    "marker": {
      "type": "object",
      "properties": {
        "x": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "y": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        }
      },
      "required": [
        "x",
        "y"
      ],
      "additionalProperties": false
    },
    "screenshot": {
      "type": "string",
      "maxLength": 1400000,
      "pattern": "^data:image\\/(jpeg|png);base64,[A-Za-z0-9+/=]+$"
    }
  },
  "required": [
    "text",
    "chips"
  ],
  "additionalProperties": false,
  "description": "POST /parties/:id/callouts body (member token as Bearer): one call-out from the call-out sheet (T-21)"
}
```

## ConflictCard

T-51b: a lane disagreement on the Board (server/mergequeue ConflictCardView)

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "text": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4000,
      "description": "\"Ana wants X, Ben wants Y. Both change scripts/player.gd.\""
    },
    "files": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 512,
        "description": "Path relative to the game folder; a trailing / claims a whole folder"
      }
    },
    "sides": {
      "minItems": 2,
      "maxItems": 2,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "pick": {
            "type": "string",
            "enum": [
              "change",
              "live"
            ]
          },
          "ownerId": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              {
                "type": "string",
                "const": "director"
              }
            ]
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "title": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "taskId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "frame": {
            "description": "A demo frame (https or a small data URL), when there is one",
            "type": "string",
            "maxLength": 2048
          },
          "lines": {
            "description": "What this side's version says (its changed lines)",
            "type": "string",
            "maxLength": 600
          }
        },
        "required": [
          "pick",
          "name",
          "title",
          "taskId"
        ],
        "additionalProperties": false
      }
    },
    "before": {
      "description": "The lines both sides started from",
      "type": "string",
      "maxLength": 600
    },
    "options": {
      "minItems": 2,
      "maxItems": 3,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "pick": {
            "type": "string",
            "enum": [
              "change",
              "live",
              "merged"
            ]
          },
          "label": {
            "type": "string",
            "maxLength": 400
          }
        },
        "required": [
          "pick",
          "label"
        ],
        "additionalProperties": false
      }
    },
    "recommended": {
      "type": "string",
      "enum": [
        "change",
        "live",
        "merged"
      ]
    },
    "recommendedWhy": {
      "type": "string",
      "maxLength": 400
    },
    "stage": {
      "type": "string",
      "enum": [
        "asking-owners",
        "leader",
        "vote",
        "decided",
        "timed-out",
        "undone"
      ]
    },
    "deadlineAt": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991,
      "description": "Epoch ms: the Director's pick applies then"
    },
    "waitingFor": {
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "description": "Who may pick right now (owners, the leader, or voters who have not voted)"
    },
    "answered": {
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "description": "Who has picked at this stage (what they picked stays hidden until the decision)"
    },
    "decided": {
      "type": "object",
      "properties": {
        "pick": {
          "type": "string",
          "enum": [
            "change",
            "live",
            "merged"
          ]
        },
        "by": {
          "type": "string",
          "maxLength": 32
        },
        "why": {
          "type": "string",
          "maxLength": 600
        },
        "decisionId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "undoable": {
          "type": "boolean"
        }
      },
      "required": [
        "pick",
        "by",
        "why",
        "decisionId",
        "undoable"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "id",
    "text",
    "files",
    "sides",
    "options",
    "recommended",
    "recommendedWhy",
    "stage",
    "deadlineAt",
    "waitingFor",
    "answered"
  ],
  "additionalProperties": false,
  "description": "T-51b: a lane disagreement on the Board (server/mergequeue ConflictCardView)"
}
```

## VoteSession

UI-3: a timed vote on the Board. While open, each member's state shows only their own votes on the options

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "kind": {
      "type": "string",
      "enum": [
        "pitches",
        "vibes"
      ],
      "description": "pitches: the game to make (merged or inspire pitches). vibes: inspire mode's vibe chips"
    },
    "options": {
      "minItems": 1,
      "maxItems": 12,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "description": "The card ids being voted on"
    },
    "perPerson": {
      "type": "integer",
      "minimum": 1,
      "maximum": 12,
      "description": "Picks each member has (+1 votes over the options)"
    },
    "startedAt": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991,
      "description": "Epoch ms"
    },
    "endsAt": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991,
      "description": "Epoch ms: the votes are revealed then at the latest"
    },
    "done": {
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      },
      "description": "Who is done (tapped I'm done, or voted fully); never what they picked"
    },
    "locked": {
      "description": "Who tapped I'm done: their picks are final",
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "^[A-Za-z0-9_-]+$",
        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
      }
    },
    "status": {
      "type": "string",
      "enum": [
        "open",
        "revealed"
      ]
    },
    "endedBy": {
      "type": "string",
      "enum": [
        "timer",
        "all-done",
        "host"
      ],
      "description": "timer: time ran out. all-done: everyone connected is done. host: the host (or leader) revealed"
    },
    "result": {
      "description": "The tally after the reveal: the winner, or the cards tied for a runoff",
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "enum": [
            "winner",
            "runoff",
            "leader-decides",
            "no-votes"
          ]
        },
        "cardIds": {
          "maxItems": 12,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        }
      },
      "required": [
        "kind",
        "cardIds"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "id",
    "kind",
    "options",
    "perPerson",
    "startedAt",
    "endsAt",
    "done",
    "status"
  ],
  "additionalProperties": false,
  "description": "UI-3: a timed vote on the Board. While open, each member's state shows only their own votes on the options"
}
```

## BoardState

Everything on the shared Board; the party server holds one per party

```json
{
  "type": "object",
  "properties": {
    "party": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "hostId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Member id of the host (pays, sets the mode)"
        },
        "mode": {
          "type": "string",
          "enum": [
            "everyone",
            "leader",
            "inspire"
          ],
          "description": "everyone: all pitch, Director merges, group votes. leader: one person leads, ties go to them. inspire: Director offers pitches."
        },
        "leaderId": {
          "description": "Set in leader mode: the member who breaks ties",
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$"
        },
        "phase": {
          "type": "string",
          "enum": [
            "lobby",
            "ideate",
            "realize",
            "implement",
            "play"
          ],
          "description": "The group's creation cycle: ideate, realize, implement, then play."
        },
        "gameSlug": {
          "description": "Folder name under games/ once a game exists",
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$"
        },
        "budgetUsd": {
          "type": "number",
          "minimum": 0,
          "maximum": 10000,
          "description": "Host's model and build budget for this party"
        },
        "planApproved": {
          "default": false,
          "description": "True once the host (or leader) approved the lanes and tasks",
          "type": "boolean"
        },
        "ready": {
          "description": "UI-4 ready-check: members who tapped \"I'm in\" for the plan waiting now (cleared by each new plan)",
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        }
      },
      "required": [
        "id",
        "hostId",
        "mode",
        "phase",
        "budgetUsd",
        "planApproved"
      ],
      "additionalProperties": false,
      "description": "One party: a host, friends, a mode and a phase"
    },
    "members": {
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "role": {
            "type": "string",
            "enum": [
              "host",
              "friend"
            ]
          },
          "buddy": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1,
                "maxLength": 200
              },
              "voice": {
                "description": "Voice preset name; text only when absent",
                "type": "string",
                "minLength": 1,
                "maxLength": 200
              }
            },
            "required": [
              "name"
            ],
            "additionalProperties": false,
            "description": "A member's own AI buddy"
          },
          "lanes": {
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            },
            "description": "Lane ids this member owns"
          },
          "connected": {
            "type": "boolean"
          }
        },
        "required": [
          "id",
          "name",
          "role",
          "buddy",
          "lanes",
          "connected"
        ],
        "additionalProperties": false,
        "description": "A person in the party (2 to 6 per party)"
      }
    },
    "cards": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "authorId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Member id, or \"director\""
          },
          "kind": {
            "type": "string",
            "enum": [
              "pitch",
              "idea",
              "objection",
              "merged",
              "asset"
            ],
            "description": "asset (UI-8): a free-library asset a friend pinned with \"Start from this\" (an `asset` link holds its catalog id)"
          },
          "title": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "oneLine": {
            "type": "string",
            "minLength": 1,
            "maxLength": 280
          },
          "refs": {
            "maxItems": 20,
            "type": "array",
            "items": {
              "type": "string",
              "maxLength": 512
            },
            "description": "Version 1 free-text references, kept so saved parties load; new cards use links"
          },
          "links": {
            "description": "Typed references: games, links, images, other cards, members, vibes",
            "maxItems": 20,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "kind": {
                  "type": "string",
                  "enum": [
                    "game",
                    "url",
                    "image",
                    "card",
                    "member",
                    "vibe",
                    "asset"
                  ],
                  "description": "game: a game named as a reference. url, image: a link. card: another card's id. member: a member's id (e.g. the leader an idea is for). vibe: an inspire-mode vibe chip id. asset (UI-8): a free-library catalog id, \"<source>/<pack>/<name>\""
                },
                "value": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 512
                }
              },
              "required": [
                "kind",
                "value"
              ],
              "additionalProperties": false,
              "description": "A typed reference on a card (version 2; replaces the free-text refs)"
            }
          },
          "imageUrl": {
            "type": "string",
            "maxLength": 2048,
            "format": "uri"
          },
          "votes": {
            "type": "object",
            "propertyNames": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            },
            "additionalProperties": {
              "anyOf": [
                {
                  "type": "number",
                  "const": 1
                },
                {
                  "type": "number",
                  "const": -1
                }
              ]
            },
            "description": "memberId to +1 or -1; a member has at most one vote per card"
          },
          "parentIds": {
            "description": "For merged cards: the cards it merges",
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            }
          }
        },
        "required": [
          "id",
          "authorId",
          "kind",
          "title",
          "oneLine",
          "refs",
          "votes"
        ],
        "additionalProperties": false,
        "description": "A pitch, idea, objection, Director-merged pitch or pinned library asset on the Board"
      }
    },
    "lanes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "ownerId": {
            "description": "Member id, or \"director\" when unowned",
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              {
                "type": "string",
                "const": "director"
              }
            ]
          }
        },
        "required": [
          "id",
          "name"
        ],
        "additionalProperties": false,
        "description": "A slice of the game (combat, world, UI, audio...) one person directs"
      }
    },
    "tasks": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "laneId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "title": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "acceptance": {
            "minItems": 1,
            "maxItems": 20,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 500
            }
          },
          "status": {
            "type": "string",
            "enum": [
              "todo",
              "doing",
              "review",
              "done",
              "failed"
            ]
          },
          "agent": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200,
            "description": "Agent role doing the work, e.g. worker, art-director"
          },
          "gate": {
            "type": "object",
            "properties": {
              "build": {
                "type": "string",
                "enum": [
                  "pending",
                  "pass",
                  "fail"
                ]
              },
              "playtest": {
                "type": "string",
                "enum": [
                  "pending",
                  "pass",
                  "fail",
                  "skipped"
                ],
                "description": "\"skipped\" (T-38): the engine has no headless playtest (Roblox), so the playtest gate did not run; only the playtest gate can be skipped"
              },
              "reviewer": {
                "type": "string",
                "enum": [
                  "pending",
                  "pass",
                  "fail"
                ]
              }
            },
            "required": [
              "build",
              "playtest",
              "reviewer"
            ],
            "additionalProperties": false,
            "description": "Gate results (T-07): build check, headless playtest, Reviewer judge"
          },
          "progress": {
            "description": "One-line plain status and progress from the harness",
            "type": "object",
            "properties": {
              "pct": {
                "type": "integer",
                "minimum": 0,
                "maximum": 100
              },
              "line": {
                "type": "string",
                "minLength": 1,
                "maxLength": 140
              }
            },
            "required": [
              "pct",
              "line"
            ],
            "additionalProperties": false
          },
          "changes": {
            "description": "Plain-language list of what changed (from the worker's diff summary), never code",
            "maxItems": 8,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 140
            }
          },
          "etaMin": {
            "description": "Harness estimate in minutes",
            "type": "number",
            "minimum": 0,
            "maximum": 600
          },
          "evidence": {
            "type": "object",
            "properties": {
              "mode": {
                "type": "string",
                "enum": [
                  "real",
                  "dry"
                ],
                "description": "real: Claude workers and the gates; dry: T-15's $0 stand-ins"
              },
              "frames": {
                "maxItems": 6,
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 500
                },
                "description": "Demo frames (T-08c), absolute or /play/ URLs"
              },
              "demo": {
                "description": "The input demo's expectations",
                "type": "object",
                "properties": {
                  "passed": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "failed": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "passed",
                  "failed"
                ],
                "additionalProperties": false
              },
              "files": {
                "description": "How many files the merged change touched",
                "type": "integer",
                "minimum": 0,
                "maximum": 10000
              }
            },
            "required": [
              "mode",
              "frames"
            ],
            "additionalProperties": false,
            "description": "Evidence behind a task's result (T-47)"
          }
        },
        "required": [
          "id",
          "laneId",
          "title",
          "acceptance",
          "status",
          "agent"
        ],
        "additionalProperties": false,
        "description": "One unit of work in a lane, built by the studio harness"
      }
    },
    "claims": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "path": {
            "type": "string",
            "minLength": 1,
            "maxLength": 512,
            "description": "Path relative to the game folder; a trailing / claims a whole folder"
          },
          "laneId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "taskId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        },
        "required": [
          "path",
          "laneId",
          "taskId"
        ],
        "additionalProperties": false,
        "description": "A lane's hold on a file or folder while a task edits it"
      }
    },
    "status": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "agent": {
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "text": {
            "type": "string",
            "minLength": 1,
            "maxLength": 280
          },
          "pct": {
            "type": "number",
            "minimum": 0,
            "maximum": 100
          },
          "cardIds": {
            "description": "UI-3: the cards the agent is working on (its avatar shows on them)",
            "maxItems": 12,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            }
          }
        },
        "required": [
          "agent",
          "text",
          "pct"
        ],
        "additionalProperties": false,
        "description": "Live status line for one agent (latest per agent is kept)"
      }
    },
    "vote": {
      "description": "UI-3: the open (or last revealed) vote session",
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "kind": {
          "type": "string",
          "enum": [
            "pitches",
            "vibes"
          ],
          "description": "pitches: the game to make (merged or inspire pitches). vibes: inspire mode's vibe chips"
        },
        "options": {
          "minItems": 1,
          "maxItems": 12,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "description": "The card ids being voted on"
        },
        "perPerson": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "Picks each member has (+1 votes over the options)"
        },
        "startedAt": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Epoch ms"
        },
        "endsAt": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Epoch ms: the votes are revealed then at the latest"
        },
        "done": {
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "description": "Who is done (tapped I'm done, or voted fully); never what they picked"
        },
        "locked": {
          "description": "Who tapped I'm done: their picks are final",
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        },
        "status": {
          "type": "string",
          "enum": [
            "open",
            "revealed"
          ]
        },
        "endedBy": {
          "type": "string",
          "enum": [
            "timer",
            "all-done",
            "host"
          ],
          "description": "timer: time ran out. all-done: everyone connected is done. host: the host (or leader) revealed"
        },
        "result": {
          "description": "The tally after the reveal: the winner, or the cards tied for a runoff",
          "type": "object",
          "properties": {
            "kind": {
              "type": "string",
              "enum": [
                "winner",
                "runoff",
                "leader-decides",
                "no-votes"
              ]
            },
            "cardIds": {
              "maxItems": 12,
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              }
            }
          },
          "required": [
            "kind",
            "cardIds"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "id",
        "kind",
        "options",
        "perPerson",
        "startedAt",
        "endsAt",
        "done",
        "status"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "party",
    "members",
    "cards",
    "lanes",
    "tasks",
    "claims",
    "status"
  ],
  "additionalProperties": false,
  "description": "Everything on the shared Board; the party server holds one per party"
}
```

## Session

Agent state outside the Board (not saved; rebuilt by the server)

```json
{
  "type": "object",
  "properties": {
    "stage": {
      "type": "string",
      "enum": [
        "idle",
        "ideate",
        "questions",
        "approval",
        "revising",
        "approved",
        "building",
        "built",
        "failed"
      ],
      "description": "Where the party's agents are: the Director ideating, realize questions, plan approval, the build"
    },
    "director": {
      "description": "The Director's ideate stage; canSkip when the host (or leader) may end the wait",
      "type": "object",
      "properties": {
        "stage": {
          "type": "string",
          "maxLength": 32
        },
        "canSkip": {
          "type": "boolean"
        }
      },
      "required": [
        "stage",
        "canSkip"
      ],
      "additionalProperties": false
    },
    "question": {
      "description": "The open realize vote",
      "type": "object",
      "properties": {
        "step": {
          "type": "string",
          "maxLength": 32
        },
        "text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        },
        "options": {
          "maxItems": 12,
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64
              },
              "label": {
                "type": "string",
                "minLength": 1,
                "maxLength": 280
              }
            },
            "required": [
              "id",
              "label"
            ],
            "additionalProperties": false
          }
        },
        "recommended": {
          "type": "string",
          "maxLength": 64
        },
        "deadline": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Epoch ms: after it, non-voters take the recommended answer"
        },
        "votes": {
          "type": "object",
          "propertyNames": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "additionalProperties": {
            "type": "string",
            "maxLength": 200
          },
          "description": "memberId to the option id (or own words) they voted; only your own while hidden"
        },
        "hidden": {
          "description": "UI-3: votes stay hidden until the question settles (the style vote)",
          "type": "boolean"
        },
        "voted": {
          "description": "UI-3: who has voted (never what)",
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        }
      },
      "required": [
        "step",
        "text",
        "options",
        "recommended",
        "deadline",
        "votes"
      ],
      "additionalProperties": false
    },
    "styleOptions": {
      "description": "The Art Director's looks for this game",
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64
          },
          "label": {
            "type": "string",
            "minLength": 1,
            "maxLength": 280
          }
        },
        "required": [
          "id",
          "label"
        ],
        "additionalProperties": false
      }
    },
    "style": {
      "description": "The look the group picked",
      "type": "string",
      "maxLength": 280
    },
    "answers": {
      "description": "Realize answers so far",
      "maxItems": 12,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "step": {
            "type": "string",
            "maxLength": 32
          },
          "label": {
            "type": "string",
            "maxLength": 280
          },
          "how": {
            "type": "string",
            "enum": [
              "votes",
              "lock",
              "timeout"
            ]
          },
          "value": {
            "description": "UI-3: the winning option id (or own words)",
            "type": "string",
            "maxLength": 200
          },
          "counts": {
            "description": "UI-3: votes per option, for the reveal",
            "type": "object",
            "propertyNames": {
              "type": "string",
              "maxLength": 200
            },
            "additionalProperties": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            }
          },
          "defaulted": {
            "description": "UI-10: who didn't vote in time and took the recommended answer, for the reveal",
            "maxItems": 6,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            }
          }
        },
        "required": [
          "step",
          "label",
          "how"
        ],
        "additionalProperties": false
      }
    },
    "plan": {
      "type": "object",
      "properties": {
        "revision": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "approvals": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          }
        },
        "rejections": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "memberId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "reason": {
                "type": "string",
                "maxLength": 4000
              }
            },
            "required": [
              "memberId",
              "reason"
            ],
            "additionalProperties": false
          }
        },
        "rule": {
          "type": "string",
          "enum": [
            "majority",
            "leader",
            "host"
          ],
          "description": "Who approves: a majority, the leader, or the host"
        }
      },
      "required": [
        "revision",
        "approvals",
        "rejections",
        "rule"
      ],
      "additionalProperties": false
    },
    "playtest": {
      "description": "The current playtest (version 3)",
      "type": "object",
      "properties": {
        "stage": {
          "type": "string",
          "enum": [
            "playing",
            "feedback",
            "proposing",
            "proposed",
            "failed"
          ],
          "description": "playing: everyone plays; feedback: buddies ask; proposing: the Director clusters notes; proposed: tasks wait for approval"
        },
        "version": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        },
        "playUrl": {
          "type": "string",
          "maxLength": 2048,
          "description": "The frozen version's play link"
        },
        "endsAt": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Epoch ms: play time ends (then the questions), or the feedback deadline"
        },
        "responses": {
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "memberId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "fun": {
                "type": "integer",
                "minimum": 1,
                "maximum": 5
              },
              "done": {
                "type": "boolean"
              }
            },
            "required": [
              "memberId",
              "done"
            ],
            "additionalProperties": false
          }
        },
        "detail": {
          "type": "string",
          "maxLength": 1000
        }
      },
      "required": [
        "stage",
        "version",
        "playUrl",
        "endsAt",
        "responses"
      ],
      "additionalProperties": false
    },
    "sprint": {
      "description": "The next sprint the Director proposed from playtest notes; each task names the notes that caused it (version 3)",
      "type": "object",
      "properties": {
        "version": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "The version the notes came from"
        },
        "clusters": {
          "maxItems": 12,
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "theme": {
                "type": "string",
                "maxLength": 200
              },
              "noteIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                }
              }
            },
            "required": [
              "theme",
              "noteIds"
            ],
            "additionalProperties": false
          }
        },
        "tasks": {
          "maxItems": 6,
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "taskId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "title": {
                "type": "string",
                "maxLength": 200
              },
              "laneId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "noteIds": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                }
              }
            },
            "required": [
              "taskId",
              "title",
              "laneId",
              "noteIds"
            ],
            "additionalProperties": false
          }
        },
        "notes": {
          "maxItems": 30,
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "memberId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "fun": {
                "type": "integer",
                "minimum": 1,
                "maximum": 5
              },
              "text": {
                "type": "string",
                "maxLength": 500
              }
            },
            "required": [
              "id",
              "memberId",
              "text"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "version",
        "clusters",
        "tasks",
        "notes"
      ],
      "additionalProperties": false
    },
    "versions": {
      "description": "Version history, oldest first (version 3)",
      "maxItems": 100,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "n": {
            "type": "integer",
            "exclusiveMinimum": 0,
            "maximum": 9007199254740991
          },
          "tag": {
            "type": "string",
            "maxLength": 64
          },
          "buildId": {
            "type": "string",
            "maxLength": 64
          },
          "playUrl": {
            "type": "string",
            "maxLength": 2048
          },
          "at": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "avgFun": {
            "type": "number",
            "minimum": 1,
            "maximum": 5
          },
          "notes": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "current": {
            "type": "boolean",
            "description": "The game's files are this version now"
          },
          "by": {
            "description": "UI-5: the member who froze it (started the playtest)",
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$"
          },
          "what": {
            "description": "UI-5: what changed since the version before, in plain words",
            "type": "string",
            "maxLength": 200
          }
        },
        "required": [
          "n",
          "tag",
          "buildId",
          "playUrl",
          "at",
          "notes",
          "current"
        ],
        "additionalProperties": false
      }
    },
    "callouts": {
      "description": "Call-outs in the live world, newest last (T-21)",
      "maxItems": 50,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "memberId": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "text": {
            "type": "string",
            "minLength": 1,
            "maxLength": 4000
          },
          "screenshotUrl": {
            "type": "string",
            "maxLength": 2048,
            "format": "uri"
          },
          "pos": {
            "description": "World position the member pointed at",
            "type": "object",
            "properties": {
              "x": {
                "type": "number"
              },
              "y": {
                "type": "number"
              },
              "z": {
                "type": "number"
              }
            },
            "required": [
              "x",
              "y",
              "z"
            ],
            "additionalProperties": false
          },
          "objectId": {
            "type": "string",
            "maxLength": 256
          },
          "routedTo": {
            "description": "Lane id or agent the call-out went to",
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "chips": {
            "description": "Quick chips the caller picked",
            "maxItems": 4,
            "type": "array",
            "items": {
              "type": "string",
              "enum": [
                "too-fast",
                "wrong-color",
                "too-big",
                "broken"
              ],
              "description": "Quick chips on the call-out sheet: too fast, wrong color, too big, broken"
            }
          },
          "label": {
            "description": "The thing's node name in the game",
            "type": "string",
            "minLength": 1,
            "maxLength": 200
          },
          "scene": {
            "description": "Scene file of the thing, relative to the game folder",
            "type": "string",
            "minLength": 1,
            "maxLength": 512
          },
          "script": {
            "description": "Script file of the thing, relative to the game folder",
            "type": "string",
            "minLength": 1,
            "maxLength": 512
          },
          "marker": {
            "description": "Where on the screenshot the caller pointed",
            "type": "object",
            "properties": {
              "x": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "y": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              }
            },
            "required": [
              "x",
              "y"
            ],
            "additionalProperties": false
          },
          "status": {
            "type": "string",
            "enum": [
              "confirming",
              "open",
              "fixed",
              "dropped",
              "failed"
            ],
            "description": "confirming: the caller's buddy asked to confirm. open: a task exists. fixed: the task is done and the world updated. dropped: the caller said no. failed: the task failed its gates"
          },
          "confirm": {
            "description": "The one-line question the caller's buddy asked",
            "type": "string",
            "maxLength": 280
          },
          "laneId": {
            "description": "The lane whose agent got the task",
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$"
          },
          "taskId": {
            "description": "The Board task made from it",
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$"
          },
          "at": {
            "description": "Epoch ms when it was made",
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          }
        },
        "required": [
          "id",
          "memberId",
          "text"
        ],
        "additionalProperties": false,
        "description": "\"That's not how I imagined it\": a pointer at the live world (T-21)"
      }
    },
    "conflicts": {
      "description": "T-51b: lane disagreements on the Board, newest last (open ones and the last decided)",
      "maxItems": 6,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "^[A-Za-z0-9_-]+$",
            "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
          },
          "text": {
            "type": "string",
            "minLength": 1,
            "maxLength": 4000,
            "description": "\"Ana wants X, Ben wants Y. Both change scripts/player.gd.\""
          },
          "files": {
            "maxItems": 20,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 512,
              "description": "Path relative to the game folder; a trailing / claims a whole folder"
            }
          },
          "sides": {
            "minItems": 2,
            "maxItems": 2,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "pick": {
                  "type": "string",
                  "enum": [
                    "change",
                    "live"
                  ]
                },
                "ownerId": {
                  "anyOf": [
                    {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    },
                    {
                      "type": "string",
                      "const": "director"
                    }
                  ]
                },
                "name": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 200
                },
                "title": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 200
                },
                "taskId": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                },
                "frame": {
                  "description": "A demo frame (https or a small data URL), when there is one",
                  "type": "string",
                  "maxLength": 2048
                },
                "lines": {
                  "description": "What this side's version says (its changed lines)",
                  "type": "string",
                  "maxLength": 600
                }
              },
              "required": [
                "pick",
                "name",
                "title",
                "taskId"
              ],
              "additionalProperties": false
            }
          },
          "before": {
            "description": "The lines both sides started from",
            "type": "string",
            "maxLength": 600
          },
          "options": {
            "minItems": 2,
            "maxItems": 3,
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "pick": {
                  "type": "string",
                  "enum": [
                    "change",
                    "live",
                    "merged"
                  ]
                },
                "label": {
                  "type": "string",
                  "maxLength": 400
                }
              },
              "required": [
                "pick",
                "label"
              ],
              "additionalProperties": false
            }
          },
          "recommended": {
            "type": "string",
            "enum": [
              "change",
              "live",
              "merged"
            ]
          },
          "recommendedWhy": {
            "type": "string",
            "maxLength": 400
          },
          "stage": {
            "type": "string",
            "enum": [
              "asking-owners",
              "leader",
              "vote",
              "decided",
              "timed-out",
              "undone"
            ]
          },
          "deadlineAt": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991,
            "description": "Epoch ms: the Director's pick applies then"
          },
          "waitingFor": {
            "maxItems": 6,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            },
            "description": "Who may pick right now (owners, the leader, or voters who have not voted)"
          },
          "answered": {
            "maxItems": 6,
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1,
              "maxLength": 64,
              "pattern": "^[A-Za-z0-9_-]+$",
              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
            },
            "description": "Who has picked at this stage (what they picked stays hidden until the decision)"
          },
          "decided": {
            "type": "object",
            "properties": {
              "pick": {
                "type": "string",
                "enum": [
                  "change",
                  "live",
                  "merged"
                ]
              },
              "by": {
                "type": "string",
                "maxLength": 32
              },
              "why": {
                "type": "string",
                "maxLength": 600
              },
              "decisionId": {
                "type": "string",
                "minLength": 1,
                "maxLength": 64,
                "pattern": "^[A-Za-z0-9_-]+$",
                "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
              },
              "undoable": {
                "type": "boolean"
              }
            },
            "required": [
              "pick",
              "by",
              "why",
              "decisionId",
              "undoable"
            ],
            "additionalProperties": false
          }
        },
        "required": [
          "id",
          "text",
          "files",
          "sides",
          "options",
          "recommended",
          "recommendedWhy",
          "stage",
          "deadlineAt",
          "waitingFor",
          "answered"
        ],
        "additionalProperties": false,
        "description": "T-51b: a lane disagreement on the Board (server/mergequeue ConflictCardView)"
      }
    },
    "build": {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "queued",
            "running",
            "done",
            "failed"
          ]
        },
        "detail": {
          "type": "string",
          "maxLength": 1000
        },
        "playUrl": {
          "description": "Where everyone plays the build (absolute, or a path on the party server)",
          "type": "string",
          "maxLength": 2048
        },
        "engine": {
          "description": "T-38: the engine the build is for; absent: godot",
          "type": "string",
          "enum": [
            "godot",
            "roblox"
          ]
        },
        "download": {
          "description": "T-38: a Roblox build's place file, opened in Roblox Studio",
          "type": "object",
          "properties": {
            "url": {
              "type": "string",
              "maxLength": 2048,
              "description": "The .rbxl on the party server"
            },
            "file": {
              "type": "string",
              "maxLength": 128
            }
          },
          "required": [
            "url",
            "file"
          ],
          "additionalProperties": false
        },
        "publish": {
          "description": "T-38: whether \"Publish to Roblox\" is on (the host's Open Cloud key, T-37) and why not",
          "type": "object",
          "properties": {
            "on": {
              "type": "boolean"
            },
            "reason": {
              "type": "string",
              "maxLength": 400
            },
            "busy": {
              "description": "A publish is running",
              "type": "boolean"
            },
            "url": {
              "description": "The published place on roblox.com, after a publish",
              "type": "string",
              "maxLength": 2048
            },
            "version": {
              "description": "The place version the last publish made",
              "type": "integer",
              "exclusiveMinimum": 0,
              "maximum": 9007199254740991
            }
          },
          "required": [
            "on",
            "reason"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "status"
      ],
      "additionalProperties": false
    },
    "engine": {
      "description": "T-38: the game's engine once realize settled it (the target badge); absent: godot",
      "type": "string",
      "enum": [
        "godot",
        "roblox"
      ]
    }
  },
  "required": [
    "stage"
  ],
  "additionalProperties": false,
  "description": "Agent state outside the Board (not saved; rebuilt by the server)"
}
```

## PartyGame

The party's live game world (T-22)

```json
{
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "enum": [
        "starting",
        "running",
        "stopped",
        "crashed"
      ]
    },
    "url": {
      "type": "string",
      "maxLength": 2048,
      "description": "WebSocket for the game: a path on this origin (\"/play/<partyId>\", use ws:// or wss:// like the page) or a full ws(s):// URL; \"\" until known"
    },
    "version": {
      "type": "string",
      "maxLength": 64
    },
    "gameSlug": {
      "type": "string",
      "minLength": 1,
      "maxLength": 64,
      "pattern": "^[A-Za-z0-9_-]+$",
      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
    },
    "token": {
      "type": "string",
      "maxLength": 200,
      "description": "Party game token the game server checks (party members only)"
    },
    "players": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991,
      "description": "Players connected right now"
    },
    "restarts": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "error": {
      "description": "Plain words for the last crash",
      "type": "string",
      "maxLength": 2000
    },
    "web": {
      "description": "T-26: the web page of the party's own game at the world's base build (same origin; add server, token, member, name and base). Absent: the image's /worlds/<gameSlug>/ build",
      "type": "string",
      "maxLength": 2048,
      "pattern": "^\\/party-worlds\\/"
    }
  },
  "required": [
    "status",
    "url",
    "version",
    "gameSlug",
    "token",
    "players",
    "restarts"
  ],
  "additionalProperties": false,
  "description": "The party's live game world (T-22)"
}
```

## WorldReload

A change on its way into the party's running world (T-20b)

```json
{
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "event": {
          "type": "string",
          "const": "world.reloading"
        },
        "path": {
          "type": "string",
          "enum": [
            "live",
            "restart"
          ],
          "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
        },
        "what": {
          "type": "string",
          "maxLength": 280,
          "description": "What changed, in plain words (files or the reason for a restart)"
        },
        "who": {
          "description": "Who asked for the change",
          "type": "string",
          "maxLength": 80
        },
        "task": {
          "description": "The task, in plain words",
          "type": "string",
          "maxLength": 280
        },
        "taskId": {
          "description": "The Board task the change belongs to",
          "type": "string",
          "maxLength": 64
        }
      },
      "required": [
        "event",
        "path",
        "what"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "event": {
          "type": "string",
          "const": "world.reloaded"
        },
        "path": {
          "type": "string",
          "enum": [
            "live",
            "restart"
          ],
          "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
        },
        "what": {
          "type": "string",
          "maxLength": 280,
          "description": "What changed, in plain words (files or the reason for a restart)"
        },
        "who": {
          "description": "Who asked for the change",
          "type": "string",
          "maxLength": 80
        },
        "task": {
          "description": "The task, in plain words",
          "type": "string",
          "maxLength": 280
        },
        "taskId": {
          "description": "The Board task the change belongs to",
          "type": "string",
          "maxLength": 64
        },
        "version": {
          "type": "string",
          "maxLength": 64,
          "description": "The world's version now (a restart's new build, or the live patch's base)"
        },
        "patch": {
          "description": "The live patch's id",
          "type": "string",
          "maxLength": 64
        },
        "ms": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "From the start of the update to every player on it"
        },
        "lagging": {
          "description": "Players still catching up (they reconnect on their own)",
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "event",
        "path",
        "what",
        "version",
        "ms"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "event": {
          "type": "string",
          "const": "world.reload_failed"
        },
        "path": {
          "type": "string",
          "enum": [
            "live",
            "restart"
          ],
          "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
        },
        "what": {
          "type": "string",
          "maxLength": 280,
          "description": "What changed, in plain words (files or the reason for a restart)"
        },
        "who": {
          "description": "Who asked for the change",
          "type": "string",
          "maxLength": 80
        },
        "task": {
          "description": "The task, in plain words",
          "type": "string",
          "maxLength": 280
        },
        "taskId": {
          "description": "The Board task the change belongs to",
          "type": "string",
          "maxLength": 64
        },
        "reason": {
          "type": "string",
          "maxLength": 1000
        },
        "rollbackVersion": {
          "type": "string",
          "maxLength": 64,
          "description": "The version the world runs after the failure (the one before the change)"
        }
      },
      "required": [
        "event",
        "path",
        "what",
        "reason",
        "rollbackVersion"
      ],
      "additionalProperties": false
    }
  ],
  "description": "A change on its way into the party's running world (T-20b)"
}
```

## ClientMessage

Client to server

```json
{
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "join"
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "inviteToken": {
          "description": "A new guest joins with an invite",
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "hostToken": {
          "description": "The host joins (from POST /parties)",
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "memberToken": {
          "description": "Rejoin as the same member (from welcome)",
          "type": "string",
          "minLength": 1,
          "maxLength": 256
        },
        "buddy": {
          "description": "Buddy name and voice; server picks a default when absent",
          "type": "object",
          "properties": {
            "name": {
              "type": "string",
              "minLength": 1,
              "maxLength": 200
            },
            "voice": {
              "description": "Voice preset name; text only when absent",
              "type": "string",
              "minLength": 1,
              "maxLength": 200
            }
          },
          "required": [
            "name"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "v",
        "type",
        "name"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "chat-to-buddy"
        },
        "text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        },
        "via": {
          "description": "T-50: typed (default) or a push-to-talk transcript; stored like any chat, audio never sent",
          "type": "string",
          "enum": [
            "text",
            "voice"
          ]
        }
      },
      "required": [
        "v",
        "type",
        "text"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "vote"
        },
        "cardId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "value": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": -1
            },
            {
              "type": "number",
              "const": 0
            }
          ],
          "description": "0 takes the vote back"
        }
      },
      "required": [
        "v",
        "type",
        "cardId",
        "value"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "claim-lane"
        },
        "laneId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "release": {
          "description": "True gives the lane back to the Director",
          "type": "boolean"
        }
      },
      "required": [
        "v",
        "type",
        "laneId"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "approve-plan"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "ready"
        },
        "ready": {
          "type": "boolean",
          "description": "true: \"I'm in\"; false takes it back"
        }
      },
      "required": [
        "v",
        "type",
        "ready"
      ],
      "additionalProperties": false,
      "description": "UI-4 ready-check: a member is in (or not) on the plan waiting now; never approves by itself"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "lock-plan"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "UI-4: the host (or the leader in leader mode) locks the plan in. everyone mode: once every connected member is in; leader and inspire modes: any time"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "set-mode"
        },
        "mode": {
          "type": "string",
          "enum": [
            "everyone",
            "leader",
            "inspire"
          ],
          "description": "everyone: all pitch, Director merges, group votes. leader: one person leads, ties go to them. inspire: Director offers pitches."
        },
        "leaderId": {
          "description": "Required in leader mode",
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$"
        }
      },
      "required": [
        "v",
        "type",
        "mode"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "start-phase"
        },
        "phase": {
          "type": "string",
          "enum": [
            "lobby",
            "ideate",
            "realize",
            "implement",
            "play"
          ],
          "description": "The group's creation cycle: ideate, realize, implement, then play."
        }
      },
      "required": [
        "v",
        "type",
        "phase"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "playtest"
        },
        "fun": {
          "type": "integer",
          "minimum": 1,
          "maximum": 5
        },
        "note": {
          "description": "What to change",
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        },
        "tags": {
          "description": "UI-5: the fun card's tag chips (additive)",
          "maxItems": 4,
          "type": "array",
          "items": {
            "type": "string",
            "enum": [
              "too-hard",
              "too-easy",
              "confusing",
              "more"
            ]
          }
        },
        "more": {
          "description": "UI-5 \"Say more\": keep the score and tags; the buddy asks what to change in chat (additive)",
          "type": "boolean"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "realize-vote"
        },
        "answer": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "An option id or letter, the member's own words, or \"ok\" for the recommended answer"
        },
        "lock": {
          "description": "Host (or leader) only: settle the question with this answer now",
          "type": "boolean"
        }
      },
      "required": [
        "v",
        "type",
        "answer"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "reject-plan"
        },
        "reason": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000,
          "description": "What to change; the Producer revises when the rejection carries"
        }
      },
      "required": [
        "v",
        "type",
        "reason"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "skip-wait"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "Host (or leader): end the Director's current wait now"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "join-world"
        },
        "gameSlug": {
          "description": "Game folder; default: the party's gameSlug, else the server's default world",
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "Start the party's game world if it is not running; the answer is a `game` message"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "playtest-start"
        },
        "minutes": {
          "description": "How long everyone plays before the questions (default 5)",
          "type": "integer",
          "minimum": 1,
          "maximum": 60
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "Host (or leader): freeze the game as a version and start a playtest (version 3)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "playtest-end"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "Host (or leader): end the play time now; buddies ask their questions (version 3)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "rollback"
        },
        "version": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991,
          "description": "The version number to go back to"
        },
        "confirm": {
          "type": "boolean",
          "const": true,
          "description": "The host confirmed in the client"
        }
      },
      "required": [
        "v",
        "type",
        "version",
        "confirm"
      ],
      "additionalProperties": false,
      "description": "Host only: roll the game back to a version (a new commit that restores it; version 3)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "conflict-pick"
        },
        "cardId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "pick": {
          "type": "string",
          "enum": [
            "change",
            "live",
            "merged",
            "either"
          ],
          "description": "A version by side (change = the waiting one, live = in the game now); either: an owner doesn't mind"
        }
      },
      "required": [
        "v",
        "type",
        "cardId",
        "pick"
      ],
      "additionalProperties": false,
      "description": "T-51b: an answer on a conflict card: an owner first, then the leader (leader mode) or a voter (everyone mode)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "conflict-undo"
        },
        "decisionId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        }
      },
      "required": [
        "v",
        "type",
        "decisionId"
      ],
      "additionalProperties": false,
      "description": "T-51b: one-tap Undo of the Director's pick (either owner, the host or the leader)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "vote-done"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "UI-3: I'm done voting in the open vote session (version 5)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "vote-reveal"
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false,
      "description": "UI-3: host (or leader): reveal the open vote now (the Board's session, else the hidden style question; version 5)"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "anyOf": [
            {
              "type": "number",
              "const": 1
            },
            {
              "type": "number",
              "const": 2
            },
            {
              "type": "number",
              "const": 3
            },
            {
              "type": "number",
              "const": 4
            },
            {
              "type": "number",
              "const": 5
            }
          ],
          "description": "Protocol version (1 to 5)"
        },
        "type": {
          "type": "string",
          "const": "publish-roblox"
        },
        "confirm": {
          "type": "boolean",
          "const": true,
          "description": "The host confirmed in the client"
        }
      },
      "required": [
        "v",
        "type",
        "confirm"
      ],
      "additionalProperties": false,
      "description": "T-38: host only: publish the party's built .rbxl to the host's Roblox place (T-37 Open Cloud; refused while its keys are missing)"
    }
  ],
  "description": "Client to server"
}
```

## ServerMessage

Server to client

```json
{
  "anyOf": [
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "state"
        },
        "seq": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Increases by one per update; a gap means ask for a full state"
        },
        "full": {
          "description": "Whole state (on join or after a gap)",
          "type": "object",
          "properties": {
            "party": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                },
                "hostId": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Member id of the host (pays, sets the mode)"
                },
                "mode": {
                  "type": "string",
                  "enum": [
                    "everyone",
                    "leader",
                    "inspire"
                  ],
                  "description": "everyone: all pitch, Director merges, group votes. leader: one person leads, ties go to them. inspire: Director offers pitches."
                },
                "leaderId": {
                  "description": "Set in leader mode: the member who breaks ties",
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$"
                },
                "phase": {
                  "type": "string",
                  "enum": [
                    "lobby",
                    "ideate",
                    "realize",
                    "implement",
                    "play"
                  ],
                  "description": "The group's creation cycle: ideate, realize, implement, then play."
                },
                "gameSlug": {
                  "description": "Folder name under games/ once a game exists",
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$"
                },
                "budgetUsd": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 10000,
                  "description": "Host's model and build budget for this party"
                },
                "planApproved": {
                  "default": false,
                  "description": "True once the host (or leader) approved the lanes and tasks",
                  "type": "boolean"
                },
                "ready": {
                  "description": "UI-4 ready-check: members who tapped \"I'm in\" for the plan waiting now (cleared by each new plan)",
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  }
                }
              },
              "required": [
                "id",
                "hostId",
                "mode",
                "phase",
                "budgetUsd",
                "planApproved"
              ],
              "additionalProperties": false,
              "description": "One party: a host, friends, a mode and a phase"
            },
            "members": {
              "maxItems": 6,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "role": {
                    "type": "string",
                    "enum": [
                      "host",
                      "friend"
                    ]
                  },
                  "buddy": {
                    "type": "object",
                    "properties": {
                      "name": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 200
                      },
                      "voice": {
                        "description": "Voice preset name; text only when absent",
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 200
                      }
                    },
                    "required": [
                      "name"
                    ],
                    "additionalProperties": false,
                    "description": "A member's own AI buddy"
                  },
                  "lanes": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    },
                    "description": "Lane ids this member owns"
                  },
                  "connected": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "id",
                  "name",
                  "role",
                  "buddy",
                  "lanes",
                  "connected"
                ],
                "additionalProperties": false,
                "description": "A person in the party (2 to 6 per party)"
              }
            },
            "cards": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "authorId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Member id, or \"director\""
                  },
                  "kind": {
                    "type": "string",
                    "enum": [
                      "pitch",
                      "idea",
                      "objection",
                      "merged",
                      "asset"
                    ],
                    "description": "asset (UI-8): a free-library asset a friend pinned with \"Start from this\" (an `asset` link holds its catalog id)"
                  },
                  "title": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "oneLine": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 280
                  },
                  "refs": {
                    "maxItems": 20,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "maxLength": 512
                    },
                    "description": "Version 1 free-text references, kept so saved parties load; new cards use links"
                  },
                  "links": {
                    "description": "Typed references: games, links, images, other cards, members, vibes",
                    "maxItems": 20,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "game",
                            "url",
                            "image",
                            "card",
                            "member",
                            "vibe",
                            "asset"
                          ],
                          "description": "game: a game named as a reference. url, image: a link. card: another card's id. member: a member's id (e.g. the leader an idea is for). vibe: an inspire-mode vibe chip id. asset (UI-8): a free-library catalog id, \"<source>/<pack>/<name>\""
                        },
                        "value": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 512
                        }
                      },
                      "required": [
                        "kind",
                        "value"
                      ],
                      "additionalProperties": false,
                      "description": "A typed reference on a card (version 2; replaces the free-text refs)"
                    }
                  },
                  "imageUrl": {
                    "type": "string",
                    "maxLength": 2048,
                    "format": "uri"
                  },
                  "votes": {
                    "type": "object",
                    "propertyNames": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    },
                    "additionalProperties": {
                      "anyOf": [
                        {
                          "type": "number",
                          "const": 1
                        },
                        {
                          "type": "number",
                          "const": -1
                        }
                      ]
                    },
                    "description": "memberId to +1 or -1; a member has at most one vote per card"
                  },
                  "parentIds": {
                    "description": "For merged cards: the cards it merges",
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    }
                  }
                },
                "required": [
                  "id",
                  "authorId",
                  "kind",
                  "title",
                  "oneLine",
                  "refs",
                  "votes"
                ],
                "additionalProperties": false,
                "description": "A pitch, idea, objection, Director-merged pitch or pinned library asset on the Board"
              }
            },
            "lanes": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "name": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "ownerId": {
                    "description": "Member id, or \"director\" when unowned",
                    "anyOf": [
                      {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      {
                        "type": "string",
                        "const": "director"
                      }
                    ]
                  }
                },
                "required": [
                  "id",
                  "name"
                ],
                "additionalProperties": false,
                "description": "A slice of the game (combat, world, UI, audio...) one person directs"
              }
            },
            "tasks": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "laneId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "title": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "acceptance": {
                    "minItems": 1,
                    "maxItems": 20,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 500
                    }
                  },
                  "status": {
                    "type": "string",
                    "enum": [
                      "todo",
                      "doing",
                      "review",
                      "done",
                      "failed"
                    ]
                  },
                  "agent": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "description": "Agent role doing the work, e.g. worker, art-director"
                  },
                  "gate": {
                    "type": "object",
                    "properties": {
                      "build": {
                        "type": "string",
                        "enum": [
                          "pending",
                          "pass",
                          "fail"
                        ]
                      },
                      "playtest": {
                        "type": "string",
                        "enum": [
                          "pending",
                          "pass",
                          "fail",
                          "skipped"
                        ],
                        "description": "\"skipped\" (T-38): the engine has no headless playtest (Roblox), so the playtest gate did not run; only the playtest gate can be skipped"
                      },
                      "reviewer": {
                        "type": "string",
                        "enum": [
                          "pending",
                          "pass",
                          "fail"
                        ]
                      }
                    },
                    "required": [
                      "build",
                      "playtest",
                      "reviewer"
                    ],
                    "additionalProperties": false,
                    "description": "Gate results (T-07): build check, headless playtest, Reviewer judge"
                  },
                  "progress": {
                    "description": "One-line plain status and progress from the harness",
                    "type": "object",
                    "properties": {
                      "pct": {
                        "type": "integer",
                        "minimum": 0,
                        "maximum": 100
                      },
                      "line": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 140
                      }
                    },
                    "required": [
                      "pct",
                      "line"
                    ],
                    "additionalProperties": false
                  },
                  "changes": {
                    "description": "Plain-language list of what changed (from the worker's diff summary), never code",
                    "maxItems": 8,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 140
                    }
                  },
                  "etaMin": {
                    "description": "Harness estimate in minutes",
                    "type": "number",
                    "minimum": 0,
                    "maximum": 600
                  },
                  "evidence": {
                    "type": "object",
                    "properties": {
                      "mode": {
                        "type": "string",
                        "enum": [
                          "real",
                          "dry"
                        ],
                        "description": "real: Claude workers and the gates; dry: T-15's $0 stand-ins"
                      },
                      "frames": {
                        "maxItems": 6,
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 500
                        },
                        "description": "Demo frames (T-08c), absolute or /play/ URLs"
                      },
                      "demo": {
                        "description": "The input demo's expectations",
                        "type": "object",
                        "properties": {
                          "passed": {
                            "type": "integer",
                            "minimum": 0,
                            "maximum": 9007199254740991
                          },
                          "failed": {
                            "type": "integer",
                            "minimum": 0,
                            "maximum": 9007199254740991
                          }
                        },
                        "required": [
                          "passed",
                          "failed"
                        ],
                        "additionalProperties": false
                      },
                      "files": {
                        "description": "How many files the merged change touched",
                        "type": "integer",
                        "minimum": 0,
                        "maximum": 10000
                      }
                    },
                    "required": [
                      "mode",
                      "frames"
                    ],
                    "additionalProperties": false,
                    "description": "Evidence behind a task's result (T-47)"
                  }
                },
                "required": [
                  "id",
                  "laneId",
                  "title",
                  "acceptance",
                  "status",
                  "agent"
                ],
                "additionalProperties": false,
                "description": "One unit of work in a lane, built by the studio harness"
              }
            },
            "claims": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "path": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 512,
                    "description": "Path relative to the game folder; a trailing / claims a whole folder"
                  },
                  "laneId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "taskId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  }
                },
                "required": [
                  "path",
                  "laneId",
                  "taskId"
                ],
                "additionalProperties": false,
                "description": "A lane's hold on a file or folder while a task edits it"
              }
            },
            "status": {
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "agent": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "text": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 280
                  },
                  "pct": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "cardIds": {
                    "description": "UI-3: the cards the agent is working on (its avatar shows on them)",
                    "maxItems": 12,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    }
                  }
                },
                "required": [
                  "agent",
                  "text",
                  "pct"
                ],
                "additionalProperties": false,
                "description": "Live status line for one agent (latest per agent is kept)"
              }
            },
            "vote": {
              "description": "UI-3: the open (or last revealed) vote session",
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                },
                "kind": {
                  "type": "string",
                  "enum": [
                    "pitches",
                    "vibes"
                  ],
                  "description": "pitches: the game to make (merged or inspire pitches). vibes: inspire mode's vibe chips"
                },
                "options": {
                  "minItems": 1,
                  "maxItems": 12,
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "description": "The card ids being voted on"
                },
                "perPerson": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 12,
                  "description": "Picks each member has (+1 votes over the options)"
                },
                "startedAt": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "Epoch ms"
                },
                "endsAt": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "Epoch ms: the votes are revealed then at the latest"
                },
                "done": {
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "description": "Who is done (tapped I'm done, or voted fully); never what they picked"
                },
                "locked": {
                  "description": "Who tapped I'm done: their picks are final",
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  }
                },
                "status": {
                  "type": "string",
                  "enum": [
                    "open",
                    "revealed"
                  ]
                },
                "endedBy": {
                  "type": "string",
                  "enum": [
                    "timer",
                    "all-done",
                    "host"
                  ],
                  "description": "timer: time ran out. all-done: everyone connected is done. host: the host (or leader) revealed"
                },
                "result": {
                  "description": "The tally after the reveal: the winner, or the cards tied for a runoff",
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "enum": [
                        "winner",
                        "runoff",
                        "leader-decides",
                        "no-votes"
                      ]
                    },
                    "cardIds": {
                      "maxItems": 12,
                      "type": "array",
                      "items": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      }
                    }
                  },
                  "required": [
                    "kind",
                    "cardIds"
                  ],
                  "additionalProperties": false
                }
              },
              "required": [
                "id",
                "kind",
                "options",
                "perPerson",
                "startedAt",
                "endsAt",
                "done",
                "status"
              ],
              "additionalProperties": false
            }
          },
          "required": [
            "party",
            "members",
            "cards",
            "lanes",
            "tasks",
            "claims",
            "status"
          ],
          "additionalProperties": false
        },
        "patch": {
          "description": "Changes since seq - 1",
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "op": {
                "type": "string",
                "enum": [
                  "add",
                  "remove",
                  "replace"
                ]
              },
              "path": {
                "type": "string",
                "description": "JSON Pointer into BoardState, e.g. /cards/0/votes/m1"
              },
              "value": {}
            },
            "required": [
              "op",
              "path"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "v",
        "type",
        "seq"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "buddy-say"
        },
        "memberId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Whose buddy is speaking"
        },
        "buddyName": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        },
        "choices": {
          "description": "UI-2: quick replies for a buddy question (2 to 4); a tap sends the chip's words as chat-to-buddy. Additive: older clients ignore it",
          "minItems": 2,
          "maxItems": 4,
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 60
          }
        }
      },
      "required": [
        "v",
        "type",
        "memberId",
        "buddyName",
        "text"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "notice"
        },
        "level": {
          "type": "string",
          "enum": [
            "info",
            "warn",
            "error"
          ]
        },
        "code": {
          "description": "Machine-readable, e.g. an action error code",
          "type": "string",
          "maxLength": 64
        },
        "text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        }
      },
      "required": [
        "v",
        "type",
        "level",
        "text"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "welcome"
        },
        "partyId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
        },
        "memberId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$",
          "description": "Who this connection is in the party"
        },
        "memberToken": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "description": "Join again as this member later (keep it private)"
        },
        "maxMembers": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "v",
        "type",
        "partyId",
        "memberId",
        "memberToken",
        "maxMembers"
      ],
      "additionalProperties": false,
      "description": "Sent once per join, before the first state"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "session"
        },
        "session": {
          "type": "object",
          "properties": {
            "stage": {
              "type": "string",
              "enum": [
                "idle",
                "ideate",
                "questions",
                "approval",
                "revising",
                "approved",
                "building",
                "built",
                "failed"
              ],
              "description": "Where the party's agents are: the Director ideating, realize questions, plan approval, the build"
            },
            "director": {
              "description": "The Director's ideate stage; canSkip when the host (or leader) may end the wait",
              "type": "object",
              "properties": {
                "stage": {
                  "type": "string",
                  "maxLength": 32
                },
                "canSkip": {
                  "type": "boolean"
                }
              },
              "required": [
                "stage",
                "canSkip"
              ],
              "additionalProperties": false
            },
            "question": {
              "description": "The open realize vote",
              "type": "object",
              "properties": {
                "step": {
                  "type": "string",
                  "maxLength": 32
                },
                "text": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 4000
                },
                "options": {
                  "maxItems": 12,
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64
                      },
                      "label": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 280
                      }
                    },
                    "required": [
                      "id",
                      "label"
                    ],
                    "additionalProperties": false
                  }
                },
                "recommended": {
                  "type": "string",
                  "maxLength": 64
                },
                "deadline": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "Epoch ms: after it, non-voters take the recommended answer"
                },
                "votes": {
                  "type": "object",
                  "propertyNames": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "additionalProperties": {
                    "type": "string",
                    "maxLength": 200
                  },
                  "description": "memberId to the option id (or own words) they voted; only your own while hidden"
                },
                "hidden": {
                  "description": "UI-3: votes stay hidden until the question settles (the style vote)",
                  "type": "boolean"
                },
                "voted": {
                  "description": "UI-3: who has voted (never what)",
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  }
                }
              },
              "required": [
                "step",
                "text",
                "options",
                "recommended",
                "deadline",
                "votes"
              ],
              "additionalProperties": false
            },
            "styleOptions": {
              "description": "The Art Director's looks for this game",
              "maxItems": 6,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64
                  },
                  "label": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 280
                  }
                },
                "required": [
                  "id",
                  "label"
                ],
                "additionalProperties": false
              }
            },
            "style": {
              "description": "The look the group picked",
              "type": "string",
              "maxLength": 280
            },
            "answers": {
              "description": "Realize answers so far",
              "maxItems": 12,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "step": {
                    "type": "string",
                    "maxLength": 32
                  },
                  "label": {
                    "type": "string",
                    "maxLength": 280
                  },
                  "how": {
                    "type": "string",
                    "enum": [
                      "votes",
                      "lock",
                      "timeout"
                    ]
                  },
                  "value": {
                    "description": "UI-3: the winning option id (or own words)",
                    "type": "string",
                    "maxLength": 200
                  },
                  "counts": {
                    "description": "UI-3: votes per option, for the reveal",
                    "type": "object",
                    "propertyNames": {
                      "type": "string",
                      "maxLength": 200
                    },
                    "additionalProperties": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "defaulted": {
                    "description": "UI-10: who didn't vote in time and took the recommended answer, for the reveal",
                    "maxItems": 6,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    }
                  }
                },
                "required": [
                  "step",
                  "label",
                  "how"
                ],
                "additionalProperties": false
              }
            },
            "plan": {
              "type": "object",
              "properties": {
                "revision": {
                  "type": "integer",
                  "exclusiveMinimum": 0,
                  "maximum": 9007199254740991
                },
                "approvals": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  }
                },
                "rejections": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "memberId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "reason": {
                        "type": "string",
                        "maxLength": 4000
                      }
                    },
                    "required": [
                      "memberId",
                      "reason"
                    ],
                    "additionalProperties": false
                  }
                },
                "rule": {
                  "type": "string",
                  "enum": [
                    "majority",
                    "leader",
                    "host"
                  ],
                  "description": "Who approves: a majority, the leader, or the host"
                }
              },
              "required": [
                "revision",
                "approvals",
                "rejections",
                "rule"
              ],
              "additionalProperties": false
            },
            "playtest": {
              "description": "The current playtest (version 3)",
              "type": "object",
              "properties": {
                "stage": {
                  "type": "string",
                  "enum": [
                    "playing",
                    "feedback",
                    "proposing",
                    "proposed",
                    "failed"
                  ],
                  "description": "playing: everyone plays; feedback: buddies ask; proposing: the Director clusters notes; proposed: tasks wait for approval"
                },
                "version": {
                  "type": "integer",
                  "exclusiveMinimum": 0,
                  "maximum": 9007199254740991
                },
                "playUrl": {
                  "type": "string",
                  "maxLength": 2048,
                  "description": "The frozen version's play link"
                },
                "endsAt": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "Epoch ms: play time ends (then the questions), or the feedback deadline"
                },
                "responses": {
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "memberId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "fun": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 5
                      },
                      "done": {
                        "type": "boolean"
                      }
                    },
                    "required": [
                      "memberId",
                      "done"
                    ],
                    "additionalProperties": false
                  }
                },
                "detail": {
                  "type": "string",
                  "maxLength": 1000
                }
              },
              "required": [
                "stage",
                "version",
                "playUrl",
                "endsAt",
                "responses"
              ],
              "additionalProperties": false
            },
            "sprint": {
              "description": "The next sprint the Director proposed from playtest notes; each task names the notes that caused it (version 3)",
              "type": "object",
              "properties": {
                "version": {
                  "type": "integer",
                  "exclusiveMinimum": 0,
                  "maximum": 9007199254740991,
                  "description": "The version the notes came from"
                },
                "clusters": {
                  "maxItems": 12,
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "theme": {
                        "type": "string",
                        "maxLength": 200
                      },
                      "noteIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 64,
                          "pattern": "^[A-Za-z0-9_-]+$",
                          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                        }
                      }
                    },
                    "required": [
                      "theme",
                      "noteIds"
                    ],
                    "additionalProperties": false
                  }
                },
                "tasks": {
                  "maxItems": 6,
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "taskId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "title": {
                        "type": "string",
                        "maxLength": 200
                      },
                      "laneId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "noteIds": {
                        "type": "array",
                        "items": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 64,
                          "pattern": "^[A-Za-z0-9_-]+$",
                          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                        }
                      }
                    },
                    "required": [
                      "taskId",
                      "title",
                      "laneId",
                      "noteIds"
                    ],
                    "additionalProperties": false
                  }
                },
                "notes": {
                  "maxItems": 30,
                  "type": "array",
                  "items": {
                    "type": "object",
                    "properties": {
                      "id": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "memberId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "fun": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 5
                      },
                      "text": {
                        "type": "string",
                        "maxLength": 500
                      }
                    },
                    "required": [
                      "id",
                      "memberId",
                      "text"
                    ],
                    "additionalProperties": false
                  }
                }
              },
              "required": [
                "version",
                "clusters",
                "tasks",
                "notes"
              ],
              "additionalProperties": false
            },
            "versions": {
              "description": "Version history, oldest first (version 3)",
              "maxItems": 100,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "n": {
                    "type": "integer",
                    "exclusiveMinimum": 0,
                    "maximum": 9007199254740991
                  },
                  "tag": {
                    "type": "string",
                    "maxLength": 64
                  },
                  "buildId": {
                    "type": "string",
                    "maxLength": 64
                  },
                  "playUrl": {
                    "type": "string",
                    "maxLength": 2048
                  },
                  "at": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "avgFun": {
                    "type": "number",
                    "minimum": 1,
                    "maximum": 5
                  },
                  "notes": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  },
                  "current": {
                    "type": "boolean",
                    "description": "The game's files are this version now"
                  },
                  "by": {
                    "description": "UI-5: the member who froze it (started the playtest)",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$"
                  },
                  "what": {
                    "description": "UI-5: what changed since the version before, in plain words",
                    "type": "string",
                    "maxLength": 200
                  }
                },
                "required": [
                  "n",
                  "tag",
                  "buildId",
                  "playUrl",
                  "at",
                  "notes",
                  "current"
                ],
                "additionalProperties": false
              }
            },
            "callouts": {
              "description": "Call-outs in the live world, newest last (T-21)",
              "maxItems": 50,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "memberId": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "text": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 4000
                  },
                  "screenshotUrl": {
                    "type": "string",
                    "maxLength": 2048,
                    "format": "uri"
                  },
                  "pos": {
                    "description": "World position the member pointed at",
                    "type": "object",
                    "properties": {
                      "x": {
                        "type": "number"
                      },
                      "y": {
                        "type": "number"
                      },
                      "z": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "x",
                      "y",
                      "z"
                    ],
                    "additionalProperties": false
                  },
                  "objectId": {
                    "type": "string",
                    "maxLength": 256
                  },
                  "routedTo": {
                    "description": "Lane id or agent the call-out went to",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "chips": {
                    "description": "Quick chips the caller picked",
                    "maxItems": 4,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "enum": [
                        "too-fast",
                        "wrong-color",
                        "too-big",
                        "broken"
                      ],
                      "description": "Quick chips on the call-out sheet: too fast, wrong color, too big, broken"
                    }
                  },
                  "label": {
                    "description": "The thing's node name in the game",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200
                  },
                  "scene": {
                    "description": "Scene file of the thing, relative to the game folder",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 512
                  },
                  "script": {
                    "description": "Script file of the thing, relative to the game folder",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 512
                  },
                  "marker": {
                    "description": "Where on the screenshot the caller pointed",
                    "type": "object",
                    "properties": {
                      "x": {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1
                      },
                      "y": {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 1
                      }
                    },
                    "required": [
                      "x",
                      "y"
                    ],
                    "additionalProperties": false
                  },
                  "status": {
                    "type": "string",
                    "enum": [
                      "confirming",
                      "open",
                      "fixed",
                      "dropped",
                      "failed"
                    ],
                    "description": "confirming: the caller's buddy asked to confirm. open: a task exists. fixed: the task is done and the world updated. dropped: the caller said no. failed: the task failed its gates"
                  },
                  "confirm": {
                    "description": "The one-line question the caller's buddy asked",
                    "type": "string",
                    "maxLength": 280
                  },
                  "laneId": {
                    "description": "The lane whose agent got the task",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$"
                  },
                  "taskId": {
                    "description": "The Board task made from it",
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$"
                  },
                  "at": {
                    "description": "Epoch ms when it was made",
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "id",
                  "memberId",
                  "text"
                ],
                "additionalProperties": false,
                "description": "\"That's not how I imagined it\": a pointer at the live world (T-21)"
              }
            },
            "conflicts": {
              "description": "T-51b: lane disagreements on the Board, newest last (open ones and the last decided)",
              "maxItems": 6,
              "type": "array",
              "items": {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 64,
                    "pattern": "^[A-Za-z0-9_-]+$",
                    "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                  },
                  "text": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 4000,
                    "description": "\"Ana wants X, Ben wants Y. Both change scripts/player.gd.\""
                  },
                  "files": {
                    "maxItems": 20,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 512,
                      "description": "Path relative to the game folder; a trailing / claims a whole folder"
                    }
                  },
                  "sides": {
                    "minItems": 2,
                    "maxItems": 2,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "pick": {
                          "type": "string",
                          "enum": [
                            "change",
                            "live"
                          ]
                        },
                        "ownerId": {
                          "anyOf": [
                            {
                              "type": "string",
                              "minLength": 1,
                              "maxLength": 64,
                              "pattern": "^[A-Za-z0-9_-]+$",
                              "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                            },
                            {
                              "type": "string",
                              "const": "director"
                            }
                          ]
                        },
                        "name": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 200
                        },
                        "title": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 200
                        },
                        "taskId": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 64,
                          "pattern": "^[A-Za-z0-9_-]+$",
                          "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                        },
                        "frame": {
                          "description": "A demo frame (https or a small data URL), when there is one",
                          "type": "string",
                          "maxLength": 2048
                        },
                        "lines": {
                          "description": "What this side's version says (its changed lines)",
                          "type": "string",
                          "maxLength": 600
                        }
                      },
                      "required": [
                        "pick",
                        "name",
                        "title",
                        "taskId"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "before": {
                    "description": "The lines both sides started from",
                    "type": "string",
                    "maxLength": 600
                  },
                  "options": {
                    "minItems": 2,
                    "maxItems": 3,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "pick": {
                          "type": "string",
                          "enum": [
                            "change",
                            "live",
                            "merged"
                          ]
                        },
                        "label": {
                          "type": "string",
                          "maxLength": 400
                        }
                      },
                      "required": [
                        "pick",
                        "label"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "recommended": {
                    "type": "string",
                    "enum": [
                      "change",
                      "live",
                      "merged"
                    ]
                  },
                  "recommendedWhy": {
                    "type": "string",
                    "maxLength": 400
                  },
                  "stage": {
                    "type": "string",
                    "enum": [
                      "asking-owners",
                      "leader",
                      "vote",
                      "decided",
                      "timed-out",
                      "undone"
                    ]
                  },
                  "deadlineAt": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991,
                    "description": "Epoch ms: the Director's pick applies then"
                  },
                  "waitingFor": {
                    "maxItems": 6,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    },
                    "description": "Who may pick right now (owners, the leader, or voters who have not voted)"
                  },
                  "answered": {
                    "maxItems": 6,
                    "type": "array",
                    "items": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 64,
                      "pattern": "^[A-Za-z0-9_-]+$",
                      "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                    },
                    "description": "Who has picked at this stage (what they picked stays hidden until the decision)"
                  },
                  "decided": {
                    "type": "object",
                    "properties": {
                      "pick": {
                        "type": "string",
                        "enum": [
                          "change",
                          "live",
                          "merged"
                        ]
                      },
                      "by": {
                        "type": "string",
                        "maxLength": 32
                      },
                      "why": {
                        "type": "string",
                        "maxLength": 600
                      },
                      "decisionId": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 64,
                        "pattern": "^[A-Za-z0-9_-]+$",
                        "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                      },
                      "undoable": {
                        "type": "boolean"
                      }
                    },
                    "required": [
                      "pick",
                      "by",
                      "why",
                      "decisionId",
                      "undoable"
                    ],
                    "additionalProperties": false
                  }
                },
                "required": [
                  "id",
                  "text",
                  "files",
                  "sides",
                  "options",
                  "recommended",
                  "recommendedWhy",
                  "stage",
                  "deadlineAt",
                  "waitingFor",
                  "answered"
                ],
                "additionalProperties": false,
                "description": "T-51b: a lane disagreement on the Board (server/mergequeue ConflictCardView)"
              }
            },
            "build": {
              "type": "object",
              "properties": {
                "status": {
                  "type": "string",
                  "enum": [
                    "queued",
                    "running",
                    "done",
                    "failed"
                  ]
                },
                "detail": {
                  "type": "string",
                  "maxLength": 1000
                },
                "playUrl": {
                  "description": "Where everyone plays the build (absolute, or a path on the party server)",
                  "type": "string",
                  "maxLength": 2048
                },
                "engine": {
                  "description": "T-38: the engine the build is for; absent: godot",
                  "type": "string",
                  "enum": [
                    "godot",
                    "roblox"
                  ]
                },
                "download": {
                  "description": "T-38: a Roblox build's place file, opened in Roblox Studio",
                  "type": "object",
                  "properties": {
                    "url": {
                      "type": "string",
                      "maxLength": 2048,
                      "description": "The .rbxl on the party server"
                    },
                    "file": {
                      "type": "string",
                      "maxLength": 128
                    }
                  },
                  "required": [
                    "url",
                    "file"
                  ],
                  "additionalProperties": false
                },
                "publish": {
                  "description": "T-38: whether \"Publish to Roblox\" is on (the host's Open Cloud key, T-37) and why not",
                  "type": "object",
                  "properties": {
                    "on": {
                      "type": "boolean"
                    },
                    "reason": {
                      "type": "string",
                      "maxLength": 400
                    },
                    "busy": {
                      "description": "A publish is running",
                      "type": "boolean"
                    },
                    "url": {
                      "description": "The published place on roblox.com, after a publish",
                      "type": "string",
                      "maxLength": 2048
                    },
                    "version": {
                      "description": "The place version the last publish made",
                      "type": "integer",
                      "exclusiveMinimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "required": [
                    "on",
                    "reason"
                  ],
                  "additionalProperties": false
                }
              },
              "required": [
                "status"
              ],
              "additionalProperties": false
            },
            "engine": {
              "description": "T-38: the game's engine once realize settled it (the target badge); absent: godot",
              "type": "string",
              "enum": [
                "godot",
                "roblox"
              ]
            }
          },
          "required": [
            "stage"
          ],
          "additionalProperties": false,
          "description": "Agent state outside the Board (not saved; rebuilt by the server)"
        }
      },
      "required": [
        "v",
        "type",
        "session"
      ],
      "additionalProperties": false,
      "description": "The whole session, on join and on every change"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "game"
        },
        "game": {
          "anyOf": [
            {
              "type": "object",
              "properties": {
                "status": {
                  "type": "string",
                  "enum": [
                    "starting",
                    "running",
                    "stopped",
                    "crashed"
                  ]
                },
                "url": {
                  "type": "string",
                  "maxLength": 2048,
                  "description": "WebSocket for the game: a path on this origin (\"/play/<partyId>\", use ws:// or wss:// like the page) or a full ws(s):// URL; \"\" until known"
                },
                "version": {
                  "type": "string",
                  "maxLength": 64
                },
                "gameSlug": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 64,
                  "pattern": "^[A-Za-z0-9_-]+$",
                  "description": "Stable id: letters, digits, - and _ (1 to 64 chars)"
                },
                "token": {
                  "type": "string",
                  "maxLength": 200,
                  "description": "Party game token the game server checks (party members only)"
                },
                "players": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "Players connected right now"
                },
                "restarts": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                },
                "error": {
                  "description": "Plain words for the last crash",
                  "type": "string",
                  "maxLength": 2000
                },
                "web": {
                  "description": "T-26: the web page of the party's own game at the world's base build (same origin; add server, token, member, name and base). Absent: the image's /worlds/<gameSlug>/ build",
                  "type": "string",
                  "maxLength": 2048,
                  "pattern": "^\\/party-worlds\\/"
                }
              },
              "required": [
                "status",
                "url",
                "version",
                "gameSlug",
                "token",
                "players",
                "restarts"
              ],
              "additionalProperties": false,
              "description": "The party's live game world (T-22)"
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "required": [
        "v",
        "type",
        "game"
      ],
      "additionalProperties": false,
      "description": "The party's game world: on join (when one exists), on join-world, and on every change"
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 5,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "world"
        },
        "reload": {
          "oneOf": [
            {
              "type": "object",
              "properties": {
                "event": {
                  "type": "string",
                  "const": "world.reloading"
                },
                "path": {
                  "type": "string",
                  "enum": [
                    "live",
                    "restart"
                  ],
                  "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
                },
                "what": {
                  "type": "string",
                  "maxLength": 280,
                  "description": "What changed, in plain words (files or the reason for a restart)"
                },
                "who": {
                  "description": "Who asked for the change",
                  "type": "string",
                  "maxLength": 80
                },
                "task": {
                  "description": "The task, in plain words",
                  "type": "string",
                  "maxLength": 280
                },
                "taskId": {
                  "description": "The Board task the change belongs to",
                  "type": "string",
                  "maxLength": 64
                }
              },
              "required": [
                "event",
                "path",
                "what"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "event": {
                  "type": "string",
                  "const": "world.reloaded"
                },
                "path": {
                  "type": "string",
                  "enum": [
                    "live",
                    "restart"
                  ],
                  "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
                },
                "what": {
                  "type": "string",
                  "maxLength": 280,
                  "description": "What changed, in plain words (files or the reason for a restart)"
                },
                "who": {
                  "description": "Who asked for the change",
                  "type": "string",
                  "maxLength": 80
                },
                "task": {
                  "description": "The task, in plain words",
                  "type": "string",
                  "maxLength": 280
                },
                "taskId": {
                  "description": "The Board task the change belongs to",
                  "type": "string",
                  "maxLength": 64
                },
                "version": {
                  "type": "string",
                  "maxLength": 64,
                  "description": "The world's version now (a restart's new build, or the live patch's base)"
                },
                "patch": {
                  "description": "The live patch's id",
                  "type": "string",
                  "maxLength": 64
                },
                "ms": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991,
                  "description": "From the start of the update to every player on it"
                },
                "lagging": {
                  "description": "Players still catching up (they reconnect on their own)",
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                }
              },
              "required": [
                "event",
                "path",
                "what",
                "version",
                "ms"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "event": {
                  "type": "string",
                  "const": "world.reload_failed"
                },
                "path": {
                  "type": "string",
                  "enum": [
                    "live",
                    "restart"
                  ],
                  "description": "\"live\": a patch swaps into the running world; \"restart\": a new build, players come back on their own"
                },
                "what": {
                  "type": "string",
                  "maxLength": 280,
                  "description": "What changed, in plain words (files or the reason for a restart)"
                },
                "who": {
                  "description": "Who asked for the change",
                  "type": "string",
                  "maxLength": 80
                },
                "task": {
                  "description": "The task, in plain words",
                  "type": "string",
                  "maxLength": 280
                },
                "taskId": {
                  "description": "The Board task the change belongs to",
                  "type": "string",
                  "maxLength": 64
                },
                "reason": {
                  "type": "string",
                  "maxLength": 1000
                },
                "rollbackVersion": {
                  "type": "string",
                  "maxLength": 64,
                  "description": "The version the world runs after the failure (the one before the change)"
                }
              },
              "required": [
                "event",
                "path",
                "what",
                "reason",
                "rollbackVersion"
              ],
              "additionalProperties": false
            }
          ],
          "description": "A change on its way into the party's running world (T-20b)"
        }
      },
      "required": [
        "v",
        "type",
        "reload"
      ],
      "additionalProperties": false,
      "description": "Hot reload of the party's world: reloading, then reloaded or reload_failed (T-20b, additive)"
    }
  ],
  "description": "Server to client"
}
```
