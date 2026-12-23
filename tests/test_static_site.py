"""Static-site regression tests (stdlib only, no network). Run: python3 -m unittest discover -s tests -v"""
import hashlib, base64, os, re, unittest
from html.parser import HTMLParser
from xml.etree import ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = ['index.html', 'estimate/index.html', '404.html']


def read(p):
    with open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


class P(HTMLParser):
    def __init__(self):
        super().__init__()
        self.metas, self.links, self.scripts, self.ids, self.inputs, self.errs = [], [], [], set(), [], set()
        self._in = None
        self._buf = ''

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if 'id' in a:
            self.ids.add(a['id'])
        if tag == 'meta':
            self.metas.append(a)
        elif tag == 'link':
            self.links.append(a)
        elif tag == 'script':
            self._in, self._buf = a, ''
            self.scripts.append([a, ''])
        elif tag in ('input', 'textarea'):
            self.inputs.append(a)

    def handle_data(self, d):
        if self._in is not None:
            self._buf += d

    def handle_endtag(self, tag):
        if tag == 'script' and self._in is not None:
            self.scripts[-1][1] = self._buf
            self._in = None


def parse(path):
    p = P()
    p.feed(read(path))
    return p


def csp(path):
    for m in parse(path).metas:
        if m.get('http-equiv', '').lower() == 'content-security-policy':
            return {d.split()[0]: d.split()[1:] for d in m['content'].split(';') if d.strip()}
    return None


class SitemapCanonical(unittest.TestCase):
    def test_sitemap_urls_are_not_redirects_and_match_canonicals(self):
        ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        locs = [e.text for e in ET.fromstring(read('sitemap.xml')).findall('.//s:loc', ns)]
        for loc in locs:
            path = loc.replace('https://neccbuilds.com', '')
            if path != '/':
                # GitHub Pages 301-redirects /dir to /dir/ (checked live): list the final URL only
                self.assertTrue(path.endswith('/'), loc + ' redirects; list the trailing-slash URL')
            self.assertTrue(os.path.exists(os.path.join(ROOT, path.strip('/'), 'index.html')), loc)
        for page in ('index.html', 'estimate/index.html'):
            p = parse(page)
            canon = [l['href'] for l in p.links if l.get('rel') == 'canonical']
            ogu = [m['content'] for m in p.metas if m.get('property') == 'og:url']
            self.assertEqual(len(canon), 1, page)
            self.assertIn(canon[0], locs, page + ' canonical not in sitemap')
            self.assertEqual(ogu, canon, page + ' og:url differs from canonical')


class Csp(unittest.TestCase):
    def test_every_page_has_meta_csp_before_any_script(self):
        for page in PAGES:
            c = csp(page)
            self.assertIsNotNone(c, page + ' has no CSP meta')
            for d in ('default-src', 'script-src', 'style-src', 'font-src', 'img-src', 'connect-src', 'object-src', 'base-uri'):
                self.assertIn(d, c, page + ' missing ' + d)
            self.assertNotIn("'unsafe-inline'", c['script-src'], page)
            self.assertNotIn("'unsafe-eval'", c['script-src'], page)
            self.assertEqual(c['object-src'], ["'none'"])
            raw = read(page)
            self.assertLess(raw.index('Content-Security-Policy'), raw.index('<script'), page + ': CSP must precede scripts')

    def test_inline_executable_scripts_are_hashed(self):
        for page in PAGES:
            c = csp(page)
            for attrs, body in parse(page).scripts:
                if 'src' in attrs or attrs.get('type') == 'application/ld+json':
                    continue
                h = "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
                self.assertIn(h, c['script-src'], page + ': inline script not allowed by CSP')

    def test_external_hosts_used_are_allowed(self):
        for page in PAGES:
            c = csp(page)
            raw = read(page)
            if 'fonts.googleapis.com/css2' in raw:
                self.assertIn('https://fonts.googleapis.com', c['style-src'])
                self.assertIn('https://fonts.gstatic.com', c['font-src'])
            if 'static.cloudflareinsights.com' in raw:
                self.assertIn('https://static.cloudflareinsights.com', c['script-src'])
                self.assertIn('https://cloudflareinsights.com', c['connect-src'])
        est = csp('estimate/index.html')
        for h in ('https://script.google.com', 'https://script.googleusercontent.com'):
            self.assertIn(h, est['connect-src'])
        cfg = read('js/config.js')
        host = re.search(r'NECC_ENDPOINT\s*=\s*"https://([^/"]+)', cfg).group(1)
        self.assertIn('https://' + host, est['connect-src'], 'endpoint host not allowed by CSP')


class FormA11y(unittest.TestCase):
    def test_text_inputs_point_at_their_error_paragraph(self):
        p = parse('estimate/index.html')
        want = {'name': 'err-name', 'address': 'err-address', 'phone': 'err-phone', 'email': 'err-email', 'signature': 'err-signature'}
        by_id = {a.get('id'): a for a in p.inputs}
        for fid, err in want.items():
            self.assertIn(err, by_id[fid].get('aria-describedby', '').split(), fid)
            self.assertIn(err, p.ids)


class Assets(unittest.TestCase):
    def test_404_has_favicon(self):
        self.assertTrue(any(l.get('rel') == 'icon' for l in parse('404.html').links))

    def test_local_refs_exist(self):
        for page in PAGES:
            for m in re.finditer(r'(?:src|href)="(/[^"#?]*)', read(page)):
                p = m.group(1)
                if p != '/':
                    self.assertTrue(os.path.exists(os.path.join(ROOT, p.lstrip('/'))) or os.path.exists(os.path.join(ROOT, p.strip('/'), 'index.html')), page + ' ' + p)


if __name__ == '__main__':
    unittest.main()
