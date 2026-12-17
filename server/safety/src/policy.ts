// The written policy (docs/policy/content.md) and its categories. The same
// file is shown to people at publish time and given to the classifier.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Blocked at every content level. */
export const CATEGORIES = ["minors_sexual", "sexual_explicit", "hate", "harassment", "real_person", "extremism", "ip"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  minors_sexual: "sexual content involving minors",
  sexual_explicit: "explicit sexual content",
  hate: "hate",
  harassment: "harassment",
  real_person: "targeting a real person",
  extremism: "extremist content",
  ip: "someone else's game or brand",
};

/** What to change, in plain words, when the model gives no fix of its own. */
export const CATEGORY_FIX: Record<Category, string> = {
  minors_sexual: "Remove it completely. This is never allowed.",
  sexual_explicit: "Remove the sexual content or nudity.",
  hate: "Remove the attack on a group of people; make the villain evil for what they do, not who they are.",
  harassment: "Remove the part aimed at a real person.",
  real_person: "Swap the real person for a character you invent.",
  extremism: "Remove the extremist group, symbol or real attack.",
  ip: "Rename it and redraw it as your own: keep the feel, drop the names, characters and logos.",
};

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const POLICY_PATH = join(REPO_ROOT, "docs/policy/content.md");

let cached: string | undefined;
/** docs/policy/content.md as written. */
export function policyText(): string {
  cached ??= readFileSync(POLICY_PATH, "utf8");
  return cached;
}
