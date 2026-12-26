/* Visit quality: time this page was really on screen, how far it was read, and what was clicked next.
   Goes to this site's own server. No cookies, nothing stored in the browser. Off when the browser asks not to be tracked. */
(function () {
  var n = navigator, d = document, w = window;
  if (!n.sendBeacon || n.webdriver || n.globalPrivacyControl || n.doNotTrack === '1' || !/^https?:$/.test(location.protocol)) return;
  var id = Math.random().toString(36).slice(2, 12), path = location.pathname, ref = '', utm = '', nav = '';
  while (id.length < 10) id += '0';
  try { ref = d.referrer ? new URL(d.referrer).host : ''; } catch (e) {}
  try { utm = new URLSearchParams(location.search).get('utm_source') || ''; } catch (e) {}
  try { nav = performance.getEntriesByType('navigation')[0].type; } catch (e) {}
  var on = 0, from = 0, last = Date.now(), deep = 0, moved = 0, acted = 0, next = '', sent = '';
  var IDLE = 300000; /* five minutes without a touch, key or scroll stops the clock, unless a video is playing */
  function playing() { var f = d.activeElement; return !!(f && /^(IFRAME|VIDEO|AUDIO)$/.test(f.tagName)) || !!(d.querySelector && d.querySelector('dialog[open] iframe')); }
  function tick() {
    var t = Date.now();
    if (from) { var end = playing() ? t : Math.min(t, last + IDLE); if (end > from) on += end - from; from = t; }
  }
  function look() {
    var h = d.documentElement, all = Math.max(h.scrollHeight, 1), y = w.pageYOffset || h.scrollTop || 0;
    deep = Math.max(deep, Math.min(100, Math.round((y + w.innerHeight) / all * 100)));
    if (y > 100) moved = 1;
  }
  function alive() { tick(); last = Date.now(); }
  function show() { if (d.visibilityState === 'visible' && !from) { from = last = Date.now(); } }
  function send() {
    tick(); from = 0;
    var body = JSON.stringify({ i: id, p: path, r: ref, u: utm.slice(0, 60), b: nav === 'back_forward' ? 1 : 0, t: Math.min(Math.round(on / 1000), 7200), s: deep, m: moved, a: acted, n: next });
    if (body !== sent) { sent = body; n.sendBeacon('/seen.php', body); }
  }
  d.addEventListener('scroll', function () { alive(); look(); }, { passive: true });
  ['pointerdown', 'keydown', 'pointermove'].forEach(function (e) { d.addEventListener(e, alive, { passive: true }); });
  d.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href],button,input,select,textarea,summary,video,[role=button]') : null;
    if (!a) return;
    acted = 1;
    if (a.tagName === 'A' && /^https?:$/.test(a.protocol)) {
      if (a.host === location.host) { if (a.pathname !== path) next = a.pathname; } else next = a.host;
    }
  }, true);
  d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'hidden') send(); else show(); });
  w.addEventListener('pagehide', send);
  w.addEventListener('pageshow', show);
  show(); look(); w.addEventListener('load', look);
})();
