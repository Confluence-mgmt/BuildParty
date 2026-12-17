# Cookies

> **DRAFT, needs lawyer review. Not legal advice.**

BuildParty uses **only essential cookies and browser storage**: the ones it
needs to sign you in, keep you safe and remember your seat in a party. No
advertising cookies, no analytics cookies, no tracking across sites.

| Name | Kind | What it does | How long |
|---|---|---|---|
| `bp_session` | cookie (httpOnly, Secure, SameSite=Lax) | keeps you signed in to your account | 30 days, or until you sign out |
| `bp_oauth` | cookie (httpOnly) | only while you sign in with Discord: protects the sign-in round trip | 10 minutes |
| `bp_viewer` | cookie (httpOnly, SameSite=Lax) | a random id set when you press Play on a gallery game, so a play is counted once per viewer per day (signed-in players are counted by account instead) | 400 days [lawyer: is this essential? see QUESTIONS Q21] |
| CSRF token | kept in the page's memory, sent as a header | stops other sites from acting as you | while the page is open |
| Party seats (`buildparty.seat.<party>`) | browser local storage | your guest seat in each party (member or host token), so you can come back | until you clear it |
| Device id | the game's own browser storage (IndexedDB) | tells your devices apart in a game world, so two friends with the same name don't mix up saves | until you clear it |
| Gallery content level (`buildparty.contentLevel`) | browser local storage | the content level you picked for browsing the gallery | until you clear it |
| Cookie notice (`buildparty.cookie-notice`) | browser local storage | remembers that you closed this notice | until you clear it |

Because these are needed to make BuildParty work, there is nothing to switch
off. If you block them, signing in and coming back to a party won't work.

If we ever add analytics or anything not essential, we will ask first.
