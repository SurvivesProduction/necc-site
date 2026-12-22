#!/usr/bin/env python3
"""Stdlib-only header/markup check for the static site.

Fails on: missing CSP or referrer meta, inline <script> with code, on*= handlers,
http:// links/resources, external or target=_blank links without rel=noopener.
Usage: check_headers.py [root] ; --selftest runs a negative control.
"""
import sys, pathlib, tempfile
from html.parser import HTMLParser

DATA_TYPES = {"application/ld+json", "application/json", "importmap"}
URL_ATTRS = ("href", "src", "action", "data", "poster")


class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.csp = self.ref = False
        self.problems = []
        self._script = None
        self._buf = ""

    def _err(self, msg):
        self.problems.append("line %d: %s" % (self.getpos()[0], msg))

    def handle_starttag(self, tag, attrs):
        a = {k: (v or "") for k, v in attrs}
        if tag == "meta":
            if a.get("http-equiv", "").lower() == "content-security-policy" and a.get("content"):
                self.csp = True
            if a.get("name", "").lower() == "referrer" and a.get("content"):
                self.ref = True
        for k in a:
            if k.startswith("on"):
                self._err("inline event handler %s=" % k)
        for k in URL_ATTRS:
            if a.get(k, "").strip().lower().startswith("http://"):
                self._err("http:// link in %s=" % k)
        if tag == "a":
            href = a.get("href", "").strip().lower()
            external = href.startswith(("http://", "https://", "//"))
            rel = a.get("rel", "").lower().split()
            if (external or a.get("target", "").lower() == "_blank") and "noopener" not in rel:
                self._err("external/_blank link without rel=noopener")
        if tag == "script":
            self._script = a.get("type", "").lower()
            self._buf = ""

    def handle_data(self, d):
        if self._script is not None:
            self._buf += d

    def handle_endtag(self, tag):
        if tag == "script" and self._script is not None:
            if self._buf.strip() and self._script not in DATA_TYPES:
                self._err("inline script")
            self._script = None


def check_text(text):
    p = P()
    p.feed(text)
    out = list(p.problems)
    if not p.csp:
        out.append("missing Content-Security-Policy meta")
    if not p.ref:
        out.append("missing referrer meta")
    return out


def run(root):
    files = sorted(pathlib.Path(root).rglob("*.html"))
    files = [f for f in files if ".git" not in f.parts]
    total = 0
    for f in files:
        probs = check_text(f.read_text(encoding="utf-8"))
        total += len(probs)
        for m in probs:
            print("FAIL %s: %s" % (f, m))
    print("checked %d html files, %d problems" % (len(files), total))
    return total


def selftest():
    bad = ('<html><head></head><body><script>alert(1)</script>'
           '<a href="http://x.com" target="_blank">x</a><a href="https://y.com">y</a>'
           '<button onclick="z()">b</button></body></html>')
    n = len(check_text(bad))
    print("negative control: %d problems found (expect 7)" % n)
    good = ('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">'
            '<meta name="referrer" content="no-referrer"><script src="/a.js"></script>'
            '<script type="application/ld+json">{}</script>'
            '<a href="https://y.com" rel="noopener">y</a>')
    g = check_text(good)
    print("positive control: %d problems (expect 0)" % len(g))
    return 0 if n == 7 and not g else 1


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    root = next((a for a in sys.argv[1:] if not a.startswith("-")), ".")
    sys.exit(1 if run(root) else 0)
