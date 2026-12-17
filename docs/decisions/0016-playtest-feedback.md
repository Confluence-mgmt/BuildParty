# 0016: playtest feedback and consent replies

Status: accepted (T-16). Later tasks that depend on it: T-21 (call-outs
reuse the consent reader), T-22 (real builds replace the dry play page).

## Decisions

1. **Consent: regex first, Haiku only for the unclear rest.** A reply to a
   yes or no question ("May I post this?", the playtest prompts) is read by
   `readConsent` (`server/agents/buddy/src/words.ts`). Clear yes and clear
   no never call a model. Questions, change requests, empty replies and
   replies over 120 characters are unsure without a model call. Everything
   else goes to `claude-haiku-5-5` (`consent.ts`), which answers yes, no or
   unsure with structured output, metered on the member's buddy cap.
2. **Code keeps the last word on a yes.** A model yes counts only when
   every word of the reply (lower case, straight apostrophes) is on a small
   allowlist of yes words and filler (`YES_WORDS`: works, good, go, on,
   then, post, sure, ok, I, guess, that, me...), at least one is a real yes
   word, and none is a hedge (but, if, later, keep, decide...). Anything
   else ("post it next week", "ok, Ana decides", "go away", "in theory") is
   unsure, and so is any reply with an emoji or symbol ("cool 👎"). Sarcasm
   ("oh great") is left to the model: a known limit. A model no always counts (it only holds a post back). The
   friend's text is escaped inside the prompt's tags.
3. **Unsure re-asks once in simpler words** ("Just say yes or no"), then
   the buddy falls back to T-12's re-ask showing the whole card. Without a
   model (or over the cap) the buddy behaves exactly as in T-12.
4. **Deliberate change from T-12.** T-12 re-asked on any reply that was not
   a bare yes phrase. With a model, plain agreement that carries its own
   yes word now posts: "I love it, post it", "sounds good to me", "I guess
   that works", "go on then". Still never posted (tested with an always-yes
   model): "you decide for me", "players will love it", "keep it", "post it
   tomorrow", "hang on", "let me ask Ana", "go ahead lol jk", and the rest
   of the table in `server/agents/buddy/tests/consent.test.ts`.
