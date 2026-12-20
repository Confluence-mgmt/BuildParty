/**
 * BuildParty shared protocol (T-09).
 *
 * One typed contract for the party server (T-10), the web client (T-11), the
 * buddy agent (T-12) and the Director (T-13). Every record and message is a
 * zod schema; the TypeScript types are inferred from the schemas, so the two
 * can never drift. `docs/protocol.md` is generated from these schemas
 * (`npm run docs -w @buildparty/protocol`) and a test fails when it is stale.
 */
import { z } from "zod";

/**
 * Bump on any change to a record or message shape. Version 2 (T-15) is
 * additive over version 1: typed card links, `welcome`, `session`, realize
 * votes, plan rejection and the host's skip. Version 3 (T-16) adds the
 * playtest (`playtest-start`, `playtest-end`), `rollback`, and the session's
 * `playtest`, `sprint` and `versions`. Version 4 is T-50's (`via` on
 * `chat-to-buddy`). Version 5 (UI-3) adds the Board's hidden, timed
 * `vote` session (`vote-done`, `vote-reveal`), `cardIds` on status lines,
 * and the session question's `hidden` and `voted` plus each answer's
 * `value` and `counts`. Every older client message is still a valid message
 * (saved parties replay), see CLIENT_VERSIONS.
 */
export const PROTOCOL_VERSION = 5 as const;

/** Client message versions the server accepts: every change since 1 is additive. */
export const CLIENT_VERSIONS = [1, 2, 3, 4, 5] as const;

// ---------------------------------------------------------------- primitives

export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "ids use letters, digits, - and _")
  .describe("Stable id: letters, digits, - and _ (1 to 64 chars)");
export type Id = z.infer<typeof Id>;

/** The Director agent: owns unclaimed lanes and authors merged pitches. */
export const DIRECTOR = "director" as const;

export const ShortText = z.string().trim().min(1).max(200);
export const LongText = z.string().trim().min(1).max(4000);
export const Url = z.string().url().max(2048);

export const PartyMode = z
  .enum(["everyone", "leader", "inspire"])
  .describe("everyone: all pitch, Director merges, group votes. leader: one person leads, ties go to them. inspire: Director offers pitches.");
export type PartyMode = z.infer<typeof PartyMode>;

export const Phase = z
  .enum(["lobby", "ideate", "realize", "implement", "play"])
  .describe("The group's creation cycle: ideate, realize, implement, then play.");
export type Phase = z.infer<typeof Phase>;

export const PHASE_ORDER: readonly Phase[] = Phase.options;

// ------------------------------------------------------------------- records

export const Party = z
  .object({
    id: Id,
    hostId: Id.describe("Member id of the host (pays, sets the mode)"),
    mode: PartyMode,
    leaderId: Id.optional().describe("Set in leader mode: the member who breaks ties"),
    phase: Phase,
    gameSlug: Id.optional().describe("Folder name under games/ once a game exists"),
    budgetUsd: z.number().nonnegative().max(10_000).describe("Host's model and build budget for this party"),
    planApproved: z.boolean().default(false).describe("True once the host (or leader) approved the lanes and tasks"),
    ready: z.array(Id).max(6).optional().describe("UI-4 ready-check: members who tapped \"I'm in\" for the plan waiting now (cleared by each new plan)"),
  })
  .describe("One party: a host, friends, a mode and a phase");
export type Party = z.infer<typeof Party>;

export const Buddy = z
  .object({
    name: ShortText,
    voice: ShortText.optional().describe("Voice preset name; text only when absent"),
  })
  .describe("A member's own AI buddy");
export type Buddy = z.infer<typeof Buddy>;

export const MemberRole = z.enum(["host", "friend"]);
export type MemberRole = z.infer<typeof MemberRole>;

export const Member = z
  .object({
    id: Id,
    name: ShortText,
    role: MemberRole,
    buddy: Buddy,
    lanes: z.array(Id).describe("Lane ids this member owns"),
    connected: z.boolean(),
  })
  .describe("A person in the party (2 to 6 per party)");
export type Member = z.infer<typeof Member>;

export const VoteValue = z.union([z.literal(1), z.literal(-1)]);
export type VoteValue = z.infer<typeof VoteValue>;

export const CardKind = z
  .enum(["pitch", "idea", "objection", "merged", "asset"])
  .describe("asset (UI-8): a free-library asset a friend pinned with \"Start from this\" (an `asset` link holds its catalog id)");
export type CardKind = z.infer<typeof CardKind>;

export const CardLinkKind = z
  .enum(["game", "url", "image", "card", "member", "vibe", "asset"])
  .describe("game: a game named as a reference. url, image: a link. card: another card's id. member: a member's id (e.g. the leader an idea is for). vibe: an inspire-mode vibe chip id. asset (UI-8): a free-library catalog id, \"<source>/<pack>/<name>\"");
export type CardLinkKind = z.infer<typeof CardLinkKind>;

export const CardLink = z
  .object({ kind: CardLinkKind, value: z.string().trim().min(1).max(512) })
  .describe("A typed reference on a card (version 2; replaces the free-text refs)");
export type CardLink = z.infer<typeof CardLink>;

export const Card = z
  .object({
    id: Id,
    authorId: Id.describe("Member id, or \"director\""),
    kind: CardKind,
    title: ShortText,
    oneLine: z.string().trim().min(1).max(280),
    refs: z.array(z.string().max(512)).max(20).describe("Version 1 free-text references, kept so saved parties load; new cards use links"),
    links: z.array(CardLink).max(20).optional().describe("Typed references: games, links, images, other cards, members, vibes"),
    imageUrl: Url.optional(),
    votes: z.record(Id, VoteValue).describe("memberId to +1 or -1; a member has at most one vote per card"),
    parentIds: z.array(Id).optional().describe("For merged cards: the cards it merges"),
  })
  .describe("A pitch, idea, objection, Director-merged pitch or pinned library asset on the Board");
export type Card = z.infer<typeof Card>;

export const LaneOwner = z.union([Id, z.literal(DIRECTOR)]);

export const Lane = z
  .object({
    id: Id,
    name: ShortText,
    ownerId: LaneOwner.optional().describe("Member id, or \"director\" when unowned"),
  })
  .describe("A slice of the game (combat, world, UI, audio...) one person directs");
export type Lane = z.infer<typeof Lane>;

export const TaskStatus = z.enum(["todo", "doing", "review", "done", "failed"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const GateResult = z
  .enum(["pending", "pass", "fail", "skipped"])
  .describe('"skipped" (T-38): the engine has no headless playtest (Roblox), so the playtest gate did not run; only the playtest gate can be skipped');
export type GateResult = z.infer<typeof GateResult>;

export const Gate = z
  .object({ build: GateResult.exclude(["skipped"]), playtest: GateResult, reviewer: GateResult.exclude(["skipped"]) })
  .describe("Gate results (T-07): build check, headless playtest, Reviewer judge");
export type Gate = z.infer<typeof Gate>;

/** T-47 item 6: what a task's result rests on: which workers ran it, the demo's frames and counts. */
export const TaskEvidence = z
  .object({
    mode: z.enum(["real", "dry"]).describe("real: Claude workers and the gates; dry: T-15's $0 stand-ins"),
    frames: z.array(z.string().trim().min(1).max(500)).max(6).describe("Demo frames (T-08c), absolute or /play/ URLs"),
    demo: z.object({ passed: z.number().int().min(0), failed: z.number().int().min(0) }).optional().describe("The input demo's expectations"),
    files: z.number().int().min(0).max(10_000).optional().describe("How many files the merged change touched"),
  })
  .describe("Evidence behind a task's result (T-47)");
export type TaskEvidence = z.infer<typeof TaskEvidence>;

export const Task = z
  .object({
    id: Id,
    laneId: Id,
    title: ShortText,
    acceptance: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
    status: TaskStatus,
    agent: ShortText.describe("Agent role doing the work, e.g. worker, art-director"),
    gate: Gate.optional(),
    // UI-4 / T-47: live lane state (all optional, additive)
    progress: z.object({ pct: z.number().int().min(0).max(100), line: z.string().trim().min(1).max(140) }).optional().describe("One-line plain status and progress from the harness"),
    changes: z.array(z.string().trim().min(1).max(140)).max(8).optional().describe("Plain-language list of what changed (from the worker's diff summary), never code"),
    etaMin: z.number().min(0).max(600).optional().describe("Harness estimate in minutes"),
    evidence: TaskEvidence.optional(),
  })
  .describe("One unit of work in a lane, built by the studio harness");
export type Task = z.infer<typeof Task>;

export const RepoPath = z
  .string()
  .min(1)
  .max(512)
  .refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "relative path inside the game, no ..")
  .describe("Path relative to the game folder; a trailing / claims a whole folder");

export const Claim = z
  .object({ path: RepoPath, laneId: Id, taskId: Id })
  .describe("A lane's hold on a file or folder while a task edits it");
export type Claim = z.infer<typeof Claim>;

export const StatusLine = z
  .object({
    agent: ShortText,
    text: z.string().trim().min(1).max(280),
    pct: z.number().min(0).max(100),
    cardIds: z.array(Id).max(12).optional().describe("UI-3: the cards the agent is working on (its avatar shows on them)"),
  })
  .describe("Live status line for one agent (latest per agent is kept)");
export type StatusLine = z.infer<typeof StatusLine>;

export const Vec3 = z.object({ x: z.number(), y: z.number(), z: z.number() });

export const CalloutChip = z
  .enum(["too-fast", "wrong-color", "too-big", "broken"])
  .describe("Quick chips on the call-out sheet: too fast, wrong color, too big, broken");
export type CalloutChip = z.infer<typeof CalloutChip>;

export const CalloutStatus = z
  .enum(["confirming", "open", "fixed", "dropped", "failed"])
  .describe("confirming: the caller's buddy asked to confirm. open: a task exists. fixed: the task is done and the world updated. dropped: the caller said no. failed: the task failed its gates");
export type CalloutStatus = z.infer<typeof CalloutStatus>;

/** A point on a screenshot, as fractions of its width and height (0 to 1). */
export const ScreenMark = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

export const Callout = z
  .object({
    id: Id,
    memberId: Id,
    text: LongText,
    screenshotUrl: Url.optional(),
    pos: Vec3.optional().describe("World position the member pointed at"),
    objectId: z.string().max(256).optional(),
    routedTo: ShortText.optional().describe("Lane id or agent the call-out went to"),
    // T-21 (all optional, additive):
    chips: z.array(CalloutChip).max(4).optional().describe("Quick chips the caller picked"),
    label: ShortText.optional().describe("The thing's node name in the game"),
    scene: RepoPath.optional().describe("Scene file of the thing, relative to the game folder"),
    script: RepoPath.optional().describe("Script file of the thing, relative to the game folder"),
    marker: ScreenMark.optional().describe("Where on the screenshot the caller pointed"),
    status: CalloutStatus.optional(),
    confirm: z.string().max(280).optional().describe("The one-line question the caller's buddy asked"),
    laneId: Id.optional().describe("The lane whose agent got the task"),
    taskId: Id.optional().describe("The Board task made from it"),
    at: z.number().int().nonnegative().optional().describe("Epoch ms when it was made"),
  })
  .describe("\"That's not how I imagined it\": a pointer at the live world (T-21)");
export type Callout = z.infer<typeof Callout>;

/** A data: URL of a JPEG or PNG screenshot, at most about 1 MB of base64. */
export const ScreenshotData = z
  .string()
  .max(1_400_000)
  .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/, "a data:image/jpeg or data:image/png base64 URL");

export const CalloutRequest = z
  .object({
    text: z.string().trim().max(4000).default("").describe("What's wrong, in the caller's words (may be empty when a chip says it)"),
    chips: z.array(CalloutChip).max(4).default([]),
    objectId: z.string().max(256).optional().describe("The picked node's bp_id; absent when nothing was hit"),
    label: ShortText.optional(),
    scene: RepoPath.optional(),
    script: RepoPath.optional(),
    pos: Vec3.optional(),
    marker: ScreenMark.optional(),
    screenshot: ScreenshotData.optional(),
  })
  .strict()
  .refine((r) => r.text.length > 0 || r.chips.length > 0, "say what's wrong: some text or a chip")
  .describe("POST /parties/:id/callouts body (member token as Bearer): one call-out from the call-out sheet (T-21)");
export type CalloutRequest = z.infer<typeof CalloutRequest>;

export const VoteKind = z.enum(["pitches", "vibes"]).describe("pitches: the game to make (merged or inspire pitches). vibes: inspire mode's vibe chips");
export type VoteKind = z.infer<typeof VoteKind>;

export const VoteEnd = z.enum(["timer", "all-done", "host"]).describe("timer: time ran out. all-done: everyone connected is done. host: the host (or leader) revealed");
export type VoteEnd = z.infer<typeof VoteEnd>;

export const VoteSession = z
  .object({
    id: Id,
    kind: VoteKind,
    options: z.array(Id).min(1).max(12).describe("The card ids being voted on"),
    perPerson: z.number().int().min(1).max(12).describe("Picks each member has (+1 votes over the options)"),
    startedAt: z.number().int().nonnegative().describe("Epoch ms"),
    endsAt: z.number().int().nonnegative().describe("Epoch ms: the votes are revealed then at the latest"),
    done: z.array(Id).max(6).describe("Who is done (tapped I'm done, or voted fully); never what they picked"),
    locked: z.array(Id).max(6).optional().describe("Who tapped I'm done: their picks are final"),
    status: z.enum(["open", "revealed"]),
    endedBy: VoteEnd.optional(),
    result: z
      .object({ kind: z.enum(["winner", "runoff", "leader-decides", "no-votes"]), cardIds: z.array(Id).max(12) })
      .optional()
      .describe("The tally after the reveal: the winner, or the cards tied for a runoff"),
  })
  .describe("UI-3: a timed vote on the Board. While open, each member's state shows only their own votes on the options");
export type VoteSession = z.infer<typeof VoteSession>;

export const BoardState = z
  .object({
    party: Party,
    members: z.array(Member).max(6),
    cards: z.array(Card),
    lanes: z.array(Lane),
    tasks: z.array(Task),
    claims: z.array(Claim),
    status: z.array(StatusLine),
    vote: VoteSession.optional().describe("UI-3: the open (or last revealed) vote session"),
  })
  .describe("Everything on the shared Board; the party server holds one per party");
export type BoardState = z.infer<typeof BoardState>;

// ----------------------------------------------------------------- messages

const v = z.literal(PROTOCOL_VERSION).describe("Protocol version");
/** Client messages: any supported version (all changes since 1 are additive). */
const cv = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).describe("Protocol version (1 to 5)");
const Token = z.string().min(1).max(256);

export const JoinMsg = z.object({
  v: cv,
  type: z.literal("join"),
  name: ShortText,
  inviteToken: Token.optional().describe("A new guest joins with an invite"),
  hostToken: Token.optional().describe("The host joins (from POST /parties)"),
  memberToken: Token.optional().describe("Rejoin as the same member (from welcome)"),
  buddy: Buddy.optional().describe("Buddy name and voice; server picks a default when absent"),
});

export const ChatToBuddyMsg = z.object({
  v: cv,
  type: z.literal("chat-to-buddy"),
  text: LongText,
  via: z.enum(["text", "voice"]).optional().describe("T-50: typed (default) or a push-to-talk transcript; stored like any chat, audio never sent"),
});

export const VoteMsg = z.object({
  v: cv,
  type: z.literal("vote"),
  cardId: Id,
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)]).describe("0 takes the vote back"),
});

export const ClaimLaneMsg = z.object({
  v: cv,
  type: z.literal("claim-lane"),
  laneId: Id,
  release: z.boolean().optional().describe("True gives the lane back to the Director"),
});

export const ApprovePlanMsg = z.object({ v: cv, type: z.literal("approve-plan") });

export const ReadyMsg = z
  .object({ v: cv, type: z.literal("ready"), ready: z.boolean().describe("true: \"I'm in\"; false takes it back") })
  .describe("UI-4 ready-check: a member is in (or not) on the plan waiting now; never approves by itself");

export const LockPlanMsg = z
  .object({ v: cv, type: z.literal("lock-plan") })
  .describe("UI-4: the host (or the leader in leader mode) locks the plan in. everyone mode: once every connected member is in; leader and inspire modes: any time");

export const SetModeMsg = z.object({
  v: cv,
  type: z.literal("set-mode"),
  mode: PartyMode,
  leaderId: Id.optional().describe("Required in leader mode"),
});

export const StartPhaseMsg = z.object({ v: cv, type: z.literal("start-phase"), phase: Phase });

export const RealizeVoteMsg = z.object({
  v: cv,
  type: z.literal("realize-vote"),
  answer: ShortText.describe("An option id or letter, the member's own words, or \"ok\" for the recommended answer"),
  lock: z.boolean().optional().describe("Host (or leader) only: settle the question with this answer now"),
});

export const RejectPlanMsg = z.object({
  v: cv,
  type: z.literal("reject-plan"),
  reason: LongText.describe("What to change; the Producer revises when the rejection carries"),
});

export const SkipWaitMsg = z.object({ v: cv, type: z.literal("skip-wait") }).describe("Host (or leader): end the Director's current wait now");

/** UI-5: the fun card's tag chips after a playtest. */
export const PlaytestTag = z.enum(["too-hard", "too-easy", "confusing", "more"]);
export type PlaytestTag = z.infer<typeof PlaytestTag>;

export const PlaytestMsg = z.object({
  v: cv,
  type: z.literal("playtest"),
  fun: z.number().int().min(1).max(5).optional(),
  note: LongText.optional().describe("What to change"),
  tags: z.array(PlaytestTag).max(4).optional().describe("UI-5: the fun card's tag chips (additive)"),
  more: z.boolean().optional().describe('UI-5 "Say more": keep the score and tags; the buddy asks what to change in chat (additive)'),
});

export const JoinWorldMsg = z
  .object({
    v: cv,
    type: z.literal("join-world"),
    gameSlug: Id.optional().describe("Game folder; default: the party's gameSlug, else the server's default world"),
  })
  .describe("Start the party's game world if it is not running; the answer is a `game` message");

export const PlaytestStartMsg = z
  .object({
    v: cv,
    type: z.literal("playtest-start"),
    minutes: z.number().int().min(1).max(60).optional().describe("How long everyone plays before the questions (default 5)"),
  })
  .describe("Host (or leader): freeze the game as a version and start a playtest (version 3)");

export const PlaytestEndMsg = z.object({ v: cv, type: z.literal("playtest-end") }).describe("Host (or leader): end the play time now; buddies ask their questions (version 3)");

export const RollbackMsg = z
  .object({
    v: cv,
    type: z.literal("rollback"),
    version: z.number().int().positive().describe("The version number to go back to"),
    confirm: z.literal(true).describe("The host confirmed in the client"),
  })
  .describe("Host only: roll the game back to a version (a new commit that restores it; version 3)");

/** T-51b: the versions a lane disagreement can end on (`either`: an owner doesn't mind). */
export const ConflictPick = z.enum(["change", "live", "merged"]);
export type ConflictPick = z.infer<typeof ConflictPick>;

export const ConflictPickMsg = z
  .object({
    v: cv,
    type: z.literal("conflict-pick"),
    cardId: Id,
    pick: z.enum(["change", "live", "merged", "either"]).describe("A version by side (change = the waiting one, live = in the game now); either: an owner doesn't mind"),
  })
  .describe("T-51b: an answer on a conflict card: an owner first, then the leader (leader mode) or a voter (everyone mode)");

export const ConflictUndoMsg = z
  .object({ v: cv, type: z.literal("conflict-undo"), decisionId: Id })
  .describe("T-51b: one-tap Undo of the Director's pick (either owner, the host or the leader)");

export const VoteDoneMsg = z
  .object({ v: cv, type: z.literal("vote-done") })
  .describe("UI-3: I'm done voting in the open vote session (version 5)");

export const VoteRevealMsg = z
  .object({ v: cv, type: z.literal("vote-reveal") })
  .describe("UI-3: host (or leader): reveal the open vote now (the Board's session, else the hidden style question; version 5)");

export const PublishRobloxMsg = z
  .object({ v: cv, type: z.literal("publish-roblox"), confirm: z.literal(true).describe("The host confirmed in the client") })
  .describe("T-38: host only: publish the party's built .rbxl to the host's Roblox place (T-37 Open Cloud; refused while its keys are missing)");

export const ClientMessage = z
  .discriminatedUnion("type", [
    JoinMsg,
    ChatToBuddyMsg,
    VoteMsg,
    ClaimLaneMsg,
    ApprovePlanMsg,
    ReadyMsg,
    LockPlanMsg,
    SetModeMsg,
    StartPhaseMsg,
    PlaytestMsg,
    RealizeVoteMsg,
    RejectPlanMsg,
    SkipWaitMsg,
    JoinWorldMsg,
    PlaytestStartMsg,
    PlaytestEndMsg,
    RollbackMsg,
    ConflictPickMsg,
    ConflictUndoMsg,
    VoteDoneMsg,
    VoteRevealMsg,
    PublishRobloxMsg,
  ])
  .describe("Client to server");
export type ClientMessage = z.infer<typeof ClientMessage>;

export const JsonPatchOp = z.object({
  op: z.enum(["add", "remove", "replace"]),
  path: z.string().describe("JSON Pointer into BoardState, e.g. /cards/0/votes/m1"),
  value: z.unknown().optional(),
});
export type JsonPatchOp = z.infer<typeof JsonPatchOp>;

export const StateMsg = z
  .object({
    v,
    type: z.literal("state"),
    seq: z.number().int().nonnegative().describe("Increases by one per update; a gap means ask for a full state"),
    full: BoardState.optional().describe("Whole state (on join or after a gap)"),
    patch: z.array(JsonPatchOp).optional().describe("Changes since seq - 1"),
  })
  .refine((m) => (m.full === undefined) !== (m.patch === undefined), "exactly one of full or patch");

export const BuddySayMsg = z.object({
  v,
  type: z.literal("buddy-say"),
  memberId: Id.describe("Whose buddy is speaking"),
  buddyName: ShortText,
  text: LongText,
  choices: z
    .array(z.string().trim().min(1).max(60))
    .min(2)
    .max(4)
    .optional()
    .describe("UI-2: quick replies for a buddy question (2 to 4); a tap sends the chip's words as chat-to-buddy. Additive: older clients ignore it"),
});

export const NoticeMsg = z.object({
  v,
  type: z.literal("notice"),
  level: z.enum(["info", "warn", "error"]),
  code: z.string().max(64).optional().describe("Machine-readable, e.g. an action error code"),
  text: LongText,
});

export const WelcomeMsg = z
  .object({
    v,
    type: z.literal("welcome"),
    partyId: Id,
    memberId: Id.describe("Who this connection is in the party"),
    memberToken: Token.describe("Join again as this member later (keep it private)"),
    maxMembers: z.number().int().positive(),
  })
  .describe("Sent once per join, before the first state");
export type WelcomeMsg = z.infer<typeof WelcomeMsg>;

export const RealizeOption = z.object({ id: z.string().min(1).max(64), label: z.string().trim().min(1).max(280) });

export const SessionStage = z
  .enum(["idle", "ideate", "questions", "approval", "revising", "approved", "building", "built", "failed"])
  .describe("Where the party's agents are: the Director ideating, realize questions, plan approval, the build");

export const ConflictCard = z
  .object({
    id: Id,
    text: LongText.describe("\"Ana wants X, Ben wants Y. Both change scripts/player.gd.\""),
    files: z.array(RepoPath).max(20),
    sides: z
      .array(
        z.object({
          pick: z.enum(["change", "live"]),
          ownerId: LaneOwner.optional(),
          name: ShortText,
          title: ShortText,
          taskId: Id,
          frame: z.string().max(2048).optional().describe("A demo frame (https or a small data URL), when there is one"),
          lines: z.string().max(600).optional().describe("What this side's version says (its changed lines)"),
        }),
      )
      .length(2),
    before: z.string().max(600).optional().describe("The lines both sides started from"),
    options: z.array(z.object({ pick: ConflictPick, label: z.string().max(400) })).min(2).max(3),
    recommended: ConflictPick,
    recommendedWhy: z.string().max(400),
    stage: z.enum(["asking-owners", "leader", "vote", "decided", "timed-out", "undone"]),
    deadlineAt: z.number().int().nonnegative().describe("Epoch ms: the Director's pick applies then"),
    waitingFor: z.array(Id).max(6).describe("Who may pick right now (owners, the leader, or voters who have not voted)"),
    answered: z.array(Id).max(6).describe("Who has picked at this stage (what they picked stays hidden until the decision)"),
    decided: z
      .object({ pick: ConflictPick, by: z.string().max(32), why: z.string().max(600), decisionId: Id, undoable: z.boolean() })
      .optional(),
  })
  .describe("T-51b: a lane disagreement on the Board (server/mergequeue ConflictCardView)");
export type ConflictCard = z.infer<typeof ConflictCard>;

export const Session = z
  .object({
    stage: SessionStage,
    director: z
      .object({ stage: z.string().max(32), canSkip: z.boolean() })
      .optional()
      .describe("The Director's ideate stage; canSkip when the host (or leader) may end the wait"),
    question: z
      .object({
        step: z.string().max(32),
        text: LongText,
        options: z.array(RealizeOption).max(12),
        recommended: z.string().max(64),
        deadline: z.number().int().nonnegative().describe("Epoch ms: after it, non-voters take the recommended answer"),
        votes: z.record(Id, z.string().max(200)).describe("memberId to the option id (or own words) they voted; only your own while hidden"),
        hidden: z.boolean().optional().describe("UI-3: votes stay hidden until the question settles (the style vote)"),
        voted: z.array(Id).max(6).optional().describe("UI-3: who has voted (never what)"),
      })
      .optional()
      .describe("The open realize vote"),
    styleOptions: z.array(RealizeOption).max(6).optional().describe("The Art Director's looks for this game"),
    style: z.string().max(280).optional().describe("The look the group picked"),
    answers: z
      .array(
        z.object({
          step: z.string().max(32),
          label: z.string().max(280),
          how: z.enum(["votes", "lock", "timeout"]),
          value: z.string().max(200).optional().describe("UI-3: the winning option id (or own words)"),
          counts: z.record(z.string().max(200), z.number().int().nonnegative()).optional().describe("UI-3: votes per option, for the reveal"),
          defaulted: z.array(Id).max(6).optional().describe("UI-10: who didn't vote in time and took the recommended answer, for the reveal"),
        }),
      )
      .max(12)
      .optional()
      .describe("Realize answers so far"),
    plan: z
      .object({
        revision: z.number().int().positive(),
        approvals: z.array(Id),
        rejections: z.array(z.object({ memberId: Id, reason: z.string().max(4000) })),
        rule: z.enum(["majority", "leader", "host"]).describe("Who approves: a majority, the leader, or the host"),
      })
      .optional(),
    playtest: z
      .object({
        stage: z.enum(["playing", "feedback", "proposing", "proposed", "failed"]).describe("playing: everyone plays; feedback: buddies ask; proposing: the Director clusters notes; proposed: tasks wait for approval"),
        version: z.number().int().positive(),
        playUrl: z.string().max(2048).describe("The frozen version's play link"),
        endsAt: z.number().int().nonnegative().describe("Epoch ms: play time ends (then the questions), or the feedback deadline"),
        responses: z.array(z.object({ memberId: Id, fun: z.number().int().min(1).max(5).optional(), done: z.boolean() })).max(6),
        detail: z.string().max(1000).optional(),
      })
      .optional()
      .describe("The current playtest (version 3)"),
    sprint: z
      .object({
        version: z.number().int().positive().describe("The version the notes came from"),
        clusters: z.array(z.object({ theme: z.string().max(200), noteIds: z.array(Id) })).max(12),
        tasks: z.array(z.object({ taskId: Id, title: z.string().max(200), laneId: Id, noteIds: z.array(Id) })).max(6),
        notes: z.array(z.object({ id: Id, memberId: Id, fun: z.number().int().min(1).max(5).optional(), text: z.string().max(500) })).max(30),
      })
      .optional()
      .describe("The next sprint the Director proposed from playtest notes; each task names the notes that caused it (version 3)"),
    versions: z
      .array(
        z.object({
          n: z.number().int().positive(),
          tag: z.string().max(64),
          buildId: z.string().max(64),
          playUrl: z.string().max(2048),
          at: z.number().int().nonnegative(),
          avgFun: z.number().min(1).max(5).optional(),
          notes: z.number().int().nonnegative(),
          current: z.boolean().describe("The game's files are this version now"),
          by: Id.optional().describe("UI-5: the member who froze it (started the playtest)"),
          what: z.string().max(200).optional().describe("UI-5: what changed since the version before, in plain words"),
        }),
      )
      .max(100)
      .optional()
      .describe("Version history, oldest first (version 3)"),
    callouts: z.array(Callout).max(50).optional().describe("Call-outs in the live world, newest last (T-21)"),
    conflicts: z.array(ConflictCard).max(6).optional().describe("T-51b: lane disagreements on the Board, newest last (open ones and the last decided)"),
    build: z
      .object({
        status: z.enum(["queued", "running", "done", "failed"]),
        detail: z.string().max(1000).optional(),
        playUrl: z.string().max(2048).optional().describe("Where everyone plays the build (absolute, or a path on the party server)"),
        engine: z.enum(["godot", "roblox"]).optional().describe("T-38: the engine the build is for; absent: godot"),
        download: z
          .object({ url: z.string().max(2048).describe("The .rbxl on the party server"), file: z.string().max(128) })
          .optional()
          .describe("T-38: a Roblox build's place file, opened in Roblox Studio"),
        publish: z
          .object({
            on: z.boolean(),
            reason: z.string().max(400),
            busy: z.boolean().optional().describe("A publish is running"),
            url: z.string().max(2048).optional().describe("The published place on roblox.com, after a publish"),
            version: z.number().int().positive().optional().describe("The place version the last publish made"),
          })
          .optional()
          .describe("T-38: whether \"Publish to Roblox\" is on (the host's Open Cloud key, T-37) and why not"),
      })
      .optional(),
    engine: z.enum(["godot", "roblox"]).optional().describe("T-38: the game's engine once realize settled it (the target badge); absent: godot"),
  })
  .describe("Agent state outside the Board (not saved; rebuilt by the server)");
export type Session = z.infer<typeof Session>;

export const SessionMsg = z.object({ v, type: z.literal("session"), session: Session }).describe("The whole session, on join and on every change");
export type SessionMsg = z.infer<typeof SessionMsg>;

export const GameStatus = z.enum(["starting", "running", "stopped", "crashed"]);
export type GameStatus = z.infer<typeof GameStatus>;

export const PartyGame = z
  .object({
    status: GameStatus,
    url: z.string().max(2048).describe('WebSocket for the game: a path on this origin ("/play/<partyId>", use ws:// or wss:// like the page) or a full ws(s):// URL; "" until known'),
    version: z.string().max(64),
    gameSlug: Id,
    token: z.string().max(200).describe("Party game token the game server checks (party members only)"),
    players: z.number().int().min(0).describe("Players connected right now"),
    restarts: z.number().int().min(0),
    error: z.string().max(2000).optional().describe("Plain words for the last crash"),
    web: z
      .string()
      .max(2048)
      .regex(/^\/party-worlds\//)
      .optional()
      .describe("T-26: the web page of the party's own game at the world's base build (same origin; add server, token, member, name and base). Absent: the image's /worlds/<gameSlug>/ build"),
  })
  .describe("The party's live game world (T-22)");
export type PartyGame = z.infer<typeof PartyGame>;

export const GameMsg = z
  .object({ v, type: z.literal("game"), game: PartyGame.nullable() })
  .describe("The party's game world: on join (when one exists), on join-world, and on every change");
export type GameMsg = z.infer<typeof GameMsg>;

export const ReloadPath = z.enum(["live", "restart"]).describe('"live": a patch swaps into the running world; "restart": a new build, players come back on their own');

const ReloadCommon = {
  path: ReloadPath,
  what: z.string().max(280).describe("What changed, in plain words (files or the reason for a restart)"),
  who: z.string().max(80).optional().describe("Who asked for the change"),
  task: z.string().max(280).optional().describe("The task, in plain words"),
  taskId: z.string().max(64).optional().describe("The Board task the change belongs to"),
};

export const WorldReload = z
  .discriminatedUnion("event", [
    z.object({ event: z.literal("world.reloading"), ...ReloadCommon }),
    z.object({
      event: z.literal("world.reloaded"),
      ...ReloadCommon,
      version: z.string().max(64).describe("The world's version now (a restart's new build, or the live patch's base)"),
      patch: z.string().max(64).optional().describe("The live patch's id"),
      ms: z.number().int().min(0).describe("From the start of the update to every player on it"),
      lagging: z.number().int().min(0).optional().describe("Players still catching up (they reconnect on their own)"),
    }),
    z.object({
      event: z.literal("world.reload_failed"),
      ...ReloadCommon,
      reason: z.string().max(1000),
      rollbackVersion: z.string().max(64).describe("The version the world runs after the failure (the one before the change)"),
    }),
  ])
  .describe("A change on its way into the party's running world (T-20b)");
export type WorldReload = z.infer<typeof WorldReload>;

export const WorldMsg = z
  .object({ v, type: z.literal("world"), reload: WorldReload })
  .describe("Hot reload of the party's world: reloading, then reloaded or reload_failed (T-20b, additive)");
export type WorldMsg = z.infer<typeof WorldMsg>;

export const ServerMessage = z
  .union([StateMsg, BuddySayMsg, NoticeMsg, WelcomeMsg, SessionMsg, GameMsg, WorldMsg])
  .describe("Server to client");
export type ServerMessage = z.infer<typeof ServerMessage>;

/** Every schema that docs/protocol.md documents, in order. */
export const SCHEMAS = {
  Party,
  Member,
  Buddy,
  Card,
  CardLink,
  Lane,
  Task,
  TaskEvidence,
  Gate,
  Claim,
  StatusLine,
  Callout,
  CalloutRequest,
  ConflictCard,
  VoteSession,
  BoardState,
  Session,
  PartyGame,
  WorldReload,
  ClientMessage,
  ServerMessage,
} as const;

export function parseClientMessage(input: unknown) {
  return ClientMessage.safeParse(input);
}

export function parseServerMessage(input: unknown) {
  return ServerMessage.safeParse(input);
}
