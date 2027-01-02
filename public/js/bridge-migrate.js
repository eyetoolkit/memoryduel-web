/* Lightweight subdomain migration helper (best-effort, non-blocking, silent).
 * Runs ONLY on the 4 production subdomains (*.duelfolk.com); never on main domain
 * or *.pages.dev. On each load it ensures legacy SW registrations and SW caches
 * are cleaned up. Once per browser on math/board it exchanges a short-lived
 * same-origin ticket for the host-only anonymous cookie on https://duelfolk.com
 * via the CORS-enabled Worker bridge endpoints. Failures never affect gameplay.
 */
(function () {
  'use strict';
  var host = location.hostname.toLowerCase();
  var cat = '';
  if (host === 'math.duelfolk.com') cat = 'math';
  else if (host === 'board.duelfolk.com') cat = 'board';
  else if (host === 'memory.duelfolk.com') cat = 'memory';
  else if (host === 'quiz.duelfolk.com') cat = 'quiz';
  else return;

  try { window.__duelBridgeState = 'sw-cleanup'; } catch (e) {}

  // 1) Actively unregister any legacy Service Workers on this subdomain & clear caches.
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        (regs || []).forEach(function (r) { try { r.unregister(); } catch (e) {} });
      }).catch(function () {});
    }
  } catch (e) {}

  try {
    if (window.caches && caches.keys) {
      caches.keys().then(function (keys) {
        (keys || []).forEach(function (k) { try { caches.delete(k); } catch (e) {} });
      }).catch(function () {});
    }
  } catch (e) {}

  // 2) Best-effort anonymous cookie identity bridge (backend supports math & board only).
  if (cat !== 'math' && cat !== 'board') {
    try { window.__duelBridgeState = 'skip-site-no-cookie-bridge'; } catch (e) {}
    return;
  }
  var DONE_KEY = 'duel_br_v1_done_' + cat;
  var CNT_KEY = 'duel_br_v1_cnt_' + cat;
  try {
    if (localStorage.getItem(DONE_KEY) === '1') {
      try { window.__duelBridgeState = 'already-done'; } catch (e) {}
      return;
    }
    var cnt = parseInt(localStorage.getItem(CNT_KEY) || '0', 10) || 0;
    if (cnt >= 4) {
      try { window.__duelBridgeState = 'max-retries-reached'; } catch (e) {}
      return;
    }
    localStorage.setItem(CNT_KEY, String(cnt + 1));
  } catch (e) {}

  try { window.__duelBridgeState = 'ticket-requesting'; } catch (e) {}
  fetch('/api/auth/bridge-ticket', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Accept': 'application/json' }
  }).then(function (r) {
    if (!r || r.status !== 200) throw new Error('ticket_http_' + (r && r.status));
    return r.json();
  }).then(function (j) {
    if (!j || !j.ticket) throw new Error('ticket_missing');
    try { window.__duelBridgeState = 'consume-requesting'; } catch (e) {}
    return fetch('https://duelfolk.com/api/auth/bridge-consume', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ ticket: j.ticket })
    });
  }).then(function (r2) {
    if (r2 && r2.ok) {
      try { localStorage.setItem(DONE_KEY, '1'); } catch (e) {}
      try { window.__duelBridgeState = 'ok'; } catch (e) {}
    } else {
      try { window.__duelBridgeState = 'consume-failed-' + (r2 && r2.status); } catch (e) {}
    }
  }).catch(function () {
    // No valid anon cookie (401) or transient network issue: stay silent and retry later (max 4 loads).
    try { if (window.__duelBridgeState === 'ticket-requesting') window.__duelBridgeState = 'ticket-unavailable'; } catch (e) {}
  });
})();
