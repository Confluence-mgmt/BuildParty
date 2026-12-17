// Run a scripted answer set through the flow (tests, `flow start --script`).
import { FlowSession, type AnswerReply, type Question } from "./engine.ts";
import type { FlowModel } from "./model.ts";
import type { FlowOutputs } from "./types.ts";

export interface AnswerScript {
  description?: string;
  game: string;
  answers: string[];
  expect?: {
    genre?: string;
    vibe?: string;
    kit?: string;
    artStyle?: string;
    mechanics?: number;
    redirects?: number;
    minRedirects?: number;
    allDefaults?: boolean;
    forbidden?: string[];
    later?: string[];
  };
}

export interface ScriptRun {
  session: FlowSession;
  outputs: FlowOutputs;
  files: FlowOutputs["files"];
  transcript: { question: Question; answer: string; reply: AnswerReply }[];
}

/** Answers are used in order; once they run out the player just presses Enter (the default). */
export async function runScript(script: AnswerScript, opts: { model?: FlowModel; maxTurns?: number }): Promise<ScriptRun> {
  const session = new FlowSession(script.game, opts.model);
  const transcript: ScriptRun["transcript"] = [];
  const answers = [...script.answers];
  for (let turn = 0; ; turn++) {
    if (turn > (opts.maxTurns ?? 40)) throw new Error("flow did not finish (too many turns)");
    const question = await session.question();
    if (!question) break;
    const answer = answers.shift() ?? "";
    transcript.push({ question, answer, reply: await session.answer(answer) });
  }
  const outputs = await session.finish();
  return { session, outputs, files: outputs.files, transcript };
}
