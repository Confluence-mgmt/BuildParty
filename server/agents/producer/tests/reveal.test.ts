// UI-3: the host's reveal settles the open realize question now (the style vote's "Reveal").
import { strict as assert } from "node:assert";
import { it } from "node:test";
import { FRIENDS, newSession, TestLink } from "./helpers.ts";

it("reveal: the host (or leader) settles the open question now; non-voters take the recommended answer", async () => {
  const link = new TestLink(FRIENDS);
  const { s } = newSession(link);
  assert.equal((await s.reveal("m1")).ok, false, "nothing open before start");
  await s.start();
  const first = s.current()!.question.step;
  await s.vote("m2", "b");
  assert.equal((await s.reveal("m2")).ok, false, "a friend cannot reveal");
  assert.equal(s.current()?.question.step, first, "still open");
  assert.equal((await s.reveal("m1")).ok, true);
  const answer = s.events.find((e) => e.type === "answer" && e.step === first);
  assert.ok(answer && answer.type === "answer");
  assert.equal(Object.values(answer.counts).reduce((a, b) => a + b, 0), FRIENDS.length, "every member counted: one vote plus the defaults");
  assert.notEqual(s.current()?.question.step, first, "the next question is open");
});
