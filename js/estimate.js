(function () {
  'use strict';

  // Per attempt. The backend can take well over 10 s on a bad day; giving up early only made people wait longer
  // (abort, pause, send it all again).
  var TIMEOUT_MS = 20000;
  var SLOW_AFTER_MS = 4000;    // when to say "still sending"
  var RETRY_DELAY_MS = 2000;   // one automatic retry after backend failure
  var PENDING_KEY = 'necc_pending_submission';
  var FALLBACK_TO = 'estimates@neccbuilds.com';

  var loadedAt = Date.now();
  var form = document.getElementById('estimate-form');
  var thanks = document.getElementById('thanks');
  var fallback = document.getElementById('fallback');
  var formError = document.getElementById('form-error');
  var btn = document.getElementById('submit-btn');
  var btnLabel = btn.textContent;
  var sendStatus = document.getElementById('send-status');
  var retryBtn = document.getElementById('fallback-retry');
  var financingSection = document.getElementById('financing-section');
  var financingLink = document.querySelector('#thanks-financing a.financing-link');
  var savedId = '';            // submission_id of the request the backend confirmed
  var clickLogged = false;
  var sending = false;
  var lastSent = null;         // {key, id}: pressing Send again with the same answers reuses the id, so no second row
  document.getElementById('yr').textContent = new Date().getFullYear();

  // Card code: the postcard's QR opens /estimate/?c=<code>&src=card. Only the code (random, 8 characters) travels; nothing about
  // the home is on this page or in the request. Anything that doesn't look like a code is dropped, never echoed into the page.
  var cParam = new URLSearchParams(location.search).get('c') || '';
  var cardCode = /^[A-Za-z0-9-]{4,16}$/.test(cParam) ? cParam.toUpperCase() : '';

  // Source: an explicit ?src= (sane) always wins, e.g. src=card, src=website, or the old QR's src=postcard-2026-10.
  // With no usable src, a valid card code means the visitor typed the printed link ("card"); otherwise it's a direct visit.
  var srcParam = new URLSearchParams(location.search).get('src') || '';
  var source = /^[a-z0-9_-]{1,40}$/i.test(srcParam) ? srcParam : (cardCode ? 'card' : 'direct');
  document.getElementById('src').value = source;

  // ---- Web-app URL -------------------------------------------------------
  function endpoint() {
    // TEST HOOK (filming/QA only): /estimate/?backend=dead swaps in a deliberately invalid URL so the
    // "backend is down" fallback can be demonstrated. It is ignored on every host except localhost/127.0.0.1.
    var h = location.hostname;
    if ((h === 'localhost' || h === '127.0.0.1') && new URLSearchParams(location.search).get('backend') === 'dead') {
      return 'https://backend-dead.invalid/exec';
    }
    return window.NECC_ENDPOINT || '';
  }

  // ---- Validation (client side) -------------------------------------------
  var ERR = {
    name: 'Please enter your name.',
    address: 'Please enter the address of the home that needs work.',
    phone: 'Please enter a 10-digit US phone number.',
    email: 'That email address doesn’t look right.',
    needs: 'Please pick at least one.',
    time: 'Please pick a time for our call.',
    consent: 'Please check the box so we can call you back.',
    signature: 'Please type your full name as your signature.'
  };

  function digits10(v) {
    var d = String(v).replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    return d.length === 10 && /^[2-9]/.test(d) ? d : null;
  }

  var phone = document.getElementById('phone');
  phone.addEventListener('blur', function () {
    var d = digits10(phone.value);
    if (d) phone.value = '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
  });

  function setErr(key, msg, el) {
    var p = document.getElementById('err-' + key);
    if (!p) return;
    p.textContent = msg || '';
    p.hidden = !msg;
    if (el) { el.classList.toggle('invalid', !!msg); el.setAttribute('aria-invalid', msg ? 'true' : 'false'); }
  }

  function validate() {
    var f = form.elements;
    var firstBad = null;
    function check(key, bad, el) {
      setErr(key, bad ? ERR[key] : '', el);
      if (bad && !firstBad) firstBad = el || document.getElementById(key);
    }
    check('name', !f.name.value.trim(), f.name);
    check('address', !f.property_address.value.trim(), f.property_address);
    check('phone', !digits10(f.phone.value), f.phone);
    var em = f.email.value.trim();
    check('email', em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em), f.email);
    check('needs', !form.querySelectorAll('input[name="needs"]:checked').length, form.querySelector('input[name="needs"]'));
    check('time', !form.querySelector('input[name="best_time"]:checked'), form.querySelector('input[name="best_time"]'));
    check('consent', !f.consent.checked, f.consent);
    check('signature', !f.signature_name.value.trim(), f.signature_name);
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  function showFormError(msg) {
    formError.textContent = msg;
    formError.hidden = false;
    formError.focus();
  }

  // ---- Sending -------------------------------------------------------------
  // One attempt. Resolves {kind:'ok'} | {kind:'validation', error} | {kind:'backend'}; never rejects.
  // Backend failure = network error, timeout, non-2xx, unparseable JSON, {ok:false, code:'BACKEND'},
  // or any response we don't recognise. We never treat "no error thrown" as success: only {ok:true} is.
  function attempt(url, payload) {
    if (!url) return Promise.resolve({ kind: 'backend' });
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, TIMEOUT_MS);
    // text/plain keeps this a "simple" request (no CORS preflight); fetch follows Apps Script's 302 to the response.
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: ctl.signal
    })
      .then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.json();
      })
      .then(function (res) {
        if (res && res.ok === true) return { kind: 'ok' };
        if (res && res.ok === false && res.code === 'VALIDATION') return { kind: 'validation', error: res.error };
        return { kind: 'backend' };
      })
      .catch(function () { return { kind: 'backend' }; })
      .then(function (out) { clearTimeout(timer); return out; });
  }

  function setStatus(msg) { if (sendStatus) sendStatus.textContent = msg; }

  function setSending(on) {
    sending = on;
    btn.disabled = on;
    btn.setAttribute('aria-busy', on ? 'true' : 'false');
    btn.textContent = on ? 'Sending…' : btnLabel;
  }

  function newId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2));
  }

  function sendWithRetry(url, payload) {
    return attempt(url, payload).then(function (r) {
      if (r.kind !== 'backend') return r;
      setStatus('That didn’t go through yet. Trying once more, please keep this page open.');
      return new Promise(function (res) { setTimeout(res, RETRY_DELAY_MS); }).then(function () { return attempt(url, payload); });
    });
  }

  // ---- Saved-for-later (localStorage, always in try/catch) --------------------
  function savePending(payload) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(payload)); } catch (e) { /* private mode etc. */ } }
  function clearPending() { try { localStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ } }
  function loadPending() {
    try {
      var p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
      return p && typeof p === 'object' && p.submission_id ? p : null;
    } catch (e) { return null; }
  }

  // Quietly resend a request that failed earlier. The server ignores a repeated submission_id, so this
  // can never create a second row; and a successful send clears it, so it is never resent after success.
  var pending = loadPending();
  if (pending) {
    attempt(endpoint(), pending).then(function (r) {
      if (r.kind === 'ok') clearPending();
      else if (r.kind === 'validation') { clearPending(); } // the server will never accept it; the mailto fallback already carried it
    });
  }

  // ---- Fallback screen -----------------------------------------------------
  function mailtoFor(p) {
    var body = [
      'Estimate request (sent from the website form fallback)',
      '',
      'Name: ' + p.name,
      'Property address: ' + p.property_address,
      'Phone: ' + p.phone,
      'Email: ' + (p.email || '(none)'),
      'Needs: ' + p.needs.join(', '),
      'Interested in financing: ' + (p.financing || '(not answered)'),
      'Best time for a call: ' + p.best_time,
      'Notes: ' + (p.notes || '(none)'),
      'Budget: ' + (p.budget || '(not given)'),
      'Insurance: ' + (p.insurance ? 'possible claim' : '(not marked)'),
      'Source: ' + p.source,
      'Card code: ' + (p.card_code || '(none)'),
      '',
      'Callback permission, exact wording shown on the form:',
      '"' + p.consent_text + '"',
      'Box checked: ' + (p.consent ? 'Yes' : 'No'),
      'Signature (typed): ' + p.signature_name,
      '',
      'Reference: ' + p.submission_id
    ].join('\r\n');
    return 'mailto:' + FALLBACK_TO + '?subject=' + encodeURIComponent('Estimate request (form fallback)') + '&body=' + encodeURIComponent(body);
  }

  function showFallback(p) {
    form.hidden = true;
    document.getElementById('fallback-mailto').setAttribute('href', mailtoFor(p));
    var dl = document.getElementById('fallback-answers');
    dl.textContent = '';
    [['Interested in financing', p.financing || '(not answered)'], ['Name', p.name], ['Property address', p.property_address], ['Phone', p.phone], ['Email', p.email || '(none)'],
     ['What you need', p.needs.join(', ')], ['Best time for a call', p.best_time], ['Anything else', p.notes || '(none)'], ['Budget', p.budget || '(not given)'], ['Insurance', p.insurance ? 'Possible claim' : '(not marked)'],
     ['Callback permission', p.consent_text], ['Signature', p.signature_name]].forEach(function (kv) {
      var dt = document.createElement('dt'); dt.textContent = kv[0];
      var dd = document.createElement('dd'); dd.textContent = kv[1];   // textContent: never HTML
      dl.appendChild(dt); dl.appendChild(dd);
    });
    if (financingSection) financingSection.classList.add('off');   // the only job now is getting the request to us
    fallback.hidden = false;
    fallback.focus();
    window.scrollTo(0, 0);
  }

  // Back to the form with everything still filled in.
  if (retryBtn) retryBtn.addEventListener('click', function () {
    fallback.hidden = true;
    form.hidden = false;
    if (financingSection) financingSection.classList.remove('off');
    btn.focus();
  });

  // ---- Financing click ---------------------------------------------------------
  // Tells our own backend which saved request opened the financing link, so the contractor knows who looked. Sends only the
  // request's id, with no cookies. It never delays or changes the link itself, which the browser opens in a new tab.
  function logFinancingClick() {
    var url = endpoint();
    if (!savedId || clickLogged || !url) return;
    clickLogged = true;
    try {
      fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ event: 'financing_clicked', submission_id: savedId })
      }).catch(function () { /* not worth bothering the homeowner */ });
    } catch (e) { /* same */ }
  }
  if (financingLink) {
    financingLink.addEventListener('click', logFinancingClick);
    financingLink.addEventListener('auxclick', function (e) { if (e.button === 1) logFinancingClick(); });   // middle click
  }

  // ---- Submit ----------------------------------------------------------------
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;
    formError.hidden = true;
    if (!validate()) return;

    var f = form.elements;
    var payload = {
      submission_id: '',
      name: f.name.value.trim(),
      property_address: f.property_address.value.trim(),
      phone: f.phone.value.trim(),
      email: f.email.value.trim(),
      financing: (form.querySelector('input[name="financing"]:checked') || {}).value || '',   // optional, never validated
      needs: Array.prototype.map.call(form.querySelectorAll('input[name="needs"]:checked'), function (i) { return i.value; }),
      notes: f.notes.value.trim(),
      insurance: f.insurance.checked,   // optional, unchecked by default, never validated
      budget: f.budget.value.trim().slice(0, 100),   // optional free text, never validated
      best_time: form.querySelector('input[name="best_time"]:checked').value,
      source: f.source.value,
      card_code: cardCode,
      consent: f.consent.checked,
      // Exact wording shown on the page, read from the DOM so the record can't drift from what they saw.
      consent_text: document.getElementById('consent-text').textContent.trim(),
      signature_name: f.signature_name.value.trim(),
      user_agent: navigator.userAgent,
      company_website: f.company_website.value, // honeypot
      elapsed_ms: Date.now() - loadedAt
    };

    var key = JSON.stringify(payload, function (k, v) { return k === 'elapsed_ms' || k === 'submission_id' ? undefined : v; });
    if (!lastSent || lastSent.key !== key) lastSent = { key: key, id: newId() };
    payload.submission_id = lastSent.id;

    setSending(true);
    setStatus('Sending your request. This can take a few seconds.');
    var slow = setTimeout(function () { setStatus('Still sending. Please keep this page open.'); }, SLOW_AFTER_MS);

    sendWithRetry(endpoint(), payload).then(function (r) {
      clearTimeout(slow);
      setStatus('');
      setSending(false);
      if (r.kind === 'ok') {   // the only path that says we have it
        clearPending();
        savedId = payload.submission_id;
        if (financingSection) financingSection.classList.add('off');   // the thank-you step carries its own button
        form.hidden = true;
        thanks.hidden = false;
        thanks.focus();
        window.scrollTo(0, 0);
      } else if (r.kind === 'validation') {
        showFormError(r.error || 'Please check the form and try again.');
      } else {
        savePending(payload);   // resent automatically next time this page loads
        showFallback(payload);
      }
    });
  });
})();
