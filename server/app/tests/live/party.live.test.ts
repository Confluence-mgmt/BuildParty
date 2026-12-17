/**
 * T-15 live party (harness-live suite `party`, `make party-live`): the same
 * three scripted friends as party-flow.test.ts, with real Claude behind every
 * buddy, the Director, the Art Director, the Producer and the GameSoul brief,
 * and a dry harness build. Skips without ANTHROPIC_API_KEY.
 *
 * Spend caps for a $8 party budget (server/app/src/agents.ts shares):
 * buddies 25% split three ways ($2.00), Director $1 floor, Art Director plus
 * Producer $1 floor, one Opus GameSoul brief (~$0.30). Worst case about $4.30.
 */
import { test } from "node:test";
import { runThreeFriends } from "../party-run.ts";

const skip = process.env.ANTHROPIC_API_KEY ? false : "ANTHROPIC_API_KEY not set";

test("live party: three friends, real models, pitches to a play link (under $5)", { skip, timeout: 1_200_000 }, async () => {
  await runThreeFriends({ models: "live", budgetUsd: 8, slow: 4, log: (l) => process.stdout.write(`[party] ${l}\n`) });
});
