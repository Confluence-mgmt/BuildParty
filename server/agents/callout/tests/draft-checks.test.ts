// T-96 strict run s1: the live call-out model added "still works" and "nothing else changes" checks to
// "make the hero run faster"; no demo can show those, so the reviewer turned a correct change down 3 times.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { draftCallout, focusChecks, type CalloutModel } from "../src/model.ts";

describe("call-out checks stay on the asked change", () => {
  it("drops regression checks a demo can't show, while a check of the change itself remains", () => {
    const got = focusChecks([
      "The hero's running speed is visibly faster than before",
      "Bounce timing and landing bonuses still work at the new speed",
      "No other characters or bugs change speed",
      "The level layout is unchanged",
    ]);
    assert.deepEqual(got, ["The hero's running speed is visibly faster than before"]);
  });

  it("keeps everything when every check is a regression check (nothing to judge otherwise)", () => {
    const only = ["Jumping still works"];
    assert.deepEqual(focusChecks(only), only);
  });

  it("a model draft goes through the filter", async () => {
    const model: CalloutModel = {
      draft: async () => ({ confirm: "Make the hero faster?", title: "Faster hero", acceptance: ["The hero runs faster than before", "Stomping still works"] }),
    } as CalloutModel;
    const d = await draftCallout({ said: "make the hero run faster", chips: [], thing: "game" } as never, model);
    assert.equal(d.by, "model");
    assert.deepEqual(d.acceptance, ["The hero runs faster than before"]);
  });
});
