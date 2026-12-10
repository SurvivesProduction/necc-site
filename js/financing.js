// The one line: paste the contractor's Acorn Finance link between the quotes. It drives the estimate-page button, the
// postcard's financing QR and scripts/financing_qr.py. While it is the .invalid stand-in, the button stays hidden and
// no mailing file can be built.
window.NECC_FINANCING_URL = "https://financing-link-not-set.invalid/";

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
