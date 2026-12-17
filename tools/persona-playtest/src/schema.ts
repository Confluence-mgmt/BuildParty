// Shapes shared by the driver, judge, report and CLI (T-55). Every file a run
// reads (persona, scenario) or writes (transcript, findings.json) is checked
// against these schemas.
import { z } from "zod";

export const Device = z.enum(["phone", "desktop", "tablet"]);
export type Device = z.infer<typeof Device>;

/** A persona file's front matter (evals/personas/<id>.md). The body is the prompt. */
export const PersonaMeta = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "id: lowercase letters, digits and dashes"),
  name: z.string().min(1),
  goal: z.string().min(10),
  patience: z.enum(["low", "medium", "high"]),
  tech_comfort: z.enum(["low", "medium", "high"]),
  device: Device,
  talks_like: z.string().min(5),
  success: z.string().min(5),
  /** Seconds of no visible progress this persona tolerates before giving up. */
  give_up_after_s: z.coerce.number().int().min(10).max(900).default(120),
  /** Dry (no model) stand-in: control names to try, "|"-separated, in order. */
  dry_click: z.string().min(1),
  /** Dry stand-in: what it types into an empty text box. */
  dry_type: z.string().default("Sam"),
  /** Dry stand-in: a regex for "I made it" text on screen. */
  dry_success: z
    .string()
    .min(1)
    .refine((r) => {
      try {
        new RegExp(r, "i");
        return true;
      } catch {
        return false;
      }
    }, "dry_success must be a valid regex"),
});
export type PersonaMeta = z.infer<typeof PersonaMeta>;
export type Persona = PersonaMeta & { prompt: string; file: string };

export const SeedId = z.enum(["hidden-primary-button", "silent-wait", "broken-invite"]);
export type SeedId = z.infer<typeof SeedId>;

/** One browser in a scenario: who it is and when it starts. */
export const Actor = z.object({
  /** Unique within the scenario, e.g. "host" or "friend-2". */
  as: z.string().regex(/^[a-z0-9-]+$/),
  persona: z.string(),
  /** Overrides the persona's device for this actor. */
  device: Device.optional(),
  /** Display name the persona uses if asked. */
  name: z.string().min(1).max(24),
  /** "start": opens the start URL; "invite": waits for a link in the group chat. */
  start: z.enum(["start", "invite"]).default("start"),
  /** Extra seconds to wait after the invite arrives (the late friend). */
  join_delay_s: z.number().min(0).max(600).default(0),
  /** Scenario-specific instruction added to the persona prompt. */
  brief: z.string().optional(),
});
export type Actor = z.infer<typeof Actor>;

export const Scenario = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(3),
    /** Path on the target, e.g. "/". The target origin comes from the CLI. */
    start_path: z.string().startsWith("/").default("/"),
    content_level: z.enum(["everyone", "teen", "mature"]).default("everyone"),
    actors: z.array(Actor).min(1).max(6),
    max_steps: z.number().int().min(1).max(200).default(40),
    max_minutes: z.number().min(1).max(90).default(25),
    /** A wait with no visible change longer than this is a finding (brief: 30 s). */
    wait_threshold_s: z.number().min(1).max(300).default(30),
    /** Paid runs stop when the metered cost reaches this. */
    cost_cap_usd: z.number().min(0.5).max(15).default(10),
    /** Where the calibration seeds hook in (defaults fit the real web client). */
    seed_targets: z
      .object({
        primary_button: z.string().default("Start a party"),
        slow_route: z.string().default("**/parties"),
        slow_method: z.string().default("POST"),
        slow_ms: z.number().int().min(100).max(120_000).default(60_000),
        invite_route: z.string().default("**/invite/**"),
        /** Screens the seeds' bugs show up on, for scoring calibration. */
        start_screen: z.string().default("/"),
        join_screen: z.string().default("/join/"),
      })
      .prefault({}),
  })
  .superRefine((s, ctx) => {
    const names = new Set<string>();
    for (const a of s.actors) {
      if (names.has(a.as)) ctx.addIssue({ code: "custom", message: `actor "${a.as}" appears twice` });
      names.add(a.as);
    }
    if (!s.actors.some((a) => a.start === "start")) {
      ctx.addIssue({ code: "custom", message: "at least one actor must have start: start (nobody can share an invite otherwise)" });
    }
  });
export type Scenario = z.infer<typeof Scenario>;

// ---- What the persona can do -------------------------------------------------

export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("click"), ref: z.number().int().min(0) }),
  z.object({ type: z.literal("type"), ref: z.number().int().min(0), text: z.string().max(500), submit: z.boolean().default(false) }),
  /** Push-to-talk: hold the on-screen mic button and "say" the text. */
  z.object({ type: z.literal("speak"), ref: z.number().int().min(0), text: z.string().max(500) }),
  z.object({ type: z.literal("press"), key: z.string().max(30) }),
  z.object({ type: z.literal("scroll"), direction: z.enum(["up", "down"]) }),
  z.object({ type: z.literal("back") }),
  z.object({ type: z.literal("wait"), seconds: z.number().min(1).max(60) }),
  /** Send text you can see on screen (or just copied) to your friends' group chat. */
  z.object({ type: z.literal("share"), text: z.string().min(1).max(500) }),
  /** Open a link a friend posted in the group chat. */
  z.object({ type: z.literal("open_link"), url: z.string().url() }),
  z.object({ type: z.literal("done"), outcome: z.enum(["success", "gave_up"]) }),
]);
export type Action = z.infer<typeof Action>;

export const NoteKind = z.enum([
  "confusion",
  "dead_end",
  "slow_wait",
  "missing",
  "delight",
  "content_violation",
  "error",
]);
export type NoteKind = z.infer<typeof NoteKind>;

export const Note = z.object({
  kind: NoteKind,
  text: z.string().min(1).max(600),
  /** Set by the driver for automatic notes (wait detector, content check, page errors). */
  auto: z.boolean().default(false),
});
export type Note = z.infer<typeof Note>;

export const Scores = z.object({ fun: z.number().int().min(1).max(5), clarity: z.number().int().min(1).max(5) });
export type Scores = z.infer<typeof Scores>;

/** One model turn: what the persona thinks, notices and does. */
export const Decision = z.object({
  thought: z.string().max(800),
  notes: z.array(Note).max(5).default([]),
  action: Action,
  scores: Scores.optional(),
});
export type Decision = z.infer<typeof Decision>;

// ---- What the persona sees ---------------------------------------------------

export const Element = z.object({
  ref: z.number().int(),
  role: z.string(),
  name: z.string(),
  value: z.string().optional(),
  disabled: z.boolean().optional(),
  checked: z.boolean().optional(),
});
export type Element = z.infer<typeof Element>;

export interface Observation {
  url: string;
  title: string;
  elements: Element[];
  /** Playwright aria snapshot of the page (the accessibility tree), trimmed. */
  aria: string;
  /** Visible text for the model: the top and the newest part when long. */
  text: string;
  /** All visible text, for the content-level check and change detection. */
  fullText: string;
  /** Busy feedback on screen: a spinner, progress bar, aria-busy or "loading" words. */
  busy: boolean;
  moreBelow: boolean;
  signature: string;
  screenshot: Buffer;
}

// ---- What a run records ------------------------------------------------------

export const Step = z.object({
  actor: z.string(),
  n: z.number().int(),
  t: z.number(), // seconds since the run started
  url: z.string(),
  screenshot: z.string(), // path relative to the run folder
  thought: z.string(),
  action: Action,
  /** Human-readable action, e.g. 'click "Start a party"'. */
  did: z.string(),
  ok: z.boolean(),
  error: z.string().optional(),
  notes: z.array(Note),
  /** Seconds the screen stayed unchanged after this action. */
  unchanged_s: z.number().default(0),
});
export type Step = z.infer<typeof Step>;

export const ActorResult = z.object({
  as: z.string(),
  persona: z.string(),
  name: z.string(),
  device: Device,
  outcome: z.enum(["success", "gave_up", "out_of_steps", "out_of_time", "error", "never_started"]),
  scores: Scores.optional(),
  steps: z.number().int(),
  /** Seconds since the run started when this actor's browser opened and closed. */
  started_t: z.number().default(0),
  ended_t: z.number().default(0),
});
export type ActorResult = z.infer<typeof ActorResult>;

export const Usage = z.object({
  input_tokens: z.number().default(0),
  output_tokens: z.number().default(0),
  cache_read_input_tokens: z.number().default(0),
  cache_creation_input_tokens: z.number().default(0),
  cost_usd: z.number().default(0),
});
export type Usage = z.infer<typeof Usage>;

export const Transcript = z.object({
  version: z.literal(1),
  scenario: z.string(),
  title: z.string(),
  date: z.string(),
  mode: z.enum(["dry", "live"]),
  target: z.string(),
  content_level: z.string(),
  seeds: z.array(SeedId),
  /** Where the seeds hook in (the scenario's seed_targets), for scoring calibration. */
  seed_targets: z.object({ start_screen: z.string(), join_screen: z.string() }).optional(),
  duration_s: z.number(),
  usage: Usage,
  actors: z.array(ActorResult),
  steps: z.array(Step),
  chat: z.array(z.object({ from: z.string(), text: z.string(), t: z.number() })),
});
export type Transcript = z.infer<typeof Transcript>;

export const Severity = z.enum(["high", "medium", "low"]);
export type Severity = z.infer<typeof Severity>;

export const Finding = z.object({
  id: z.string(),
  severity: Severity,
  kind: NoteKind,
  title: z.string(),
  actor: z.string(),
  persona: z.string(),
  step: z.number().int(),
  url: z.string(),
  screen: z.string(),
  quote: z.string(),
  repro: z.array(z.string()).min(1),
  fix: z.string(),
  /** How many personas or steps hit the same problem. */
  count: z.number().int().min(1),
  auto: z.boolean(),
});
export type Finding = z.infer<typeof Finding>;

export const FindingsFile = z.object({
  version: z.literal(1),
  scenario: z.string(),
  date: z.string(),
  mode: z.enum(["dry", "live"]),
  report: z.string(),
  cost_usd: z.number(),
  duration_s: z.number(),
  scores: z.array(z.object({ actor: z.string(), persona: z.string(), outcome: z.string(), fun: z.number().nullable(), clarity: z.number().nullable() })),
  findings: z.array(Finding),
  delight: z.array(z.object({ actor: z.string(), step: z.number(), text: z.string() })),
  calibration: z
    .object({ seeds: z.array(SeedId), found: z.array(SeedId), missed: z.array(SeedId), passed: z.boolean() })
    .optional(),
  /** Findings as task proposals for the coordinator (high and medium only). */
  tasks: z.array(z.object({ title: z.string(), severity: Severity, finding: z.string(), acceptance: z.string() })),
});
export type FindingsFile = z.infer<typeof FindingsFile>;
