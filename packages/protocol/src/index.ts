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

/** Bump on any breaking change to a record or message shape. */
export const PROTOCOL_VERSION = 1 as const;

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

export const CardKind = z.enum(["pitch", "idea", "objection", "merged"]);
export type CardKind = z.infer<typeof CardKind>;

export const Card = z
  .object({
    id: Id,
    authorId: Id.describe("Member id, or \"director\""),
    kind: CardKind,
    title: ShortText,
    oneLine: z.string().trim().min(1).max(280),
    refs: z.array(z.string().max(512)).max(20).describe("Games, images or links the card points to"),
    imageUrl: Url.optional(),
    votes: z.record(Id, VoteValue).describe("memberId to +1 or -1; a member has at most one vote per card"),
    parentIds: z.array(Id).optional().describe("For merged cards: the cards it merges"),
  })
  .describe("A pitch, idea, objection or Director-merged pitch on the Board");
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

export const GateResult = z.enum(["pending", "pass", "fail"]);
export type GateResult = z.infer<typeof GateResult>;

export const Gate = z
  .object({ build: GateResult, playtest: GateResult, reviewer: GateResult })
  .describe("Gate results (T-07): build check, headless playtest, Reviewer judge");
export type Gate = z.infer<typeof Gate>;

export const Task = z
  .object({
    id: Id,
    laneId: Id,
    title: ShortText,
    acceptance: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
    status: TaskStatus,
    agent: ShortText.describe("Agent role doing the work, e.g. worker, art-director"),
    gate: Gate.optional(),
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
  })
  .describe("Live status line for one agent (latest per agent is kept)");
export type StatusLine = z.infer<typeof StatusLine>;

export const Vec3 = z.object({ x: z.number(), y: z.number(), z: z.number() });

export const Callout = z
  .object({
    id: Id,
    memberId: Id,
    text: LongText,
    screenshotUrl: Url.optional(),
    pos: Vec3.optional().describe("World position the member pointed at"),
    objectId: z.string().max(256).optional(),
    routedTo: ShortText.optional().describe("Lane id or agent the call-out went to"),
  })
  .describe("\"That's not how I imagined it\": a pointer at the live world (used in M3)");
export type Callout = z.infer<typeof Callout>;

export const BoardState = z
  .object({
    party: Party,
    members: z.array(Member).max(6),
    cards: z.array(Card),
    lanes: z.array(Lane),
    tasks: z.array(Task),
    claims: z.array(Claim),
    status: z.array(StatusLine),
  })
  .describe("Everything on the shared Board; the party server holds one per party");
export type BoardState = z.infer<typeof BoardState>;

// ----------------------------------------------------------------- messages

const v = z.literal(PROTOCOL_VERSION).describe("Protocol version");

export const JoinMsg = z.object({
  v,
  type: z.literal("join"),
  name: ShortText,
  inviteToken: z.string().min(1).max(256).optional().describe("Absent only for the host creating the party"),
  buddy: Buddy.optional().describe("Buddy name and voice; server picks a default when absent"),
});

export const ChatToBuddyMsg = z.object({
  v,
  type: z.literal("chat-to-buddy"),
  text: LongText,
});

export const VoteMsg = z.object({
  v,
  type: z.literal("vote"),
  cardId: Id,
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)]).describe("0 takes the vote back"),
});

export const ClaimLaneMsg = z.object({
  v,
  type: z.literal("claim-lane"),
  laneId: Id,
  release: z.boolean().optional().describe("True gives the lane back to the Director"),
});

export const ApprovePlanMsg = z.object({ v, type: z.literal("approve-plan") });

export const SetModeMsg = z.object({
  v,
  type: z.literal("set-mode"),
  mode: PartyMode,
  leaderId: Id.optional().describe("Required in leader mode"),
});

export const StartPhaseMsg = z.object({ v, type: z.literal("start-phase"), phase: Phase });

export const PlaytestMsg = z.object({
  v,
  type: z.literal("playtest"),
  fun: z.number().int().min(1).max(5).optional(),
  note: LongText.optional().describe("What to change"),
});

export const ClientMessage = z
  .discriminatedUnion("type", [
    JoinMsg,
    ChatToBuddyMsg,
    VoteMsg,
    ClaimLaneMsg,
    ApprovePlanMsg,
    SetModeMsg,
    StartPhaseMsg,
    PlaytestMsg,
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
});

export const NoticeMsg = z.object({
  v,
  type: z.literal("notice"),
  level: z.enum(["info", "warn", "error"]),
  code: z.string().max(64).optional().describe("Machine-readable, e.g. an action error code"),
  text: LongText,
});

export const ServerMessage = z
  .union([StateMsg, BuddySayMsg, NoticeMsg])
  .describe("Server to client");
export type ServerMessage = z.infer<typeof ServerMessage>;

/** Every schema that docs/protocol.md documents, in order. */
export const SCHEMAS = {
  Party,
  Member,
  Buddy,
  Card,
  Lane,
  Task,
  Gate,
  Claim,
  StatusLine,
  Callout,
  BoardState,
  ClientMessage,
  ServerMessage,
} as const;

export function parseClientMessage(input: unknown) {
  return ClientMessage.safeParse(input);
}

export function parseServerMessage(input: unknown) {
  return ServerMessage.safeParse(input);
}
