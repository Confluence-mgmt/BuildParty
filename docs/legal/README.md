# Legal pages (drafts)

**DRAFT, needs lawyer review. Not legal advice.** Written by the build team
(T-42) so Mike has something concrete to take to a lawyer before launch.

These files are the source of the pages at `/legal/...` in the web app
(`app/web/legal/`). Edit the Markdown here and the site follows on the next
build.

| File | Page | What it is |
|---|---|---|
| `terms.md` | `/legal/terms` | Terms of Service |
| `privacy.md` | `/legal/privacy` | Privacy Policy |
| `../policy/content.md` | `/legal/content` | Content Policy (T-31's publish rules, used as is) |
| `ai-content.md` | `/legal/ai` | AI-generated content notice |
| `acceptable-use.md` | `/legal/acceptable-use` | Acceptable Use |
| `cookies.md` | `/legal/cookies` | Cookie notice (essential cookies only) |
| (generated) | `/legal/licenses` | Third-party licences, built by `tools/licenses/` |
| `QUESTIONS.md` | (not shown) | Every open question for the lawyer |

Placeholders in square brackets, like `[Company legal name]`, are for Mike
and the lawyer to fill in. The pages show them as they are, so nothing goes
live looking finished by accident.

Rules for anyone editing: plain language, short sentences, and never claim
compliance with a law (GDPR, COPPA, CCPA, DSA and so on). Whether and how we
comply is a question for the lawyer, listed in `QUESTIONS.md`.
