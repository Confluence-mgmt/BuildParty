<!-- Generated from packages/protocol/src/index.ts by `npm run docs -w @buildparty/protocol`. Do not edit by hand: a test fails when this file is stale. -->

# BuildParty protocol

Protocol version: **1**. Every message carries `v: 1`.
The party server rejects other versions with a `notice` of level `error`.

Records live on the shared Board (`BoardState`). Clients send `ClientMessage`s and
receive `ServerMessage`s. Board actions are pure functions in `packages/board`.

## Contents

- [Party](#party)
- [Member](#member)
- [Buddy](#buddy)
- [Card](#card)
- [Lane](#lane)
- [Task](#task)
- [Gate](#gate)
- [Claim](#claim)
- [StatusLine](#statusline)
- [Callout](#callout)
- [BoardState](#boardstate)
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

A pitch, idea, objection or Director-merged pitch on the Board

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
        "merged"
      ]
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
      "description": "Games, images or links the card points to"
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
  "description": "A pitch, idea, objection or Director-merged pitch on the Board"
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
            "fail"
          ]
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
        "fail"
      ]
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

"That's not how I imagined it": a pointer at the live world (used in M3)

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
    }
  },
  "required": [
    "id",
    "memberId",
    "text"
  ],
  "additionalProperties": false,
  "description": "\"That's not how I imagined it\": a pointer at the live world (used in M3)"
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
              "merged"
            ]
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
            "description": "Games, images or links the card points to"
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
        "description": "A pitch, idea, objection or Director-merged pitch on the Board"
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
                  "fail"
                ]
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

## ClientMessage

Client to server

```json
{
  "oneOf": [
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "description": "Absent only for the host creating the party",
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
        },
        "type": {
          "type": "string",
          "const": "chat-to-buddy"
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
        "text"
      ],
      "additionalProperties": false
    },
    {
      "type": "object",
      "properties": {
        "v": {
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
          "type": "number",
          "const": 1,
          "description": "Protocol version"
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
        }
      },
      "required": [
        "v",
        "type"
      ],
      "additionalProperties": false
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
          "const": 1,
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
                      "merged"
                    ]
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
                    "description": "Games, images or links the card points to"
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
                "description": "A pitch, idea, objection or Director-merged pitch on the Board"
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
                          "fail"
                        ]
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
          "const": 1,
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
          "const": 1,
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
    }
  ],
  "description": "Server to client"
}
```
