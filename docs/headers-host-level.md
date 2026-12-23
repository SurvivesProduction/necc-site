# Security headers: meta vs host level

Site: static files, GitHub Pages (CNAME present). Several hosting facts are unverified (marked below); confirm before relying on them.

## Done in files (this repo)
- Content-Security-Policy via `<meta http-equiv>` on all 3 pages (from PR #8), with no `'unsafe-inline'` for scripts and no script hash. The one inline script now lives in `js/year.js`. JSON-LD (`application/ld+json`) is a data block, not executed.
- `<meta name="referrer" content="strict-origin-when-cross-origin">` on all pages.
- All links are https; external or `target="_blank"` links carry `rel="noopener"`.
- `tests/headers/check_headers.py` enforces the above (`--selftest` is the negative control).

## Remaining weakness in the meta CSP
- `style-src 'unsafe-inline'` stays: there are `style="..."` attributes in the HTML. Removing them is a separate cleanup.

## Cannot be set by meta (host level only)
| Header | Why meta cannot do it |
|---|---|
| `frame-ancestors` (CSP) | ignored in meta CSP |
| `report-uri` / `report-to`, `sandbox` | ignored in meta CSP |
| `X-Content-Type-Options: nosniff` | header only |
| `X-Frame-Options` | header only (frame-ancestors replaces it) |
| `Strict-Transport-Security` | header only |
| `Permissions-Policy` | header only; no meta form is supported by browsers, so none is added (an unsupported meta would be a false assurance) |
| TLS 1.2 minimum | server/CDN TLS setting |

## What GitHub Pages can do
- Custom response headers: unverified, but believed NOT supported by Pages itself. Check first.
- HTTPS enforcement ("Enforce HTTPS" in repo Pages settings) gives a redirect; Pages serves HSTS: unverified, check the live response headers with `curl -sI https://neccbuilds.com/`.
- TLS minimum on Pages: not configurable by the site owner (unverified).
- The pages load `static.cloudflareinsights.com`, which suggests the domain is proxied through Cloudflare (unverified). If so, headers (HSTS, nosniff, frame-ancestors/X-Frame-Options, Permissions-Policy) can be added via Cloudflare Transform Rules / Response Header Modification, and minimum TLS under SSL/TLS > Edge Certificates. Needs Noah's Cloudflare access; not done here.

## Recommended default
Put the domain behind Cloudflare (if not already) and set: HSTS, nosniff, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, min TLS 1.2. Then re-check with `curl -sI`.
