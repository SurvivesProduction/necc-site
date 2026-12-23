// The one config line: paste the Apps Script web-app URL (ends in /exec) between the quotes.
window.NECC_ENDPOINT = "https://script.google.com/macros/s/AKfycbwMfbjPRlymvE9wd_0PkO_6hD8Vga0bts2vnlcOilXBh6NjOEx59XtopnRoNS39f57l/exec";

// Optional Cloudflare Turnstile. OFF by default: nothing loads and nothing changes until enabled is true AND a sitekey is set.
// Turning it on also needs the secret on the Apps Script side and challenges.cloudflare.com allowed in any CSP (docs/spam-site-side.md).
window.NECC_TURNSTILE = { enabled: false, sitekey: "" };
