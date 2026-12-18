// T-16: versions and rollback in git, the Director's next sprint from notes,
// and the playtest conversation (fun, one change, OK to share) with a mocked
// consent classifier. The whole loop through the party server is
// server/app/tests/party-flow.test.ts; the browser one is app/web/tests/party-e2e.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createBoard, join as joinBoard } from "@buildparty/board";
import type { BoardState } from "@buildparty/protocol";
import { FakeConsentClassifier } from "../../buddy/src/consent.ts";
import { FakeProducerModel, RealizeSession, fakeHarness } from "../../producer/src/index.ts";
import { CHANGE_QUESTION, FUN_QUESTION, funOf, isSkip, Playtest, type PlaytestDeps } from "../src/playtest.ts";
import { LocalPreview } from "../src/preview.ts";
import { builtinProposal, checkProposal, FakeSprintModel, keywords, noteLine, proposeSprint, sprintPlan, type SprintInput } from "../src/sprint.ts";
import { avgFun, FileFeedbackStore, MemoryFeedbackStore, type Note } from "../src/store.ts";
import { commitOf, freeze, git, rollback } from "../src/versions.ts";

const tmp = (p: string) => mkdtempSync(join(tmpdir(), `bp-fb-${p}-`));
const write = (dir: string, f: string, s: string) => {
  mkdirSync(join(dir, f, ".."), { recursive: true });
  writeFileSync(join(dir, f), s);
};
const read = (dir: string, f: string) => readFileSync(join(dir, f), "utf8");

describe("versions in git", () => {
  it("freeze tags each version; rollback restores a tag's files as a new commit and keeps history", () => {
    const g = tmp("git");
    write(g, "project.godot", "v1");
    write(g, "player.gd", "speed = 100");
    write(g, ".godot/cache.bin", "x");
    const v1 = freeze(g, 1);
    assert.equal(v1.tag, "bp-v1");
    assert.equal(commitOf(g, "bp-v1"), v1.commit);
    assert.doesNotMatch(git(g, ["ls-files"]), /^\.godot\//m, "the import cache is ignored");

    write(g, "player.gd", "speed = 200");
    write(g, "enemy.gd", "new");
    const v2 = freeze(g, 2);
    write(g, "player.gd", "speed = 300"); // uncommitted work after v2
    rmSync(join(g, "project.godot"));

    const back = rollback(g, "bp-v1", "Roll back to version 1");
    assert.equal(back.how, "revert");
    assert.equal(read(g, "player.gd"), "speed = 100");
    assert.equal(read(g, "project.godot"), "v1");
    assert.ok(!existsSync(join(g, "enemy.gd")), "files added after v1 are gone");
    assert.equal(git(g, ["status", "--porcelain"]), "", "clean tree");
    const log = git(g, ["log", "--format=%s"]);
    assert.match(log, /^Roll back to version 1\n/);
    assert.match(log, /Work in progress before Roll back/, "uncommitted work was saved first");
    assert.match(log, /Version 2/);

    // A rollback can itself be undone: go forward to v2.
    const fwd = rollback(g, "bp-v2", "Roll back to version 2");
    assert.notEqual(fwd.how, "none");
    assert.equal(read(g, "player.gd"), "speed = 200");
    assert.equal(read(g, "enemy.gd"), "new");
    assert.equal(git(g, ["diff", "--name-only", v2.commit]), "");
    // Rolling back to where you are changes nothing.
    assert.equal(rollback(g, "bp-v2", "again").how, "none");
  });

  it("falls back to restoring the tree when a revert cannot apply (a merge after the tag)", () => {
    const g = tmp("merge");
    write(g, "a.txt", "1");
    freeze(g, 1);
    git(g, ["checkout", "-q", "-b", "side"]);
    write(g, "b.txt", "side");
    git(g, ["add", "-A"]);
    git(g, ["commit", "-q", "-m", "side"]);
    git(g, ["checkout", "-q", "main"]);
    write(g, "a.txt", "2");
    git(g, ["add", "-A"]);
    git(g, ["commit", "-q", "-m", "main"]);
    git(g, ["merge", "-q", "--no-edit", "side"]);
    const r = rollback(g, "bp-v1", "Roll back to version 1");
    assert.equal(r.how, "restore");
    assert.equal(read(g, "a.txt"), "1");
    assert.ok(!existsSync(join(g, "b.txt")));
    assert.equal(git(g, ["status", "--porcelain"]), "");
  });
});

const LANES = [
  { id: "L1", name: "Player and controls", focus: "movement, jump, input" },
  { id: "L2", name: "World and caves", focus: "levels, mushrooms, lights" },
  { id: "L3", name: "UI and sound", focus: "menus, score, audio" },
];
const note = (memberId: string, fun: number | undefined, text: string): Note => ({ id: `v1-${memberId}`, version: 1, memberId, text, at: 1, ...(fun ? { fun } : {}) });
const NOTES = [note("m1", 4, "the jump feels too short, make it floatier"), note("m2", 2, "jump is too short on the ledges"), note("m3", 5, "more glowing mushrooms in the caves")];
const INPUT: SprintInput = { pitch: "Grow glowing mushrooms in a cave", version: 1, lanes: LANES, notes: NOTES };

describe("the Director's next sprint", () => {
  it("built-in: notes that share words cluster; 3 to 6 tasks, each in a fitting lane and linked to its notes", () => {
    assert.deepEqual(keywords("The jumps feel too short!"), ["jump", "short"]);
    const p = builtinProposal(INPUT);
    assert.equal(p.by, "builtin");
    assert.deepEqual(p.clusters.map((c) => c.noteIds.sort()), [["v1-m1", "v1-m2"], ["v1-m3"]]);
    assert.equal(p.clusters[0].theme, "jump");
    assert.equal(p.tasks.length, 3, "two clusters plus one padding task");
    assert.equal(p.tasks[0].laneId, "L1", "the jump task goes to the controls lane");
    assert.equal(p.tasks[1].laneId, "L2", "the mushroom task goes to the world lane");
    assert.deepEqual(p.tasks[0].noteIds.sort(), ["v1-m1", "v1-m2"]);
    assert.ok(p.tasks.every((t) => t.acceptance.length >= 1 && t.noteIds.length >= 1));
    assert.deepEqual(checkProposal(p, INPUT), []);
  });

  it("built-in: never more than 6 tasks; scores alone still give 3 tasks", () => {
    const many = Array.from({ length: 9 }, (_, i) => note(`m${i}`, 3, `${["red", "blue", "green", "gold", "pink", "gray", "teal", "lime", "navy"][i]} sky`.replace(" sky", " paint")));
    const unrelated = many.map((n, i) => ({ ...n, text: ["wobbly camera", "quiet music", "slow enemies", "dark tunnels", "tiny buttons", "long loading", "boring ending", "hard bosses", "missing checkpoints"][i] }));
    const p = builtinProposal({ ...INPUT, notes: unrelated });
    assert.equal(p.tasks.length, 6);
    assert.equal(new Set(p.tasks.flatMap((t) => t.noteIds)).size, 9, "every note is linked to a task");
    const s = builtinProposal({ ...INPUT, notes: [note("m1", 2, ""), note("m2", 3, "")] });
    assert.equal(s.tasks.length, 3);
    assert.match(s.tasks[0].title, /average 2\.5/);
  });

  it("a model proposal is used when it passes the checks, else the built-in one", async () => {
    const good = new FakeSprintModel((i) => ({
      clusters: [{ theme: "jump height", noteIds: ["v1-m1", "v1-m2"] }, { theme: "more mushrooms", noteIds: ["v1-m3"] }],
      tasks: [
        { id: "F-01", laneId: "L1", title: "Floatier jump", task: "Raise jump height 30%", acceptance: ["The player clears the first ledge"], noteIds: ["v1-m1", "v1-m2"] },
        { id: "F-02", laneId: "L2", title: "More mushrooms", task: "Add 10 mushrooms", acceptance: ["At least 10 mushrooms glow"], noteIds: ["v1-m3"] },
        { id: "F-03", laneId: "L3", title: "Jump sound", task: "Add a jump sound", acceptance: ["A sound plays on jump"], noteIds: ["v1-m1"] },
      ],
    }));
    const p = await proposeSprint(INPUT, good);
    assert.equal(p.by, "model");
    assert.equal(p.tasks[0].title, "Floatier jump");
    assert.equal(good.calls[0].notes.length, 3);
    for (const bad of [
      { clusters: [], tasks: [] }, // too few tasks
      { clusters: [], tasks: [1, 2, 3].map((n) => ({ id: `F-0${n}`, laneId: "L9", title: "x", task: "x", acceptance: ["x"], noteIds: ["v1-m1"] })) }, // unknown lane
      { clusters: [], tasks: [1, 2, 3].map((n) => ({ id: `F-0${n}`, laneId: "L1", title: "x", task: "x", acceptance: ["x"], noteIds: ["nope"] })) }, // unknown note
    ]) {
      const logs: string[] = [];
      const q = await proposeSprint(INPUT, new FakeSprintModel(() => bad), (l) => logs.push(l));
      assert.equal(q.by, "builtin");
      assert.match(logs[0], /refused/);
    }
    assert.equal((await proposeSprint(INPUT, { propose: async () => { throw new Error("overloaded"); } })).by, "builtin");
    await assert.rejects(proposeSprint({ ...INPUT, notes: [] }), /no notes/);
  });
});

describe("playtest conversation helpers", () => {
  it("reads a fun score and a skip", () => {
    for (const [t, n] of [["4", 4], ["4/5", 4], ["a solid four!", 4], ["meh, a two", 2], ["5 for sure", 5]] as const) assert.equal(funOf(t), n, t);
    for (const t of ["10", "0", "3 or 4", "loved it", "", "4.5"]) assert.equal(funOf(t), null, t);
    for (const t of ["skip", "nothing", "No.", "it’s fine", "nothing to change"]) assert.ok(isSkip(t), t);
    assert.ok(!isSkip("the jump is short"));
  });
});

// ------------------------------------------------------------ the loop, mocked

class Party {
  board: BoardState;
  said: { memberId: string; text: string }[] = [];
  constructor() {
    let r = createBoard({ partyId: "p1", host: { id: "m1", name: "Ana" }, budgetUsd: 5 });
    for (const m of [{ id: "m2", name: "Ben" }, { id: "m3", name: "Cy" }]) {
      if (!r.ok) throw new Error(r.error.message);
      r = joinBoard(r.state, m);
    }
    if (!r.ok) throw new Error(r.error.message);
    this.board = r.state;
  }
  last(id: string) {
    return this.said.filter((s) => s.memberId === id).at(-1)?.text ?? "";
  }
}

function setup(o: Partial<PlaytestDeps> = {}) {
  const root = tmp("loop");
  const gameDir = join(root, "games", "glow");
  const playDir = join(root, "play");
  write(gameDir, "project.godot", "v1");
  write(playDir, "glow/index.html", "<h1>glow</h1>");
  const party = new Party();
  let now = 1_000_000;
  const proposals: { version: number; tasks: number }[] = [];
  const pt = new Playtest({
    board: () => party.board,
    say: (memberId, text) => void party.said.push({ memberId, text }),
    gameDir,
    slug: "glow",
    store: new MemoryFeedbackStore(),
    preview: new LocalPreview(playDir),
    lanes: () => LANES,
    pitch: () => "Grow glowing mushrooms",
    now: () => now,
    feedbackMs: 60_000,
    onProposal: async (p, version) => void proposals.push({ version, tasks: p.tasks.length }),
    ...o,
  });
  return { pt, party, gameDir, playDir, proposals, tick: (ms: number) => (now += ms) };
}

describe("playtest", () => {
  it("only the host starts it; it freezes version 1, serves a copy and tells everyone", async () => {
    const { pt, party, gameDir, playDir } = setup();
    assert.equal((await pt.start("m2")).ok, false);
    const r = await pt.start("m1", 2);
    assert.ok(r.ok, r.note);
    assert.equal(pt.version, 1);
    assert.equal(pt.playUrl, "/play/glow--v1/");
    assert.equal(read(playDir, "glow--v1/index.html"), "<h1>glow</h1>");
    assert.equal(git(gameDir, ["tag"]), "bp-v1");
    for (const m of ["m1", "m2", "m3"]) assert.match(party.last(m), /Playtest time! Version 1 .*\/play\/glow--v1\/.*2 minutes/);
    assert.equal((await pt.start("m1")).ok, false, "one playtest at a time");
    assert.equal(pt.versions()[0].current, true);
  });

  it("the timer ends play time; buddies ask; three friends with mixed scores lead to clustered tasks", async () => {
    const consent = new FakeConsentClassifier({ "i guess that works": "yes", "eh not really": "no" });
    const { pt, party, proposals, tick } = setup({ consent });
    await pt.start("m1", 5);
    await pt.submit("m3", 5, "more glowing mushrooms in the caves"); // Cy answers early with the form
    tick(5 * 60_000);
    await pt.tick();
    assert.equal(pt.stage, "feedback");
    assert.match(party.last("m1"), new RegExp(FUN_QUESTION.replace(/[()?]/g, ".")));
    assert.match(party.last("m2"), /Fun 1 to 5/);
    assert.doesNotMatch(party.last("m3"), /Fun 1 to 5/, "Cy already answered");

    await pt.hear("m1", "loved it");
    assert.match(party.last("m1"), /Just a number from 1 to 5/, "unclear score: asked once more, simpler");
    await pt.hear("m1", "4");
    assert.equal(party.last("m1"), CHANGE_QUESTION);
    await pt.hear("m1", "the jump feels too short, make it floatier");
    assert.match(party.last("m1"), /OK to share it with the group\?/);
    await pt.hear("m1", "I guess that works");
    assert.match(party.last("m1"), /Shared/);
    assert.equal(consent.calls.length, 1, "the unclear yes went to the classifier");

    await pt.hear("m2", "2");
    await pt.hear("m2", "jump is too short on the ledges");
    await pt.hear("m2", "hmm");
    assert.match(party.last("m2"), /Just say yes or no/);
    await pt.hear("m2", "sure");
    assert.equal(pt.stage, "proposed", "everyone answered: the Director planned");
    assert.deepEqual(proposals, [{ version: 1, tasks: 3 }]);
    const p = pt.proposal!;
    assert.deepEqual(p.clusters[0].noteIds.sort(), ["v1-m1", "v1-m2"], "the two jump notes cluster");
    const v = pt.history().versions[0];
    assert.equal(v.notes.length, 3);
    assert.equal(avgFun(v), 3.7);
    assert.equal(pt.versions()[0].avgFun, 3.7);
  });

  it("a 'no' to sharing keeps only the score; nobody answering ends with no sprint", async () => {
    const consent = new FakeConsentClassifier({ "eh not really": "no" });
    const a = setup({ consent });
    await a.pt.start("m1");
    await a.pt.end("m1");
    await a.pt.hear("m1", "3");
    await a.pt.hear("m1", "the colours");
    await a.pt.hear("m1", "eh not really");
    assert.match(a.party.last("m1"), /share only your score/);
    assert.equal(a.pt.history().versions[0].notes[0].text, "");
    assert.equal(a.pt.history().versions[0].notes[0].fun, 3);

    const b = setup();
    await b.pt.start("m1");
    await b.pt.end("m1");
    b.tick(60_001);
    await b.pt.tick();
    assert.equal(b.pt.stage, "failed");
    assert.deepEqual(b.proposals, []);
    assert.match(b.party.last("m2"), /No feedback came in/);
  });

  it("chat answers are read in order; a late classifier answer never overwrites a finished one", async () => {
    let release!: () => void;
    const slowYes = { classify: () => new Promise<"yes">((res) => (release = () => res("yes"))) };
    const { pt } = setup({ consent: slowYes });
    await pt.start("m1");
    await pt.end("m1");
    await pt.hear("m1", "3");
    await pt.hear("m1", "my secret note");
    const first = pt.hear("m1", "I guess that works"); // waits on the slow classifier
    const second = pt.hear("m1", "no");
    await new Promise((r) => setTimeout(r, 10));
    release();
    await Promise.all([first, second]);
    const notes = pt.history().versions[0].notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].text, "my secret note", "the yes came first, in order");
    // And the other order: the no is read first, the late yes changes nothing.
    const b = setup({ consent: { classify: async () => "yes" as const } });
    await b.pt.start("m1");
    await b.pt.end("m1");
    await b.pt.hear("m1", "3");
    await b.pt.hear("m1", "my secret note");
    await Promise.all([b.pt.hear("m1", "no"), b.pt.hear("m1", "I guess that works")]);
    assert.equal(b.pt.history().versions[0].notes[0].text, "", "nothing shared after a no");
  });

  it("after a rollback the next version serves the rolled-back game's page", async () => {
    const { pt, gameDir, playDir } = setup();
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 3, "");
    write(gameDir, "project.godot", "v2");
    write(playDir, "glow/index.html", "<h1>glow v2</h1>");
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 3, "");
    assert.ok(pt.rollback("m1", 1).ok);
    assert.equal(read(playDir, "glow/index.html"), "<h1>glow</h1>", "the live page is version 1's again");
    await pt.start("m1");
    assert.equal(pt.version, 3);
    assert.equal(read(playDir, "glow--v3/index.html"), "<h1>glow</h1>");
    assert.equal(read(gameDir, "project.godot"), "v1");
  });

  it("rollback: host only, never during a playtest, restores the version's files", async () => {
    const { pt, gameDir, party } = setup();
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 3, "");
    assert.equal(pt.stage, "proposed");
    write(gameDir, "project.godot", "v2");
    const st = await pt.start("m1");
    assert.ok(st.ok);
    assert.equal(pt.rollback("m1", 1).ok, false, "not while version 2 is being played");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 4, "");
    assert.equal(read(gameDir, "project.godot"), "v2");
    assert.equal(pt.rollback("m2", 1).note, "Only the host can roll the game back.");
    assert.equal(pt.rollback("m1", 9).ok, false);
    const r = pt.rollback("m1", 1);
    assert.ok(r.ok, r.note);
    assert.equal(read(gameDir, "project.godot"), "v1");
    assert.deepEqual(pt.versions().map((v) => [v.n, v.current]), [[1, true], [2, false]]);
    assert.match(party.last("m3"), /rolled the game back to version 1/);
  });

  it("the file store survives a restart", () => {
    const path = join(tmp("store"), "glow.json");
    const s = new FileFeedbackStore(path);
    assert.deepEqual(s.load(), { versions: [] });
    s.save({ versions: [{ n: 1, tag: "bp-v1", commit: "c", buildId: "b", playUrl: "/p", at: 1, notes: [] }], current: 1 });
    assert.equal(new FileFeedbackStore(path).load().current, 1);
  });
});

describe("the next sprint goes through the T-14 approval and into the harness queue", () => {
  it("proposal, majority approval, queued and built", async () => {
    // Realize on the real Board with fake models up to a built first plan, then the sprint.
    const root = tmp("realize");
    const gameDir = join(root, "glow");
    mkdirSync(gameDir, { recursive: true });
    const party = new Party();
    const events: string[] = [];
    const link = {
      partyId: "p1",
      board: () => party.board,
      say: () => undefined,
      act: (action: string, input: unknown) => {
        const fn = (board as any)[action];
        const r = fn(party.board, input);
        if (r.ok) party.board = r.state;
        return r;
      },
    };
    const board = await import("@buildparty/board");
    let r = board.startPhase(party.board, { actorId: "m1", phase: "ideate" });
    if (r.ok) party.board = r.state;
    r = board.startPhase(party.board, { actorId: "m1", phase: "realize" });
    if (r.ok) party.board = r.state;
    const harness = fakeHarness();
    const realize = new RealizeSession({
      link,
      gameDir,
      game: "games/glow",
      ideate: { pitch: "Grow glowing mushrooms in a cave" },
      producer: new FakeProducerModel([null]),
      harness: { runner: harness, outDir: join(root, "out") },
      onEvent: (e) => events.push(e.type),
    });
    await realize.start();
    for (let i = 0; i < 12 && realize.current(); i++) await realize.lock("m1", "ok");
    assert.equal(realize.stage, "approval");
    await realize.approve("m1");
    await realize.approve("m2");
    await realize.build();
    assert.equal(realize.stage, "built");
    const firstRuns = harness.calls.length;

    const proposal = builtinProposal({ ...INPUT, lanes: party.board.lanes.map((l) => ({ id: l.id, name: l.name })) });
    const plan = sprintPlan(realize.plan!, proposal);
    await realize.nextSprint(plan);
    assert.equal(realize.stage, "approval");
    const ids = proposal.tasks.map((t) => `r${plan.revision}-${t.id}`);
    for (const id of ids) assert.equal(party.board.tasks.find((t) => t.id === id)?.status, "todo", id);
    assert.equal(party.board.party.planApproved, false, "a new proposal needs a fresh approval");
    await realize.approve("m2");
    assert.equal(realize.stage, "approval", "one of three is not a majority");
    await realize.approve("m3");
    assert.equal(realize.stage, "approved");
    assert.ok(events.includes("queued"));
    assert.deepEqual(realize.adapter!.pending.sort(), proposal.tasks.map((t) => t.id).sort(), "the sprint's tasks are in the harness queue");
    await realize.build();
    assert.equal(harness.calls.length - firstRuns, proposal.tasks.length, "one harness run per sprint task");
    for (const id of ids) assert.equal(party.board.tasks.find((t) => t.id === id)?.status, "done", id);
    await assert.rejects(realize.nextSprint(plan), /newer plan revision/);
  });
});

// ------------------------------------------------------------ UI-5: fun card tags, "Say more", save point labels

describe("UI-5: the fun card and save points", () => {
  const withTasks = (party: Party, tasks: { id: string; title: string; status: "todo" | "done" }[]) => {
    party.board = {
      ...party.board,
      lanes: [{ id: "lane-world", name: "World", ownerId: "m2" }],
      tasks: tasks.map((t) => ({ ...t, laneId: "lane-world", acceptance: ["it works"], agent: "worker" })),
    };
  };

  it("tags from the fun card are stored on the note and count as feedback on their own", async () => {
    const { pt, proposals } = setup();
    await pt.start("m1");
    await pt.end("m1");
    await pt.submit("m1", 2, "", ["too-hard", "confusing"]);
    await pt.submit("m2", undefined, "", ["more"]);
    await pt.submit("m3", 4, "jump higher");
    const notes = pt.history().versions[0].notes;
    assert.deepEqual(notes.find((n) => n.memberId === "m1")?.tags, ["too-hard", "confusing"]);
    assert.deepEqual(notes.find((n) => n.memberId === "m2")?.tags, ["more"]);
    assert.equal(notes.find((n) => n.memberId === "m3")?.tags, undefined);
    assert.equal(pt.stage, "proposed");
    assert.equal(proposals.length, 1);
  });

  it("the sprint reads tags as words (built-in) and passes them to the model", async () => {
    const notes: Note[] = [
      { id: "v1-m1", version: 1, memberId: "m1", fun: 2, text: "", tags: ["too-hard"], at: 1 },
      { id: "v1-m2", version: 1, memberId: "m2", fun: 2, text: "", tags: ["too-hard"], at: 1 },
    ];
    const input: SprintInput = { pitch: "p", version: 1, lanes: LANES, notes };
    const p = builtinProposal(input);
    assert.deepEqual(p.clusters[0].noteIds.sort(), ["v1-m1", "v1-m2"], "two 'too hard' notes cluster");
    assert.equal(noteLine(notes[0]), '{"id":"v1-m1","fun":2,"change":"","tags":["too hard"]}', "the model sees the tags in plain words");
    assert.equal(noteLine({ ...notes[0], tags: undefined }), '{"id":"v1-m1","fun":2,"change":""}');
  });

  it("'Say more' keeps the score and tags and hands over to the buddy's next question", async () => {
    const consent = new FakeConsentClassifier({});
    const { pt, party } = setup({ consent });
    await pt.start("m1");
    await pt.end("m1");
    const r = await pt.submit("m1", 3, "", ["too-easy"], true);
    assert.ok(r.ok, r.note);
    assert.equal(party.last("m1"), CHANGE_QUESTION, "the buddy asks the next question in chat");
    assert.deepEqual(pt.history().versions[0].notes.map((n) => [n.fun, n.tags, n.text]), [[3, ["too-easy"], ""]], "score and tags kept; the words come from chat");
    await pt.hear("m1", "add a second level");
    await pt.hear("m1", "yes");
    const n = pt.history().versions[0].notes[0];
    assert.deepEqual([n.fun, n.text, n.tags], [3, "add a second level", ["too-easy"]]);
  });

  it("each version says who froze it and what changed since the last one", async () => {
    const { pt, party, gameDir } = setup();
    withTasks(party, [
      { id: "t1", title: "Jumps higher", status: "done" },
      { id: "t2", title: "Glowing caves", status: "done" },
      { id: "t3", title: "Boss fight", status: "todo" },
    ]);
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 3, "");
    withTasks(party, [
      { id: "t1", title: "Jumps higher", status: "done" },
      { id: "t2", title: "Glowing caves", status: "done" },
      { id: "t3", title: "Boss fight", status: "done" },
    ]);
    write(gameDir, "project.godot", "v2");
    await pt.start("m1");
    const vs = pt.versions();
    assert.deepEqual(vs.map((v) => [v.n, v.by, v.what]), [
      [1, "m1", "Jumps higher, Glowing caves"],
      [2, "m1", "Boss fight"],
    ]);
  });

  it("a rewind keeps every note and runs no model (the 'free and keeps notes' line is true)", async () => {
    const model = new FakeSprintModel();
    const { pt, gameDir } = setup({ sprintModel: model });
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 3, "note");
    write(gameDir, "project.godot", "v2");
    await pt.start("m1");
    await pt.end("m1");
    for (const m of ["m1", "m2", "m3"]) await pt.submit(m, 5, "more");
    const calls = model.calls.length;
    const before = JSON.stringify(pt.history().versions.map((v) => v.notes));
    assert.ok(pt.rollback("m1", 1).ok);
    assert.equal(JSON.stringify(pt.history().versions.map((v) => v.notes)), before, "notes untouched");
    assert.equal(model.calls.length, calls, "no model call");
  });

  it("'Say more' keeps the score and tags when time runs out before the chat answer", async () => {
    const { pt, party, tick } = setup();
    await pt.start("m1");
    await pt.end("m1");
    await pt.submit("m1", 2, "", ["too-hard"], true);
    for (const m of ["m2", "m3"]) await pt.submit(m, 4, "");
    tick(61_000);
    await pt.tick();
    const n = pt.history().versions[0].notes.find((x) => x.memberId === "m1");
    assert.deepEqual([n?.fun, n?.tags, n?.text], [2, ["too-hard"], ""]);
    assert.equal(party.said.filter((x) => x.memberId === "m1" && x.text === CHANGE_QUESTION).length, 1);
  });

  it("a refused 'Say more' during play leaves no score or tags behind", async () => {
    const { pt } = setup();
    await pt.start("m1");
    const r = await pt.submit("m2", 3, "", ["confusing"], true);
    assert.equal(r.ok, false);
    await pt.end("m1");
    await pt.hear("m2", "3");
    await pt.hear("m2", "skip");
    assert.equal(pt.history().versions[0].notes.find((x) => x.memberId === "m2")?.tags, undefined, "the refused more left no tags");
  });

  it("tags sent with the form during play are kept on the note", async () => {
    const { pt } = setup();
    await pt.start("m1");
    await pt.submit("m2", 4, "", ["more"]);
    assert.deepEqual(pt.history().versions[0].notes.find((x) => x.memberId === "m2")?.tags, ["more"]);
  });

  it("'Say more' while the buddy waits for the OK to share is refused (the typed note is kept)", async () => {
    const { pt } = setup();
    await pt.start("m1");
    await pt.end("m1");
    await pt.hear("m1", "4");
    await pt.hear("m1", "more coins");
    const r = await pt.submit("m1", 4, "", [], true);
    assert.equal(r.ok, false);
    assert.match(r.note!, /OK to share/);
  });
});
