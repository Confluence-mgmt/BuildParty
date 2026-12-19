// Agent folders: agents/<role>/AGENT.md holds the role prompt. Its front matter
// may list `skills:`; each is loaded from the repo's .claude/skills/<name>/SKILL.md
// (vendored by T-03) when present, and skipped with a note when not.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const AGENTS_DIR = resolve(fileURLToPath(new URL("../agents", import.meta.url)));
export const SKILLS_DIR = resolve(fileURLToPath(new URL("../../../.claude/skills", import.meta.url)));

export type Role = "lead" | "gameplay-programmer" | "judge" | "contract-writer";

export interface AgentProfile {
  role: Role;
  model: string;
  prompt: string;
  skills: string[];
  missingSkills: string[];
}

export function parseFrontMatter(text: string): { meta: Record<string, string | string[]>; body: string } {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string | string[]> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const v = kv[2].trim();
    meta[kv[1]] = v.startsWith("[") ? v.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean) : v;
  }
  return { meta, body: m[2] };
}

export function loadAgent(role: Role, dirs = { agents: AGENTS_DIR, skills: SKILLS_DIR }): AgentProfile {
  const file = join(dirs.agents, role, "AGENT.md");
  const { meta, body } = parseFrontMatter(readFileSync(file, "utf8"));
  const wanted = Array.isArray(meta.skills) ? meta.skills : [];
  const skills: string[] = [];
  const missingSkills: string[] = [];
  let prompt = body.trim();
  for (const s of wanted) {
    const f = join(dirs.skills, s, "SKILL.md");
    if (existsSync(f)) {
      skills.push(s);
      prompt += `\n\n<skill name="${s}">\n${parseFrontMatter(readFileSync(f, "utf8")).body.trim()}\n</skill>`;
    } else missingSkills.push(s);
  }
  return { role, model: String(meta.model ?? ""), prompt, skills, missingSkills };
}
