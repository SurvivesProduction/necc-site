// The one line: the contractor's Acorn Finance link (set Dec 12, 2026). It drives the estimate-page button, the
// postcard's financing QR and scripts/financing_qr.py. The button lives inside the thank-you block, so it shows only after a successful send. While it is an .invalid stand-in, it stays hidden and
// no mailing file can be built.
window.NECC_FINANCING_URL = "https://www.acornfinance.com/pre-qualify/?d=HH8ZW&utm_medium=web_pre_qual_link_copy_welcome";

(function () {
  'use strict';
  var url;
  try { url = new URL(window.NECC_FINANCING_URL); } catch (e) { return; }
  if (url.protocol !== 'https:' || /\.invalid$/i.test(url.hostname)) return;
  var box = document.getElementById('financing');
  if (!box) return;
  document.getElementById('financing-link').href = url.href;
  box.hidden = false;
})();
