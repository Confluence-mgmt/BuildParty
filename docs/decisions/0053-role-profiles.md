# 0053: specialist role profiles ship off, and stay only if they win a live A/B

Status: accepted (T-53, orchestrator brief, reversible).

## Problem

Mike asked for "industry-leading roles". The Dec 17 research
(`/mnt/project-files/research/art-and-roles.md`, RS-1, RS-2) found the
opposite of what a role chart suggests: what moved worker quality was
checking work (the self-test tools, the gates, plan contracts), not more
agent types. Since then T-54b, T-54e and T-95 lifted pass@1 from 50% to 96%
on the eval with one generic worker. A specialist prompt can still help
where the generic worker lacks know-how (where library art lives, level
reachability, the mix, authority and sync), but it can also hurt: a longer
prompt, a narrower view, a wrong role pick.

## What we chose

1. **Profiles extend the generic worker.** A specialist `AGENT.md` says
   `extends: gameplay-programmer`: it keeps the finish rule, demo format and
   traps word for word and adds a checklist, required evidence and its own
   tools. The A/B then measures only the specialist delta.
2. **The lead picks the role** as an optional `role` field on the plan, from
   one `when:` line per profile. Game Designer is not a worker: its design
   sense is a short paragraph in the lead's role block.
3. **Off by default** (`BP_ROLES=1` turns them on). With the flag off the
   lead's prompt, its plan schema and the worker's prompt and tools are
   byte-identical to before, so T-94/T-96 measurements stay comparable.
   Unknown, blank or "game-designer" roles fall back to the generic worker.
4. **Extra tools by group.** `tools: [assets]` attaches T-52's search, get
   and import as an in-process MCP server writing only into the worker's
   copy. Asset Scout and Audio Designer get it; the others add no tools.
5. **Kept only on evidence.** The live A/B (6 role-shaped tasks on platformer
   and arena, generic against `BP_ROLES=1`) decides per profile: keep it if
   its acceptance beats generic at a similar cost (within about 25%),
   delete it and record why otherwise. The $0 gates replay cannot decide
   this: it replays stored worker copies through the gates, so it never
   runs a worker prompt.

## Not chosen

- Separate worker processes or per-role models: no evidence they help;
  Sonnet for every worker stays (decision 0001).
- A role per task forced by keywords: the lead already reads the game; a
  keyword router would be a second, dumber planner.
