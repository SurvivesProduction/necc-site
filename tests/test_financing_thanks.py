"""Financing link ships ONLY on the thank-you screen after a successful send.
Run: <python with playwright> tests/test_financing_thanks.py [screenshot_dir]
Verdict = the last line: 'RESULT: N checks, M passed, F failed'. Needs playwright (no skip: a missing browser is a failure).
The form backend is faked inside the browser (no network); nothing is sent anywhere."""
import os, re, sys, threading, http.server
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
URL = "https://www.acornfinance.com/pre-qualify/?d=HH8ZW&utm_medium=web_pre_qual_link_copy_welcome"
WORDING = "Ask about financing for qualifying homeowners"
R = []
def ok(n, c, extra=""):
    R.append(bool(c)); print(("PASS " if c else "FAIL | ") + n + (("  [" + extra + "]") if (extra and not c) else ""))
def read(p): return open(os.path.join(ROOT, p), encoding="utf-8").read()

# ---- static checks -------------------------------------------------------
js = read("js/financing.js"); html = read("estimate/index.html")
ok("financing.js holds the exact link", ('window.NECC_FINANCING_URL = "%s";' % URL) in js)
ok("no .invalid stand-in is the active link", not re.search(r'NECC_FINANCING_URL = "[^"]*\.invalid', js))
th = re.search(r'<div class="thanks" id="thanks"[^>]*>(.*?)\n      </div>', html, re.S)
ok("the financing box sits inside the thank-you block", bool(th) and 'id="financing"' in th.group(1))
ok("no financing box outside the thank-you block", html.count('id="financing"') == 1 and bool(th) and 'id="financing"' in th.group(1))
a = re.search(r'<a[^>]*id="financing-link"[^>]*>(.*?)</a>', html, re.S)
ok("button wording is exactly the approved text", bool(a) and a.group(1).strip() == WORDING, a.group(1) if a else "no link")
ok("link opens a new tab with rel noopener noreferrer", bool(a) and 'target="_blank"' in a.group(0) and 'rel="noopener noreferrer"' in a.group(0))
ok("the link has no href in the HTML (set only from financing.js)", bool(a) and "href=" not in a.group(0))
ok("small text says it opens our financing partner's site", "This button opens our financing partner's site." in html)
foot = re.search(r'<a href="https://survivesproduction.com"([^>]*)>', html)
ok("target is consistent with the site's other external link (_blank)", bool(foot) and 'target="_blank"' in foot.group(1))
page_text = re.sub(r"<script.*?</script>|<!--.*?-->", "", html, flags=re.S)
ok("no 'Acorn' text on the page", not re.search("acorn", page_text, re.I))
csp = re.search(r'Content-Security-Policy" content="([^"]*)"', html)
ok("CSP present, and it has no navigate-to or financing origin to add (link clicks are not CSP-governed)", bool(csp) and "navigate-to" not in csp.group(1) and "acorn" not in csp.group(1).lower())
ok("consent box wording is untouched", 'Yes, Northeast Corner Construction may call or text me at the phone number above about this request. I understand this is not required to get an estimate.' in html and 'id="consent"' in html)

# ---- browser checks ---------------------------------------------------------
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    ok("playwright is importable", False)
    print("RESULT: %d checks, %d passed, %d failed" % (len(R), R.count(True), R.count(False))); sys.exit(1)

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), lambda *a, **k: Q(*a, directory=ROOT, **k))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/estimate/" % srv.server_address[1]

def fill(pg):
    pg.fill("#name", "Test Person"); pg.fill("#address", "1 Test Street"); pg.fill("#phone", "(860) 555-0123")
    pg.check("input[name=needs][value=Siding]"); pg.check("input[name=best_time][value='Weekday morning']")
    pg.check("#consent"); pg.fill("#signature", "Test Person")

def shot(pg, name):
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name), full_page=True)

def vis(pg): return pg.is_visible("#financing") and pg.is_visible("#financing-link")

with sync_playwright() as p:
    b = p.chromium.launch()
    def fresh(handler):
        ctx = b.new_context(viewport={"width": 390, "height": 844}); pg = ctx.new_page()
        pg.route("**/*", lambda r: r.continue_() if r.request.url.startswith("http://127.0.0.1") or r.request.url.startswith("data:") else (handler(r) if "script.google.com" in r.request.url else r.abort()))
        pg.goto(BASE); pg.wait_for_selector("#estimate-form", state="visible")
        return ctx, pg
    # success path, with the reply held so the "while sending" state can be looked at
    held = []
    ctx, pg = fresh(lambda r: held.append(r))
    ok("hidden at load: financing box not visible", not pg.is_visible("#financing"))
    ok("hidden at load: link not visible", not pg.is_visible("#financing-link"))
    fill(pg); pg.click("#submit-btn"); pg.wait_for_function("document.getElementById('submit-btn').disabled")
    ok("hidden while sending", not vis(pg) and not pg.is_visible("#thanks"))
    shot(pg, "2-sending.png")
    for r in held: r.fulfill(status=200, content_type="application/json", body='{"ok":true}')
    pg.wait_for_selector("#thanks", state="visible", timeout=15000)
    ok("success screen shows the thank-you text", "got it" in pg.inner_text("#thanks").lower())
    ok("success screen: financing link is visible", vis(pg))
    ok("success screen: wording is exactly right", pg.text_content("#financing-link").strip() == WORDING, pg.text_content("#financing-link"))
    ok("success screen: href equals the Acorn link exactly", pg.get_attribute("#financing-link", "href") == URL, str(pg.get_attribute("#financing-link", "href")))
    ok("success screen: rel has noopener and noreferrer", set((pg.get_attribute("#financing-link", "rel") or "").split()) >= {"noopener", "noreferrer"})
    ok("success screen: opens in a new tab", pg.get_attribute("#financing-link", "target") == "_blank")
    ok("success screen: the form is hidden", not pg.is_visible("#estimate-form"))
    ok("success screen: the failure screen is not shown", not pg.is_visible("#fallback"))
    shot(pg, "3-success.png"); ctx.close()
    # validation error screen (nothing sent): still hidden
    ctx, pg = fresh(lambda r: r.fulfill(status=200, content_type="application/json", body='{"ok":false,"code":"VALIDATION","error":"Please check the form."}'))
    fill(pg); pg.click("#submit-btn"); pg.wait_for_selector("#form-error", state="visible", timeout=15000)
    ok("hidden after a server-side validation error", not vis(pg)); ctx.close()
    # failure path: backend answers 500 twice -> the 'having trouble' screen
    ctx, pg = fresh(lambda r: r.fulfill(status=500, body="no"))
    fill(pg); pg.click("#submit-btn"); pg.wait_for_selector("#fallback", state="visible", timeout=20000)
    ok("failure screen is the 'having trouble' text", "having trouble" in pg.inner_text("#fallback").lower())
    ok("failure screen: financing box is hidden", not pg.is_visible("#financing"))
    ok("failure screen: financing link is hidden", not pg.is_visible("#financing-link"))
    ok("failure screen: the thank-you block is hidden", not pg.is_visible("#thanks"))
    ok("failure screen: no Acorn link anywhere in the visible text", "acorn" not in pg.inner_text("body").lower())
    shot(pg, "4-failure.png")
    pg.click("#fallback-retry")
    ok("hidden again after 'Go back and try again'", not vis(pg)); ctx.close()
    b.close()
srv.shutdown()
print("RESULT: %d checks, %d passed, %d failed" % (len(R), R.count(True), R.count(False)))
sys.exit(1 if False in R else 0)
