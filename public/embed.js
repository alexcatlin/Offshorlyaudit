/* Offshorly audit embed. Usage: <div data-offshorly-audit></div><script src="https://<tool>/embed.js" async></script> */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || !script.src) return;
  var toolOrigin = new URL(script.src).origin;

  function consented() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)moove_gdpr_popup=([^;]*)/);
      return !!m && String(JSON.parse(decodeURIComponent(m[1])).thirdparty) === '1';
    } catch (e) {
      return false;
    }
  }

  function mount(host) {
    if (host.getAttribute('data-offshorly-mounted')) return;
    host.setAttribute('data-offshorly-mounted', '1');
    var iframe = document.createElement('iframe');
    var src = toolOrigin + '/?embed=1&host=' + encodeURIComponent(window.location.origin);
    var page = new URLSearchParams(window.location.search);
    ['door', 'utm_source', 'utm_medium', 'utm_content'].forEach(function (k) {
      var v = page.get(k);
      if (v) src += '&' + k + '=' + encodeURIComponent(v);
    });
    var sent = consented();
    if (sent) src += '&consent=1';
    iframe.src = src;
    iframe.title = 'Website and AI audit';
    iframe.loading = 'eager';
    iframe.setAttribute('scrolling', 'no');
    // "Copy link" writes to the clipboard from inside the frame. No sandbox attribute: it would
    // block the "Save as PDF" print window.
    iframe.setAttribute('allow', 'clipboard-write');
    iframe.style.cssText = 'display:block;width:100%;min-height:720px;border:0;overflow:hidden;background:transparent';
    iframe.addEventListener('load', function () {
      var now = consented();
      if (now !== sent && iframe.contentWindow) iframe.contentWindow.postMessage({ type: 'offshorly-audit:consent', analytics: now }, toolOrigin);
    });
    host.appendChild(iframe);

    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest || !t.closest('.moove-gdpr-infobar-allow-all, .moove-gdpr-modal-allow-all, .moove-gdpr-infobar-reject-btn, .moove-gdpr-modal-reject-all, .moove-gdpr-modal-save-settings')) return;
      setTimeout(function () {
        if (iframe.contentWindow) iframe.contentWindow.postMessage({ type: 'offshorly-audit:consent', analytics: consented() }, toolOrigin);
      }, 800);
    }, true);

    window.addEventListener('message', function (event) {
      // Only messages from this tool, sent by this iframe.
      if (event.origin !== toolOrigin || event.source !== iframe.contentWindow) return;
      var data = event.data;
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'offshorly-audit:resize') {
        var h = Number(data.height);
        if (isFinite(h) && h > 0 && h < 100000) iframe.style.height = Math.ceil(h) + 'px';
      } else if (data.type === 'offshorly-audit:scrolltop' || data.type === 'offshorly-audit:scrollto') {
        var offset = Number(data.top);
        var top = iframe.getBoundingClientRect().top + (isFinite(offset) && offset > 0 && offset < 100000 ? offset : 0);
        if (top < 0 || top > (data.type === 'offshorly-audit:scrollto' ? 120 : window.innerHeight * 0.5)) {
          window.scrollTo({ top: Math.max(0, window.pageYOffset + top - 80), behavior: 'smooth' });
        }
      }
    });
  }

  function init() {
    var hosts = document.querySelectorAll('[data-offshorly-audit]');
    for (var i = 0; i < hosts.length; i++) mount(hosts[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
