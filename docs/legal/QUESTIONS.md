# Open questions for the lawyer

**DRAFT, needs lawyer review. Not legal advice.** Every point where the draft
pages in `docs/legal/` guess, leave a placeholder, or touch a rule we have not
checked. Answer in place or mark the page to change.

## Company and basics

- **Q1.** Which entity operates BuildParty, its address and contact email (all pages
  say `[Company legal name]`).
- **Q2.** Governing law, courts or arbitration, and consumer carve-outs (Terms 13).
- **Q3.** Liability cap amount and wording, warranty disclaimer (Terms 12).
- **Q4.** Minimum age, and what happens if we learn a younger child signed up.
  Parties are friend groups and some players may be teenagers: does that
  pull in children's privacy rules (for example COPPA in the US, the UK
  Age Appropriate Design Code, GDPR Article 8)? Do we need age checks or
  parental consent? (Terms 1, Privacy "Children")
- **Q5.** Do these terms work as a click-through? Today the passkey sign-up shows
  "By saving your stuff you agree to the Terms and Privacy Policy" with
  links. Guests never sign up: are they bound, and how?
- **Q6.** How do we notify changes, and is "keep using it" acceptance enough
  (Terms 10)?

## Content and IP

- **Q7.** Licence grant from users to us (Terms 4): scope, whether it survives
  deletion for backups, and moderation records.
- **Q8.** Remix licence (Terms 5): publishing publicly lets others remix. Is that
  grant clear enough? Should publishers pick a licence (for example CC BY)?
  What about credits after the original is deleted?
- **Q9.** Ownership of AI output: what can we honestly say about copyright in
  AI-made code and art, per region (Terms 6, AI notice)?
- **Q10.** Group ownership: a game made by several friends. Who owns it, who can
  publish, delete or sell it? Today the host controls publishing.
- **Q11.** Kit and template licences (MIT, CC-BY-4.0): every exported game carries
  the kit's `LICENSE` and Godot's licence and notices. Is that enough
  attribution for games sold on Steam?
- **Q12.** Generated image licences: OpenAI images and FLUX.1 [schnell] on fal.ai
  (Apache-2.0) are recorded per asset. Confirm commercial use and any
  labelling duty.
- **Q13.** Notice-and-takedown process for copyright claims (DMCA agent in the US,
  EU DSA notice and action). Do we need a registered agent and a
  published process?

## Privacy

- **Q14.** Lawful basis per data type, and whether we need a separate data
  processing agreement with each processor (Anthropic, OpenAI or fal,
  Fly.io, Cloudflare R2, Edgegap, Sentry, Discord).
- **Q15.** Do model providers train on our API traffic, and how long do they keep
  it? Confirm per provider and contract tier before we say "no training".
- **Q16.** International transfers: where each processor stores data.
- **Q17.** Retention periods: every `[retention to decide]` in the Privacy table,
  plus logs (draft says 30 days), backups and moderation records.
- **Q18.** Account deletion: self-service is not built yet. What must it delete,
  and what may we keep (moderation, audit log, remix credits)?
- **Q19.** Players' chats with their buddy are stored and sent to Claude. Do we need
  extra notice inside the chat itself?
- **Q20.** Screenshots from call-outs and playtests may show other players' names.
  Any issue?

## Cookies and storage

- **Q21.** We use only first-party cookies and local storage: `bp_session`
  (sign-in, 30 days), `bp_oauth` (Discord sign-in, 10 minutes), `bp_device`
  (one seat per device, 400 days), `bp_viewer` (a random id that counts
  gallery plays once per viewer per day and limits reports, 400 days),
  `bp_level` (a guest's gallery content level, browser session),
  plus local storage for party seats, the device id and the cookie notice.
  Confirm no consent banner is required in the EU and UK for these, and in
  particular whether `bp_viewer` counts as strictly necessary or should be
  dropped (count by account and address only) or shortened.

## Platform rules

- **Q22.** Content Policy and moderation: is the report threshold (3 reporters
  auto-hide) and admin queue enough for the EU DSA or UK Online Safety Act
  for a service of our size? Do we need statements of reasons, appeals or
  transparency reports?
- **Q23.** Steam: AI content disclosure duty when groups publish there, and who is the
  developer of record.
- **Q24.** Roblox: groups publish with their own Roblox account under Roblox's terms.
  Anything we must say or forbid?

## Third-party licences (from tools/licenses)

- **Q25.** **sharp / libvips (LGPL-3.0-or-later).** Used on the server only, as an
  unmodified dynamically linked library, to trim and resize images. We list
  it on the licence page. Do we also need to ship the LGPL text and a
  source offer, given we never distribute it (it runs on our servers)?
- **Q26.** **Claude Agent SDK** is under Anthropic's commercial terms, not an open
  licence. Confirm our use (server-side harness) is covered by our API
  agreement.
- **Q27.** **Roblox toolchain** (Rojo, Lune, Selene, StyLua: MPL-2.0; luau-lsp: MIT)
  is run as build tools and not shipped in games. Confirm no MPL duties
  reach the games it builds.
- **Q28.** Allowed licence list in `tools/licenses/policy.json` (MIT, ISC,
  Apache-2.0, BSD, 0BSD, Unlicense, BlueOak, CC0, CC-BY-4.0, Python-2.0,
  Zlib). Anything to add or remove?

## Payments (later)

- **Q29.** When the host pays for AI work: consumer refund rights, tax, and whether
  "host pays, friends build free" needs anything in the Terms.
