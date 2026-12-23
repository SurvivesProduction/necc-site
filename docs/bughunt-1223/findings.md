# Bug hunt 1223: neccbuilds.com static site

Scope swept: index.html, 404.html, estimate/index.html, css/style.css, js/*.js, sitemap.xml, robots.txt, CNAME, img/, .gitleaksignore. Fixtures/invented data only.
Existing tests before this work: none (`git ls-files | grep -i test` returned nothing). Every JS file passes `node --check`.
Mobile check: Playwright/Chromium at 320, 360, 390, 768, 1024 px on `/`, `/estimate/`, `/404.html`: no element past the viewport and scrollWidth equals width (proven; the page has `overflow-x:hidden`, so I measured element rectangles, not just scrollWidth).
Asset check (script): every local href/src/srcset exists, every `<img width/height>` matches the file, og.jpg is 1200x630.

| # | Sev | File:line | Finding | Proof | Fix / status |
|---|-----|-----------|---------|-------|--------------|
| 1 | High | index.html, 404.html, estimate/index.html (head) | No Content-Security-Policy. GitHub Pages sends none, so a meta tag is the only way. | `curl -D-` on neccbuilds.com shows `server: GitHub.com` and no CSP header; no meta in repo. | FIXED (the CSP commit). Test tests/test_static_site.py::Csp (fails before) and tests/csp_browser.test.js (2 FAIL before; no violations on 3 pages; fake Apps Script POST still reaches "thanks"). |
| 2 | Med | sitemap.xml:4, estimate/index.html:8,16 | Sitemap and canonical/og:url list `/estimate`, which 301-redirects to `/estimate/`. | `curl -I https://neccbuilds.com/estimate` gave `301 location: /estimate/`. | FIXED (sitemap commit). Test SitemapCanonical (fails before). |
| 3 | Med | estimate/index.html:58-142 | Text inputs name/phone/email/signature (and address error) are not linked to their `.field-error` paragraph; screen readers do not hear the error. Only consent was linked. | Static parse; JS sets aria-invalid but the message was unreachable. | FIXED (aria commit). Test FormA11y (fails before). |
| 4 | Low | 404.html:3 | 404 page had no favicon link. | grep. | FIXED (the CSP commit), test Assets.test_404_has_favicon. |
| 5 | Med | js/estimate.js:348-364 | The "saved for later" payload (name, address, phone) sits in localStorage until a resend succeeds; one slot, so a second failed submit silently replaces the first. Also on a shared computer it persists. | Code read only. Unverified, check first. | LEFT FOR OWNER: X5A (form script). Default: keep, but add expiry and say so in privacy text (W3-NECC-PRIVACY). |
| 6 | Low | js/estimate.js:368-392 | mailto fallback body can pass ~2,000 chars when notes are long (notes max 2000, URL-encoded), which some mail clients truncate. | Code read only. Unverified, check first. | LEFT FOR OWNER: X5A. |
| 7 | Low | js/estimate.js:263-269 | `.invalid`/aria-invalid is set only on the first checkbox/radio of a group, not the fieldset. | Code read. | LEFT FOR OWNER: X5A. |
| 8 | Med | CSP vs js/config.js:2 | If the Apps Script endpoint host ever changes from script.google.com, the new CSP `connect-src` blocks the form. Test `test_external_hosts_used_are_allowed` reads config.js and fails if so. | Test. | Note for X5A: update the meta CSP in estimate/index.html with any new host. |
| 9 | Info | live site | Live index.html is 14,492 bytes; this branch's is 14,053. Live may be newer or older than cloud/base-1221. | curl content-length vs wc -c. | Unverified, check first which commit is deployed. |
| 10 | Low | img/work/*-800.jpg | bathroom-*-800 and shed-red-*-800 are byte-identical copies, unused (no srcset); colonial-blue-siding-after-800 (54,707 B) is larger than its 828w original (47,686 B). | `ls -la`, PIL dims. | Not fixed (cosmetic, ~300 KB repo weight). Delete is Noah's call. |
| 11 | Low | css/style.css:111,170 | `.placeholder-flag`, `.sig-note` selectors are unused. | grep. | Not fixed. |
| 12 | Low | index.html JSON-LD | No `image`/`logo`/`openingHours` in schema; no twitter:title/description. | Read. | Not fixed (enhancement). |
| 13 | Low | js/financing.js | Button hidden by design while URL is the `.invalid` stand-in. Behaves correctly. | Read. | none |

Not covered: real-device mobile, Lighthouse, live form submit to the real Apps Script (never run; fake only), privacy/ folder (does not exist in this branch).
