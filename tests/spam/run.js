// Browser tests for the estimate form spam protection. Playwright + Chromium; every external call is faked
// (page.route), invented data only. Run: node tests/spam/run.js
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const ENDPOINT_HOST = 'script.google.com';

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});

let passed = 0, failed = 0;
function ok(cond, msg) { if (cond) { passed++; console.log('  ok  ' + msg); } else { failed++; console.log('  FAIL ' + msg); } }

const FAKE_TS = 'window.__ts={n:0,resets:0};window.turnstile={render:function(el,o){window.__ts.cb=o.callback;window.__ts.err=o["error-callback"];window.__ts.opts=o;return "w1"},reset:function(){window.__ts.resets++}};';
const TS_CONFIG = 'window.NECC_ENDPOINT="https://script.google.com/exec";window.NECC_TURNSTILE={enabled:true,sitekey:"1x00000000000000000000AA"};';

async function open(browser, o = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const posts = [], reqs = [];
  await page.addInitScript(() => { const r = Date.now.bind(Date); window.__skew = 0; Date.now = () => r() + window.__skew; });
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    reqs.push(u.href);
    if (u.hostname === '127.0.0.1') {
      if (o.tsConfig && u.pathname === '/js/config.js') return route.fulfill({ contentType: 'text/javascript', body: TS_CONFIG });
      return route.continue();
    }
    if (u.hostname === ENDPOINT_HOST) {
      posts.push(JSON.parse(route.request().postData()));
      if (o.backendDown) return route.fulfill({ status: 500, body: 'no' });
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' });
    }
    if (u.hostname === 'challenges.cloudflare.com') {
      if (o.tsBlocked) return route.abort();
      return route.fulfill({ contentType: 'text/javascript', body: FAKE_TS });
    }
    return route.abort();   // no real network, ever
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/estimate/`);
  return { page, ctx, posts, reqs };
}

async function fillValid(page, extra = {}) {
  await page.fill('#name', extra.name || 'Test Person');
  await page.fill('#address', '1 Example Rd, Nowhereville');
  await page.fill('#phone', '8605550123');
  await page.check('input[name="needs"][value="Siding"]');
  await page.check('input[name="best_time"][value="Saturday"]');
  await page.check('#consent');
  await page.fill('#signature', extra.sig || 'Test Person');
  if (extra.notes) await page.fill('#notes', extra.notes);
}
const skew = (page, ms) => page.evaluate(m => { window.__skew = m; }, ms);
const visible = (page, sel) => page.evaluate(s => !document.querySelector(s).hidden, sel);
const text = (page, sel) => page.evaluate(s => document.querySelector(s).textContent, sel);

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  try {
    console.log('flag off (shipped default)');
    let t = await open(browser);
    await fillValid(t.page); await skew(t.page, 5000);
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#thanks:not([hidden])');
    ok(t.posts.length === 1, 'one POST sent');
    ok(t.posts[0].turnstile_state === 'off' && t.posts[0].turnstile_token === '', 'turnstile_state off, empty token');
    ok(t.posts[0].company_website === '' && t.posts[0].elapsed_ms >= 5000, 'honeypot empty, elapsed_ms is a number >= 5000');
    ok(!t.reqs.some(u => u.includes('challenges.cloudflare.com')), 'no Cloudflare challenge request when off');
    ok(await t.page.evaluate(() => !document.getElementById('turnstile-box')), 'no widget box in the page');
    await t.ctx.close();

    console.log('honeypot');
    t = await open(browser);
    await fillValid(t.page); await skew(t.page, 5000);
    await t.page.evaluate(() => { document.getElementById('company_website').value = 'http://spam.invalid'; });
    await t.page.click('#submit-btn');
    ok(await visible(t.page, '#thanks'), 'bot sees the normal thanks screen');
    ok(t.posts.length === 0, 'nothing sent to the backend');
    ok(await t.page.evaluate(() => localStorage.getItem('necc_pending_submission') === null), 'nothing stored for resend');
    await t.ctx.close();

    console.log('time trap');
    t = await open(browser);
    await fillValid(t.page);
    await t.page.click('#submit-btn');
    ok(t.posts.length === 0, 'instant submit is not sent');
    ok((await text(t.page, '#form-error')).includes('That was quick'), 'polite message shown');
    ok(await visible(t.page, '#estimate-form'), 'form and answers are still there');
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#thanks:not([hidden])');
    ok(t.posts.length === 1 && t.posts[0].elapsed_ms < 2500, 'second press sends (fast humans are never dropped)');
    await t.ctx.close();

    console.log('client validation messages');
    t = await open(browser);
    await fillValid(t.page, { name: 'http://spam.invalid', sig: 'x.com', notes: 'http://a.test http://b.test www.c.test' });
    await skew(t.page, 5000);
    await t.page.click('#submit-btn');
    ok((await text(t.page, '#err-name')).includes('web address'), 'name with URL rejected with a message');
    ok((await text(t.page, '#err-signature')).includes('web address'), 'signature with URL rejected with a message');
    ok((await text(t.page, '#err-notes')).includes('web links'), 'notes with 3 links rejected with a message');
    ok(t.posts.length === 0, 'nothing sent');
    await t.page.fill('#name', 'Test Person'); await t.page.fill('#signature', 'Test Person'); await t.page.fill('#notes', 'See http://one.test for the photo');
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#thanks:not([hidden])');
    ok(t.posts.length === 1, 'one link in notes and a plain name are fine');
    await t.ctx.close();

    console.log('turnstile on');
    t = await open(browser, { tsConfig: true });
    await fillValid(t.page); await skew(t.page, 5000);
    await t.page.waitForFunction(() => window.__ts && window.__ts.cb);
    ok(await t.page.evaluate(() => !!document.getElementById('turnstile-box')), 'widget box added');
    await t.page.click('#submit-btn');
    ok(t.posts.length === 0 && (await text(t.page, '#form-error')).includes('quick check'), 'send held until the check is solved');
    await t.page.evaluate(() => window.__ts.cb('fake-token-123'));
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#thanks:not([hidden])');
    ok(t.posts.length === 1 && t.posts[0].turnstile_state === 'ok' && t.posts[0].turnstile_token === 'fake-token-123', 'sent with state ok and the token');
    await t.ctx.close();

    console.log('turnstile on, script blocked');
    t = await open(browser, { tsConfig: true, tsBlocked: true });
    await fillValid(t.page); await skew(t.page, 5000);
    await t.page.waitForFunction(() => !!document.getElementById('turnstile-box'));
    await t.page.waitForTimeout(300);
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#thanks:not([hidden])');
    ok(t.posts.length === 1 && t.posts[0].turnstile_state === 'unavailable' && t.posts[0].turnstile_token === '', 'customer not locked out: sent with state unavailable');
    await t.ctx.close();

    console.log('turnstile on, backend down');
    t = await open(browser, { tsConfig: true, backendDown: true });
    await fillValid(t.page); await skew(t.page, 5000);
    await t.page.waitForFunction(() => window.__ts && window.__ts.cb);
    await t.page.evaluate(() => window.__ts.cb('fake-token-456'));
    await t.page.click('#submit-btn'); await t.page.waitForSelector('#fallback:not([hidden])', { timeout: 8000 });
    const saved = await t.page.evaluate(() => JSON.parse(localStorage.getItem('necc_pending_submission')));
    ok(saved && saved.turnstile_token === '', 'saved-for-later copy holds no single-use token');
    ok(await t.page.evaluate(() => window.__ts.resets >= 1), 'widget reset after a failed send');
    await t.ctx.close();
  } finally {
    await browser.close(); server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
