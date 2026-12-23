# Privacy page notes (`/privacy/`)

**This is not legal advice.** The page is plain-language text checked against the site code, written for a lawyer to review before it goes live. Nothing here says the page satisfies any law.

Branch `crew/necc-privacy-final-1223`, started from `cloud/base-1221`. Every repo claim below was checked by running a command in this session, or is marked "unverified, check first".

## What was checked (and how)
- Draft PR #4 (`privacy-page`, one commit `02519e8`) was read with `git show origin/privacy-page:privacy/index.html`. This branch has no `privacy/` folder at its start, so the page was rewritten from the code, not copied.
- Form fields, validation, network call, local storage: read from `js/estimate.js` (the `payload` object, `validate()`, `attempt()`, `savePending()`), `js/config.js`, `estimate/index.html`.
- `grep` over `js/*.js`: one `fetch(` call (to the `NECC_ENDPOINT` host), no `document.cookie`, no `sessionStorage`; `localStorage` only for key `necc_pending_submission`.
- Third parties: Google Fonts links and the Cloudflare Web Analytics beacon appear in `index.html`, `estimate/index.html` (and the beacon in `404.html`).
- CSP and no-inline-JS rules live on `origin/main` (PR #9), not on `cloud/base-1221`. The page copies the main policy string exactly; the test pins it.

## Verified facts the page states
| Statement | Source |
|---|---|
| Fields collected: name, property address, phone (required); email, notes, budget, insurance box (optional); needs, best time, consent box and its wording, typed signature | `estimate.js` payload + `validate()` |
| Also sent: user agent, ms on page, random reference id, source label, card code from link, hidden spam field | `estimate.js` payload |
| Posted to a Google Apps Script address (script.google.com) | `config.js` `NECC_ENDPOINT`, `estimate.js` `attempt()` |
| Failure fallback: mailto to estimates@neccbuilds.com in the visitor's own mail app; copy kept in browser local storage and resent next load; removed on success | `estimate.js` |
| Our code sets no cookies | grep, above |
| Google Fonts and Cloudflare Web Analytics load on the pages named | page sources |
| Phone and info@ email | footer on every page |

## UNVERIFIED, check first (left OUT of the page)
1. Where the backend puts the data (a Google Sheet?), who can open it, and who gets the notification email. The Apps Script source is not in this repo. The draft PR said "stored in a Google Sheet" and "notification email goes through Google email": unverified, check first.
2. That Survives Production sees the data. The footer says it builds and manages the site; whether it can read submissions is unverified, check first.
3. "We never sell, rent or share your information" (draft PR). That is a business promise, not something the code shows: unverified, check first.
4. "We use it only to call or text you" and "we don't market other things to you": unverified, check first.
5. How long data is kept, and how a deletion request is handled: unverified, check first.
6. How postcard addresses were chosen ("public property records kept by your town", owner and building details). Nothing in this repo shows it: unverified, check first. This is probably the item people care most about; get the true source and process written down.
7. Whether stop requests are logged, honored in every channel (calls, texts, mail), and how fast: unverified, check first. The page only gives the phone and email to ask.
8. What Cloudflare Web Analytics records and whether it is cookieless. PR #7's title says "cookieless" but that is not checked: unverified, check first. The page only says it counts visits. Same for what Google sees when fonts load.
9. Whether SMS goes out from a business texting service, and its own data handling: unverified, check first.
10. Whether anyone under 18 uses the form, and any state-specific notices (CT): unverified, check first.

## Findings that need Noah's attention
- **Consent box vs wording.** The box text says "I understand this is not required to get an estimate", but `validate()` blocks sending unless the box is checked (`check('consent', !f.consent.checked, ...)`, error "Please check the box so we can call you back."). The page does NOT repeat "not required". Either the code or the wording is wrong; a lawyer should see this first.
- The draft PR's "not required to get an estimate" line and its postcard/records paragraph are not carried over, for the reasons above.

## Not done here (outside the folders this task owns)
- Footer links to `/privacy/` on `index.html`, `estimate/index.html`, `404.html`, and a link beside the consent checkbox.
- `sitemap.xml` entry.
- CSS: the page uses classes `prose`, `updated`, `foot-links`. `prose` and `updated` are only in the draft PR's `css/style.css` (+5 lines); without them the page renders but unstyled for those blocks.
- The Cloudflare beacon is NOT on the privacy page. Adding it would put another copy of the beacon token in a new file, and `.gitleaksignore` lists fingerprints per file (unverified whether gitleaks would flag it: check first).
- The page loads `/js/year.js`, which exists on main (PR #9) but not on `cloud/base-1221`.

## Tests
`python3 -m unittest discover -s tests/privacy -v` (stdlib only, no browser, no network). Covers: exact CSP meta, referrer meta, no inline script/handlers/`javascript:` URLs, local scripts only, negative controls; every field in the form's payload is covered by the page (adding a field fails the test); required/optional matches validation; endpoint host, fallback email and storage key match the code; consent wording quote matches the form; a list of unverified claim terms must not appear.

## Questions for a lawyer
1. Does the form need an express written consent disclosure for calls and texts (autodialed or prerecorded, marketing vs informational) beyond the one sentence now beside the box? What must it say?
2. The box is required in code but the wording says it is not required. Which is acceptable, and what is the fix?
3. Does CT or federal law require a privacy notice here, and what must it contain given we collect names, addresses, phone and optional budget/insurance info?
4. Mailings to homeowners chosen from public records: any disclosure or opt-out duty, and where must it appear (page, postcard)? Do-not-call/text rules for numbers collected this way?
5. Do the signature box and recorded consent text make a valid e-signature record? How long should they be kept?
6. Retention period, deletion requests, and breach notice duties for the data.
7. Do Cloudflare Web Analytics and Google Fonts change what we must disclose?
8. Insurance-claim question: any special handling?
9. Must the page name the legal entity and mailing address?
