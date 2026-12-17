// T-42: the legal pages. Their text lives in docs/legal/ (and T-31's
// docs/policy/content.md) so the lawyer edits Markdown, not code.
import terms from "../../../docs/legal/terms.md?raw";
import privacy from "../../../docs/legal/privacy.md?raw";
import content from "../../../docs/policy/content.md?raw";
import ai from "../../../docs/legal/ai-content.md?raw";
import acceptableUse from "../../../docs/legal/acceptable-use.md?raw";
import cookies from "../../../docs/legal/cookies.md?raw";

export interface LegalPageDef {
  slug: string;
  title: string;
  /** Short name for the footer. */
  short: string;
  text: string;
}

export const LEGAL_PAGES: LegalPageDef[] = [
  { slug: "terms", title: "Terms of Service", short: "Terms", text: terms },
  { slug: "privacy", title: "Privacy Policy", short: "Privacy", text: privacy },
  { slug: "content", title: "Content Policy", short: "Content Policy", text: content },
  { slug: "ai", title: "AI-generated content notice", short: "AI content", text: ai },
  { slug: "acceptable-use", title: "Acceptable Use", short: "Acceptable Use", text: acceptableUse },
  { slug: "cookies", title: "Cookies", short: "Cookies", text: cookies },
];

export const legalPage = (slug: string) => LEGAL_PAGES.find((p) => p.slug === slug);
