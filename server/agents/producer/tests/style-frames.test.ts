// T-25: the Art Director's style frames reach the Board as image cards for the
// style vote, and a failing frame provider never blocks the vote.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { DIRECTOR } from "@buildparty/protocol";
import type { StyleFrame, StyleFrameContext, StyleFrameProvider, StyleOption } from "../src/art-director.ts";
import { allVote, FRIENDS, newSession, TestLink } from "./helpers.ts";

class FakeFrames implements StyleFrameProvider {
  ctx?: StyleFrameContext;
  async frames(options: StyleOption[], ctx?: StyleFrameContext): Promise<StyleFrame[]> {
    this.ctx = ctx;
    return options.map((o) => ({ optionId: o.id, url: `https://assets.example/frames/${o.id}.png`, alt: o.label }));
  }
}

describe("style frames on the Board", () => {
  it("posts one image card per style option when the art style vote opens", async () => {
    const link = new TestLink(FRIENDS);
    const frames = new FakeFrames();
    const { s } = newSession(link, { frames });
    await s.start();
    while (s.current() && s.current()!.question.step !== "artStyle") for (const m of link.state.members) if (s.current()?.question.step !== "artStyle") await s.vote(m.id, "ok");
    assert.equal(s.current()?.question.step, "artStyle");
    const cards = link.state.cards.filter((c) => c.id.startsWith("style-"));
    assert.equal(cards.length, 3);
    for (const [i, c] of cards.entries()) {
      assert.equal(c.authorId, DIRECTOR);
      assert.equal(c.imageUrl, `https://assets.example/frames/s${i + 1}.png`);
      assert.match(c.title, new RegExp(`^Style ${"abc"[i]}: `));
    }
    assert.match(frames.ctx?.pitch ?? "", /glowing mushrooms/);
    const ev = s.events.find((e) => e.type === "style-frames");
    assert.ok(ev && ev.type === "style-frames" && ev.frames.length === 3);
    await allVote(s, link, "ok");
    assert.equal(s.stage, "approval");
  });

  it("votes on text only when the frame provider throws", async () => {
    const link = new TestLink(FRIENDS);
    const { s } = newSession(link, {
      frames: {
        frames: async () => {
          throw new Error("image service down");
        },
      },
    });
    await s.start();
    await allVote(s, link, "ok");
    assert.equal(link.state.cards.filter((c) => c.id.startsWith("style-")).length, 0);
    assert.ok(s.styleOptions.length === 3);
    assert.equal(s.stage, "approval");
  });
});
