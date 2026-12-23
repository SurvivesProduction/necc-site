# Estimate form spam protection: site side contract

Audience: crew X5B (Apps Script side). This file is the contract. The front end
(`js/estimate.js`, `js/config.js`) sends the fields below in one JSON body,
POSTed as `text/plain;charset=utf-8` to the web-app URL (unchanged from today).

Status of every claim: the existing fields were read from `js/estimate.js` on
base `cloud/base-1221`; the new fields below are what this change adds.
Nothing here has been run against a real Apps Script deployment (unverified,
check first).

## Fields the server must expect

Existing, unchanged: `submission_id, name, property_address, phone, email,
needs[], notes, insurance, budget, best_time, source, card_code, consent,
consent_text, signature_name, user_agent`.

Spam related:

| Field | Type | Meaning | Server rule |
|---|---|---|---|
| `company_website` | string | Honeypot. Hidden input (CSS-offscreen, `aria-hidden`, `tabindex=-1`, `autocomplete=off`). Humans leave it `""`. | Non-empty (after trim) = spam. Do NOT write a row or send a notification. Return `{ok:true}` so the bot learns nothing. |
| `elapsed_ms` | integer | Milliseconds from page load to the Send press that produced this request. Client clock, so spoofable. | `< 2500` = suspicious, not proof (autofill + one tap can be fast). Recommended: accept but tag the row `FAST`; do not drop. Missing, non-numeric or negative = tag `NO_TIMING`. |
| `turnstile_state` | string | One of `off`, `ok`, `unavailable`. | See Turnstile below. |
| `turnstile_token` | string | Cloudflare Turnstile response token, `""` unless state is `ok`. | Verify only when the server has Turnstile switched on. |

The honeypot-filled case almost never reaches the server from a browser: the
client itself shows the "thanks" screen and does not send. Direct POSTs (bots
that skip the page) still can, so the server check stays.

## Responses the client understands (unchanged)

- `{ok:true}`: success screen. Use this for honeypot spam as well.
- `{ok:false, code:"VALIDATION", error:"..."}`: shown under the form.
- Anything else, non-2xx or timeout: backend failure; the client retries once,
  stores the payload in localStorage and shows the call/email fallback.

Never return a distinct error for spam. A bot that sees `ok:false` adapts.

## Turnstile (optional, OFF by default)

Front-end flag in `js/config.js`:

```js
window.NECC_TURNSTILE = { enabled: false, sitekey: "" };
```

When `enabled` is false (the shipped state) nothing is loaded and
`turnstile_state` is `off`, `turnstile_token` is `""`.

When `enabled` is true and `sitekey` set, the page loads
`https://challenges.cloudflare.com/turnstile/v0/api.js` (explicit render) and
Send is held until a token exists. If the script cannot load (blocked, offline)
the client does NOT lock the customer out: it sends with
`turnstile_state: "unavailable"` and an empty token.

Server rules once Turnstile is on:
1. Dedupe on `submission_id` FIRST. The client resends stored payloads on the
   next visit, and Turnstile tokens are single use and expire after 300 s, so a
   resent payload carries `turnstile_token: ""` and `turnstile_state` as saved.
   An already stored id is answered `{ok:true}` without re-verifying.
   A resend therefore can arrive as `turnstile_state: "ok"` with an empty token: after the dedupe check, treat that as `NO_CHALLENGE`, not as spam.
2. `ok` + token: POST to Cloudflare siteverify with the secret (kept in Script
   Properties, never in this repo). `success:false` = treat as spam (fake
   `{ok:true}`, no row).
3. `unavailable`: accept, tag the row `NO_CHALLENGE`.
4. `off` while the server expects Turnstile: accept, tag `NO_CHALLENGE`
   (a bot posting directly can claim `off`; combine with the honeypot and
   timing tags, or decide to reject, see decisions below).

## Hosting / CSP

The site has no CSP header or meta tag in this repo (grep of the tree found
none; headers may be set at Cloudflare, unverified, check first). No inline JS
is added. To turn Turnstile on under a CSP, allow `script-src` and `frame-src`
for `https://challenges.cloudflare.com`.

## Client-side validation (advisory only)

Messages are shown inline before sending: name, address, phone (10 digits),
email shape, needs, time, consent, signature, plus new ones: name/signature
must contain a letter and no web address; notes may not hold 3 or more web
links. The server must re-validate; the client is a courtesy, not a gate.

## Decisions for Noah (recommended default first)

1. Fast submit (`elapsed_ms < 2500`): tag, don't drop. The client also asks a
   human to press Send a second time once.
2. Honeypot: fake success, no row.
3. Turnstile stays off until a sitekey and the server secret both exist.
