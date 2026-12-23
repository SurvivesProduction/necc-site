// Browser check that the meta CSP blocks nothing the pages need. No real network: every external host is fulfilled with a fake.
// Run: NODE_PATH=$(npm root -g) node tests/csp_browser.test.js   (needs playwright + chromium)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(fs.readFileSync(path.join(root, '404.html'))); }
  r.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
});
let failed = 0; const ok = (c, m) => { if (!c) { failed++; console.log('FAIL', m); } else console.log('ok  ', m); };
(async () => {
  await new Promise(r => srv.listen(0, r)); const base = 'http://localhost:' + srv.address().port;
  const b = await chromium.launch();
  async function open(p) {
    const pg = await b.newPage(); const viol = [], posts = [];
    await pg.addInitScript(() => document.addEventListener('securitypolicyviolation', e => (window.__v = window.__v || []).push(e.violatedDirective + ' ' + e.blockedURI)));
    await pg.route('**/*', rt => {
      const u = new URL(rt.request().url());
      if (u.origin === base) return rt.continue();
      if (u.hostname === 'script.google.com') { posts.push(rt.request().postData()); return rt.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' }); }
      if (u.hostname === 'fonts.googleapis.com') return rt.fulfill({ status: 200, contentType: 'text/css', body: '' });
      if (u.hostname === 'static.cloudflareinsights.com') return rt.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
      return rt.abort();
    });
    await pg.goto(base + p); return { pg, posts };
  }
  for (const p of ['/', '/estimate/', '/nope']) {
    const { pg } = await open(p); await pg.waitForTimeout(300);
    ok(((await pg.evaluate(() => window.__v)) || []).length === 0, p + ' no CSP violations: ' + JSON.stringify(await pg.evaluate(() => window.__v)));
    if (p === '/') ok((await pg.textContent('#yr')) === String(new Date().getFullYear()), 'inline year script runs under CSP');
    await pg.close();
  }
  const { pg, posts } = await open('/estimate/');
  await pg.fill('#name', 'Test Person'); await pg.fill('#address', '1 Test Rd'); await pg.fill('#phone', '8605550123');
  await pg.check('input[name=needs][value=Siding]'); await pg.check('input[name=best_time][value=Saturday]');
  await pg.check('#consent'); await pg.fill('#signature', 'Test Person');
  await pg.click('#submit-btn'); await pg.waitForSelector('#thanks:not([hidden])', { timeout: 5000 }).catch(() => {});
  ok(!(await pg.$eval('#thanks', e => e.hidden)), 'submit to the fake Apps Script host shows thanks (connect-src allows it)');
  ok(posts.length === 1, 'exactly one POST sent');
  ok(((await pg.evaluate(() => window.__v)) || []).length === 0, 'no violations during submit');
  await pg.evaluate(() => { window.__v = []; const s = document.createElement('script'); s.textContent = 'window.__x=1'; document.head.appendChild(s); });
  ok((await pg.evaluate(() => window.__x)) !== 1 && (await pg.evaluate(() => window.__v)).length === 1, 'CSP is enforced: an injected inline script is blocked and reported');
  await b.close(); srv.close(); console.log(failed ? failed + ' FAILED' : 'ALL PASSED'); process.exit(failed ? 1 : 0);
})();
