(function () {
  'use strict';

  // Per attempt. The backend can take well over 10 s on a bad day; giving up early only made people wait longer
  // (abort, pause, send it all again).
  var TIMEOUT_MS = 20000;
  var SLOW_AFTER_MS = 4000;    // when to say "still sending"
  var RETRY_DELAY_MS = 2000;   // one automatic retry after backend failure
  var PENDING_KEY = 'necc_pending_submission';
  var FALLBACK_TO = 'estimates@neccbuilds.com';
  var MIN_FILL_MS = 2500;      // faster than this: ask a human to press Send once more (never drops the lead)

  var loadedAt = Date.now();
  var form = document.getElementById('estimate-form');
  var thanks = document.getElementById('thanks');
  var fallback = document.getElementById('fallback');
  var formError = document.getElementById('form-error');
  var btn = document.getElementById('submit-btn');
  var btnLabel = btn.textContent;
  var sendStatus = document.getElementById('send-status');
  var retryBtn = document.getElementById('fallback-retry');
  var sending = false;
  var fastWarned = false;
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
    signature: 'Please type your full name as your signature.',
    nameLike: 'Please use your real name, without a web address.',
    sigLike: 'Please type your full name, without a web address.',
    notes: 'Please remove the web links from this box. We only need a few words about the job.'
  };

  var URL_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|ru|xyz|top|info|biz|io|co)\b)/i;
  function badPerson(v) { v = v.trim(); return !v || !/[A-Za-z\u00C0-\u024F]/.test(v) || URL_RE.test(v); }
  function linkCount(v) { return (String(v).match(/https?:\/\/|www\./gi) || []).length; }

  // ---- Optional Turnstile (config flag, OFF by default; see docs/spam-site-side.md) ----
  var TS = window.NECC_TURNSTILE || {};
  var tsOn = TS.enabled === true && typeof TS.sitekey === 'string' && TS.sitekey.length > 0;
  var tsState = tsOn ? 'pending' : 'off';   // off | pending | ok | unavailable
  var tsToken = '';
  var tsWidget = null;
  var tsBox = null;

  function initTurnstile() {
    if (!tsOn) return;
    tsBox = document.createElement('div');
    tsBox.id = 'turnstile-box';
    form.insertBefore(tsBox, btn);
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = function () {
      try {
        tsWidget = window.turnstile.render(tsBox, {
          sitekey: TS.sitekey,
          callback: function (t) { tsToken = t; tsState = 'ok'; },
          'expired-callback': function () { tsToken = ''; tsState = 'pending'; },
          'error-callback': function () { tsToken = ''; tsState = 'unavailable'; }   // never lock a customer out
        });
      } catch (e) { tsState = 'unavailable'; }
    };
    s.onerror = function () { tsState = 'unavailable'; };
    document.head.appendChild(s);
  }
  function resetTurnstile() {
    if (!tsOn || tsState === 'unavailable') return;
    tsToken = ''; tsState = 'pending';
    try { window.turnstile.reset(tsWidget); } catch (e) { tsState = 'unavailable'; }
  }
  initTurnstile();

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
    function check(key, bad, el, msg) {
      if (key === 'notes' && !document.getElementById('err-notes') && el) {   // the page has no slot for this one: add it
        var np = document.createElement('p');
        np.className = 'field-error'; np.id = 'err-notes'; np.hidden = true;
        el.parentNode.appendChild(np);
      }
      setErr(key, bad ? (msg || ERR[key]) : '', el);
      if (bad && !firstBad) firstBad = el || document.getElementById(key);
    }
    check('name', badPerson(f.name.value), f.name, f.name.value.trim() ? ERR.nameLike : ERR.name);
    check('address', !f.property_address.value.trim(), f.property_address);
    check('phone', !digits10(f.phone.value), f.phone);
    var em = f.email.value.trim();
    check('email', em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em), f.email);
    check('needs', !form.querySelectorAll('input[name="needs"]:checked').length, form.querySelector('input[name="needs"]'));
    check('time', !form.querySelector('input[name="best_time"]:checked'), form.querySelector('input[name="best_time"]'));
    check('consent', !f.consent.checked, f.consent);
    check('signature', badPerson(f.signature_name.value), f.signature_name, f.signature_name.value.trim() ? ERR.sigLike : ERR.signature);
    check('notes', linkCount(f.notes.value) >= 3, f.notes);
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
    [['Name', p.name], ['Property address', p.property_address], ['Phone', p.phone], ['Email', p.email || '(none)'],
     ['What you need', p.needs.join(', ')], ['Best time for a call', p.best_time], ['Anything else', p.notes || '(none)'], ['Budget', p.budget || '(not given)'], ['Insurance', p.insurance ? 'Possible claim' : '(not marked)'],
     ['Callback permission', p.consent_text], ['Signature', p.signature_name]].forEach(function (kv) {
      var dt = document.createElement('dt'); dt.textContent = kv[0];
      var dd = document.createElement('dd'); dd.textContent = kv[1];   // textContent: never HTML
      dl.appendChild(dt); dl.appendChild(dd);
    });
    fallback.hidden = false;
    fallback.focus();
    window.scrollTo(0, 0);
  }

  // Back to the form with everything still filled in.
  if (retryBtn) retryBtn.addEventListener('click', function () {
    fallback.hidden = true;
    form.hidden = false;
    btn.focus();
  });

  // ---- Submit ----------------------------------------------------------------
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;
    formError.hidden = true;
    if (!validate()) return;

    var f = form.elements;
    // Honeypot filled: a bot. Show the normal thanks, send nothing, store nothing. (The server checks too.)
    if (f.company_website.value.trim()) {
      form.hidden = true;
      thanks.hidden = false;
      return;
    }
    // Time trap: a form filled in under MIN_FILL_MS gets one polite "check and press Send again".
    if (Date.now() - loadedAt < MIN_FILL_MS && !fastWarned) {
      fastWarned = true;
      showFormError('That was quick! Please check your answers, then press Send again.');
      return;
    }
    // Turnstile on and not solved yet: wait for the check (unavailable lets the customer through).
    if (tsOn && tsState === 'pending') {
      showFormError('Please complete the quick check just above the Send button, then press Send again.');
      return;
    }

    var payload = {
      submission_id: '',
      name: f.name.value.trim(),
      property_address: f.property_address.value.trim(),
      phone: f.phone.value.trim(),
      email: f.email.value.trim(),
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
      elapsed_ms: Date.now() - loadedAt,
      turnstile_state: tsState === 'pending' ? 'unavailable' : tsState,
      turnstile_token: tsState === 'ok' ? tsToken : ''
    };

    var key = JSON.stringify(payload, function (k, v) { return k === 'elapsed_ms' || k === 'submission_id' || k === 'turnstile_token' || k === 'turnstile_state' ? undefined : v; });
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
        form.hidden = true;
        thanks.hidden = false;
        thanks.focus();
        window.scrollTo(0, 0);
      } else if (r.kind === 'validation') {
        resetTurnstile();
        showFormError(r.error || 'Please check the form and try again.');
      } else {
        resetTurnstile();
        payload.turnstile_token = '';   // single use; the resend carries none
        savePending(payload);   // resent automatically next time this page loads
        showFallback(payload);
      }
    });
  });
})();
