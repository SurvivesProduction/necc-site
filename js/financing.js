// The one line: paste the contractor's Acorn Finance link between the quotes. It drives the website's financing buttons,
// the postcard's financing QR and scripts/financing_qr.py. While it is the .invalid stand-in, every financing block stays
// hidden and no mailing file can be built.
// The link is used exactly as written: never add anything about the visitor to it, and no redirect or tracking in front of it.
window.NECC_FINANCING_URL = "https://www.acornfinance.com/pre-qualify/?d=HH8ZW&utm_medium=web_pre_qual_link_copy_welcome";

(function () {
  'use strict';
  var url;
  try { url = new URL(window.NECC_FINANCING_URL); } catch (e) { return; }
  if (url.protocol !== 'https:' || /\.invalid$/i.test(url.hostname)) return;
  Array.prototype.forEach.call(document.querySelectorAll('[data-financing]'), function (box) {
    var link = box.querySelector('a.financing-link');
    if (!link) return;
    link.href = url.href;
    box.hidden = false;
  });
})();
