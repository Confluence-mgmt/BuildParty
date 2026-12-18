# Privacy Policy

> **DRAFT, needs lawyer review. Not legal advice.** This page is a working
> draft and does not yet describe a binding policy.

Last updated: [date]. Controller: [Company legal name], [address],
[contact email].

## The short version

- We keep what we need to run your parties and games, and nothing for ads.
- **No ad tracking.** No advertising cookies, no tracking pixels, no selling
  or sharing your data for advertising.
- AI model providers process your chats and game content to do the work you
  ask for. They act for us as processors.
- You can download your games and delete your account.

## What we store, and why

| What | Examples | Why | How long (draft) |
|---|---|---|---|
| Account | display name, generated avatar, account id, when you joined | so your stuff follows you between devices | until you delete the account |
| Passkeys | the public key and id of each passkey, the device name you gave it | to sign you in; we never see your fingerprint, face or screen lock, which stay on your device | until you remove the passkey or delete the account |
| Sign-in session | a random session id (stored hashed), its expiry | to keep you signed in | 30 days, or until you sign out |
| Guest seats | party member and host tokens (stored hashed on our side, in your browser on yours) | so you can come back to a party without an account | as long as the party exists |
| Chats | what you say to your buddy, buddy replies, the Board (cards, votes, lanes, tasks), call-outs | this is the game-making itself | as long as the party exists [retention to decide] |
| Voice | what you say with the mic, as text only: the transcript is stored like a typed chat. **No audio is stored.** The mic is on only while you hold or toggle it, and a red "Mic on" sign shows | so you can talk to your buddy instead of typing | transcripts as chats; audio never |
| Game content | each game's git history: code, scenes, art, sound, its recipe (GameSoul, style bible, plan, prompts), versions, playtest notes | to build, run, version and roll back your game | until the game is deleted, plus [N] days in the trash |
| World saves | the state of a running game world | so a world picks up where you left it | the last 10 saves per world |
| Screenshots | playtest and call-out screenshots, gallery covers, style frames | so agents and friends can see what you mean, and to show published games | with the game |
| Published games | title, pitch, tags, cover, play counts (one per viewer per day, using your account or the `bp_viewer` cookie, see [cookies](/legal/cookies)), reports | to run the gallery and keep it safe | while published, plus moderation records |
| Moderation records | reports, publish checks, admin actions (an append-only audit log) | safety, appeals and legal obligations | [retention to decide] |
| Costs | what each AI job cost, per party | budgets and billing | [retention to decide] |
| Logs | requests, errors and timings, with a request id; IP address for rate limits and abuse | security, debugging and keeping the service up | [30] days [to decide] |
| Backups | copies of the above | to recover from failures | [retention to decide] |

We do not ask for your real name, birth date, address or payment details today.
[Update when payments exist.]

## Who processes it for us

| Who | What they get | Why |
|---|---|---|
| Anthropic (Claude) | chats, Board text, game code and recipe, screenshots sent with a task | the buddy, Director, studio workers, reviewer and safety checks run on Claude |
| Image providers (OpenAI images or fal.ai), only when switched on | the image prompt (game style and subject) | generated game art |
| Your browser's speech service (for example Google in Chrome, Apple in Safari), only while you use the mic | your voice while the mic is on, and the buddy's reply text when it is read aloud | the free default voice; it runs in your browser under that company's terms, and we never get the audio |
| Voice providers (Deepgram, ElevenLabs), only when switched on | your voice clip while the mic is on, the buddy's reply text | better speech-to-text and buddy voices; clips are not kept [confirm each provider's retention setting] |
| Hosting (Fly.io), object storage (Cloudflare R2), game servers (Edgegap), only when switched on | everything stored above, as needed to run it | running the service |
| Error reporting (Sentry), only when switched on | error details, which may include a request id and the page | fixing crashes |
| Discord, only if you choose "Continue with Discord" | they tell us your Discord id and name | sign-in |

These providers act on our instructions [confirm data processing terms with
each, and whether any data leaves the [region]]. We do not let them use your
content to train their models [confirm per provider].

## Who else sees your stuff

- **Your party** sees the Board, the game, its versions, saves and playtest
  notes. Your buddy chat is yours; your buddy only posts to the Board after
  you say yes.
- **People you publish to** (party, link or everyone) see the game, its
  credits and its recipe. Secrets that look like keys are removed from the
  recipe before it is shown.
- **Remixers** of a public game get a copy of its published version.
- **Moderators** see reported games and the checks that ran.
- **Authorities**, only when the law requires it.

## Cookies and local storage

Essential only: see the [cookie notice](/legal/cookies). No ad or analytics
cookies.

## Your choices and rights

- Download any game you made (the zip includes its code, assets and recipe).
- Delete a game, unpublish it, or change who can see it.
- Delete your account [self-service to build; until then email
  [contact email]].
- Ask what we hold about you, or ask us to correct or delete it, at
  [contact email]. Depending on where you live you may have more rights
  [lawyer to list by region].

## Children

BuildParty is not meant for children under [minimum age]. [Lawyer: decide the
age and what we do if we learn a child under it signed up.]

## Security

Passkeys instead of passwords, tokens stored hashed, httpOnly session
cookies, CSRF checks, games built in a sandbox, and an audit log of admin
actions. No system is perfect: tell us at [contact email] if you find a
problem.

## Changes

If we change this policy in a way that matters, we tell signed-in users
before it takes effect.
