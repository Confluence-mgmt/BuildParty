// Fake models for tests: no API key, no network. They record every call.
import type { BriefDraft, BriefRewrite, FlowModel, QuestionContext, QuestionRefinement } from "./model.ts";

export interface FakeModelScript {
  question?: (ctx: QuestionContext) => QuestionRefinement | null;
  brief?: (draft: BriefDraft) => BriefRewrite | null;
}

export class FakeModel implements FlowModel {
  questionCalls: QuestionContext[] = [];
  briefCalls: BriefDraft[] = [];
  constructor(private script: FakeModelScript = {}) {}

  async refineQuestion(ctx: QuestionContext): Promise<QuestionRefinement | null> {
    this.questionCalls.push(ctx);
    if (this.script.question) return this.script.question(ctx);
    return { text: ctx.base.text, why: ctx.base.why, recommended: null, mechanics: null };
  }

  async writeBrief(draft: BriefDraft): Promise<BriefRewrite | null> {
    this.briefCalls.push(draft);
    if (this.script.brief) return this.script.brief(draft);
    return {
      gameSoul: { notThis: "Not a long game: one level, one player, about ten minutes." },
      style: { references: ["Old travel posters", "Toy shop window displays"] },
    };
  }
}
