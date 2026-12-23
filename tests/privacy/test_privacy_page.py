#!/usr/bin/env python3
"""Stdlib-only tests for /privacy/ (privacy/index.html). Run: python3 -m unittest discover -s tests/privacy -v

No network, no browser. Checks (1) the CSP meta + no-inline-JS rules the site already has, and
(2) that what the page says matches what js/estimate.js and js/config.js actually do.
"""
import pathlib
import re
import unittest
from html.parser import HTMLParser

ROOT = pathlib.Path(__file__).resolve().parents[2]
PAGE = ROOT / "privacy" / "index.html"

# Same policy string as index.html, estimate/index.html and 404.html on main (verified by reading them).
EXPECTED_CSP = ("default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; "
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
                "img-src 'self' data:; connect-src 'self' https://script.google.com https://script.googleusercontent.com "
                "https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; form-action 'self'")
EXPECTED_REFERRER = "strict-origin-when-cross-origin"
DATA_TYPES = {"application/ld+json", "application/json", "importmap"}
URL_ATTRS = ("href", "src", "action", "data", "poster")


class Scan(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.csp, self.referrer = [], []
        self.problems = []
        self.scripts = []        # (attrs, inline_text)
        self.forms = 0
        self.text = []
        self._script = None
        self._skip = 0

    def err(self, m):
        self.problems.append("line %d: %s" % (self.getpos()[0], m))

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        if tag == "meta":
            if a.get("http-equiv", "").lower() == "content-security-policy":
                self.csp.append(a.get("content", ""))
            if a.get("name", "").lower() == "referrer":
                self.referrer.append(a.get("content", ""))
        if tag == "form":
            self.forms += 1
        for k in a:
            if k.startswith("on"):
                self.err("inline event handler %s=" % k)
        for k in URL_ATTRS:
            v = a.get(k, "").strip().lower()
            if v.startswith("http://"):
                self.err("http:// in %s=" % k)
            if v.startswith("javascript:"):
                self.err("javascript: URL in %s=" % k)
        if tag == "a":
            href = a.get("href", "").strip().lower()
            ext = href.startswith(("http://", "https://", "//"))
            if (ext or a.get("target", "").lower() == "_blank") and "noopener" not in a.get("rel", "").lower().split():
                self.err("external/_blank link without rel=noopener")
        if tag == "script":
            self._script = a
            self._buf = ""
        if tag in ("script", "style"):
            self._skip += 1

    def handle_data(self, d):
        if self._script is not None:
            self._buf += d
        elif not self._skip:
            self.text.append(d)

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self._skip -= 1
        if tag == "script" and self._script is not None:
            self.scripts.append((self._script, self._buf))
            self._script = None


def scan(html):
    s = Scan()
    s.feed(html)
    return s


def rules(html):
    """Every rule the page must meet; returns a list of problem strings (empty = pass)."""
    s = scan(html)
    out = list(s.problems)
    if len(s.csp) != 1:
        out.append("expected exactly one CSP meta, found %d" % len(s.csp))
    else:
        pol = {}
        for part in s.csp[0].split(";"):
            bits = part.split()
            if bits:
                pol[bits[0]] = bits[1:]
        script_src = pol.get("script-src", pol.get("default-src", []))
        for bad in ("'unsafe-inline'", "'unsafe-eval'", "*", "data:", "http:"):
            if bad in script_src:
                out.append("script-src allows %s" % bad)
        if any(x.startswith("'sha") or x.startswith("'nonce") for x in script_src):
            out.append("script-src has a hash/nonce (site rule: no inline script at all)")
        if pol.get("default-src") != ["'self'"]:
            out.append("default-src must be 'self'")
        if pol.get("object-src") != ["'none'"]:
            out.append("object-src must be 'none'")
        if pol.get("base-uri") != ["'self'"]:
            out.append("base-uri must be 'self'")
        if pol.get("form-action") != ["'self'"]:
            out.append("form-action must be 'self'")
    if s.referrer != [EXPECTED_REFERRER]:
        out.append("referrer meta must be exactly one %r, found %r" % (EXPECTED_REFERRER, s.referrer))
    for attrs, body in s.scripts:
        if body.strip() and attrs.get("type", "").lower() not in DATA_TYPES:
            out.append("inline script")
        if not body.strip() and not attrs.get("src"):
            out.append("script with neither src nor data")
    return out


def text_of(html):
    return re.sub(r"\s+", " ", " ".join(scan(html).text)).strip()


def payload_keys(js):
    m = re.search(r"var payload = \{(.*?)\n    \};", js, re.S)
    assert m, "payload literal not found in js/estimate.js (test needs updating)"
    return re.findall(r"^\s{6}(\w+):", m.group(1), re.M)


# Every key the form sends must be accounted for: a phrase the page must contain, or an explicit reason it needs none.
# If a new field is added to js/estimate.js this test fails until the page and this table are updated.
PAYLOAD_PHRASES = {
    "submission_id": "random reference number",
    "name": "your name (required)",
    "property_address": "address of the property",
    "phone": "your phone number (required)",
    "email": "your email address (optional)",
    "needs": "kinds of work you need",
    "notes": "notes box",
    "insurance": "insurance claim",
    "budget": "a budget",
    "best_time": "best time for a call",
    "source": "label for how you reached the form",
    "card_code": "code in the link",
    "consent": "may call or text you",
    "consent_text": "exact wording",
    "signature_name": "typed as your signature",
    "user_agent": "user agent",
    "company_website": "hidden field",
    "elapsed_ms": "milliseconds",
}

# Claims we could not verify from this repo. They must NOT appear on the page (listed in docs/privacy-page-notes.md).
UNVERIFIED_TERMS = [
    "never sell", "we do not sell", "don't sell", "sell your", "rent or share",
    "google sheet", "spreadsheet", "notification email", "stored in", "we store", "we keep", "retain", "retention",
    "delete your", "we delete", "days", "years",
    "public property records", "property records", "assessor", "town records", "owner",
    "mailings", "postcard", "stop mailing",
    "cookieless", "no cookies", "does not track", "do not track",
    "not required to get an estimate", "optional to agree", "we do not share", "we don't share",
    "gdpr", "ccpa", "tcpa", "compliant", "secure", "encrypt",
]


def unverified_hits(text):
    t = text.lower()
    return [x for x in UNVERIFIED_TERMS if x in t]


class PageRules(unittest.TestCase):
    def setUp(self):
        self.html = PAGE.read_text(encoding="utf-8")

    def test_page_exists_and_is_html5(self):
        self.assertTrue(self.html.lstrip().lower().startswith("<!doctype html>"))

    def test_csp_and_no_inline_js(self):
        self.assertEqual(rules(self.html), [])

    def test_csp_is_exactly_the_site_policy(self):
        self.assertEqual(scan(self.html).csp, [EXPECTED_CSP])

    def test_csp_matches_sibling_pages_when_present(self):
        seen = 0
        for sib in ("index.html", "estimate/index.html", "404.html"):
            sc = scan((ROOT / sib).read_text(encoding="utf-8"))
            if sc.csp:
                seen += 1
                self.assertEqual(sc.csp, [EXPECTED_CSP], sib)
        if not seen:
            self.skipTest("sibling pages have no CSP meta on this branch (it lives on main); page checked against the pinned policy instead")

    def test_page_has_no_form_and_no_inline_scripts_at_all(self):
        s = scan(self.html)
        self.assertEqual(s.forms, 0)
        self.assertTrue(all(a.get("src") for a, _ in s.scripts))

    def test_only_local_scripts(self):
        for attrs, _ in scan(self.html).scripts:
            self.assertTrue(attrs["src"].startswith("/js/"), attrs["src"])

    def test_script_files_referenced_exist_or_are_on_main(self):
        # /js/year.js exists on main (PR #9) but not on cloud/base-1221; the page needs it for the footer year only.
        for attrs, _ in scan(self.html).scripts:
            f = ROOT / attrs["src"].lstrip("/")
            if not f.exists():
                self.assertEqual(attrs["src"], "/js/year.js")

    # --- negative controls: the rule checker must fail on bad pages -------------------------------------------------
    def test_negative_controls(self):
        good = self.html
        cases = {
            "inline script": good.replace("</body>", "<script>alert(1)</script></body>"),
            "inline handler": good.replace("<body>", '<body onload="x()">'),
            "javascript url": good.replace('href="/privacy/"', 'href="javascript:x()"'),
            "unsafe-inline script": good.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
            "missing csp": re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', "", good),
            "missing referrer": re.sub(r'<meta name="referrer"[^>]*>', "", good),
            "blank link no noopener": good.replace('target="_blank" rel="noopener"', 'target="_blank"'),
            "http link": good.replace("https://survivesproduction.com", "http://survivesproduction.com"),
        }
        for name, bad in cases.items():
            self.assertNotEqual(bad, good, "control %r did not change the page" % name)
            self.assertTrue(rules(bad), "control %r was not caught" % name)


class PageMatchesCode(unittest.TestCase):
    def setUp(self):
        self.text = text_of(PAGE.read_text(encoding="utf-8")).lower()
        self.js = (ROOT / "js" / "estimate.js").read_text(encoding="utf-8")
        self.cfg = (ROOT / "js" / "config.js").read_text(encoding="utf-8")

    def test_every_payload_field_is_covered(self):
        keys = payload_keys(self.js)
        self.assertGreater(len(keys), 10)
        missing = [k for k in keys if k not in PAYLOAD_PHRASES]
        self.assertEqual(missing, [], "form sends fields the privacy page does not cover: %s" % missing)
        for k in keys:
            self.assertIn(PAYLOAD_PHRASES[k].lower(), self.text, "page does not mention %s" % k)

    def test_phrase_table_has_no_stale_fields(self):
        self.assertEqual(sorted(set(PAYLOAD_PHRASES) - set(payload_keys(self.js))), [])

    def test_required_vs_optional_matches_validation(self):
        # name, address, phone, needs, time, consent, signature are validated as required; email is optional.
        for key in ("name", "address", "phone", "needs", "time", "consent", "signature"):
            self.assertIn("check('%s'" % key, self.js)
        self.assertIn("check('email', em &&", self.js)
        for phrase in ("your name (required)", "address of the property that needs work (required)", "phone number (required)", "email address (optional)"):
            self.assertIn(phrase, self.text)

    def test_endpoint_host_is_named(self):
        m = re.search(r'NECC_ENDPOINT\s*=\s*"https://([^/"]+)/', self.cfg)
        self.assertTrue(m)
        self.assertIn(m.group(1), self.text)
        self.assertEqual(self.js.count("fetch("), 1, "a second network call was added: update the page")

    def test_fallback_email_and_local_storage_key_match_code(self):
        fb = re.search(r"FALLBACK_TO = '([^']+)'", self.js).group(1)
        key = re.search(r"PENDING_KEY = '([^']+)'", self.js).group(1)
        self.assertIn(fb, self.text)
        self.assertIn(key, self.text)

    def test_no_cookies_claim_is_true_of_our_code(self):
        for f in (ROOT / "js").glob("*.js"):
            self.assertNotIn("document.cookie", f.read_text(encoding="utf-8"), f.name)
        for f in (ROOT / "js").glob("*.js"):
            self.assertNotIn("sessionStorage", f.read_text(encoding="utf-8"), f.name)

    def test_consent_wording_quoted_matches_the_form(self):
        form = (ROOT / "estimate" / "index.html").read_text(encoding="utf-8")
        m = re.search(r'<span id="consent-text">(.*?)</span>', form, re.S)
        first = re.split(r"(?<=\.)\s", m.group(1).strip())[0]   # first sentence only; the page quotes just that
        self.assertIn(first.lower(), self.text)

    def test_third_party_claims_match_pages(self):
        for rel in ("index.html", "estimate/index.html"):
            h = (ROOT / rel).read_text(encoding="utf-8")
            self.assertIn("static.cloudflareinsights.com/beacon.min.js", h, rel)
            self.assertIn("fonts.googleapis.com", h, rel)

    def test_no_unverified_claims(self):
        self.assertEqual(unverified_hits(self.text), [], "page makes claims that are not verified from the repo")

    def test_unverified_checker_catches_a_claim(self):
        self.assertEqual(unverified_hits(text_of("<p>We NEVER SELL your data. It is stored in a Google Sheet.</p>")),
                         ["never sell", "sell your", "google sheet", "stored in"])
        self.assertEqual(unverified_hits(text_of("<p>We call you back.</p>")), [])


class Notes(unittest.TestCase):
    def test_notes_exist_and_say_not_legal_advice(self):
        t = (ROOT / "docs" / "privacy-page-notes.md").read_text(encoding="utf-8")
        self.assertIn("not legal advice", t.lower())
        self.assertIn("unverified, check first", t)
        self.assertIn("Questions for a lawyer", t)


if __name__ == "__main__":
    unittest.main()
