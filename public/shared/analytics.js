/* ============================================================
   DUEL-DS v2 · analytics-bootstrap.js (Phase 1 — privacy-friendly)
   ---------------------------------------------------------------
   自包含：Cookie 同意横幅 + 第一方匿名访问计数。
   2026-12-17：移除第三方统计注入与广告同意模式。
     - 统计改用 Worker 第一方 /__uv（cookieless，边缘聚合，不依赖同意）。
     - 保留同意横幅与 duel_consent 偏好记录，供未来接入其它可选分析。
     - 不再向任何第三方（Google 等）发送事件或页面浏览。
   用法：<head> 内注入：
     <link rel="stylesheet" href="/shared/consent.css?v=ph0-1">
     <script src="/shared/analytics.js?v=ph0-2" defer></script>
   ============================================================ */
(function () {
  "use strict";

  /* First-party anonymous visit count (edge endpoint /__uv, 2026-11-08).
     Cookieless: the edge Worker derives a short-lived daily hash from
     host + UTC date + IP + UA, stores only an aggregate counter in KV, and
     returns a 1x1 GIF. No cookie, no third party, no client-side PII read.
     Only real browsers execute this, so uptime probes / curl / scanners are
     excluded. */
  /* 2026-12-23 P2-4: defer the /__uv pixel and consent banner to the browser's
     idle window so neither competes with first-screen layout (TBT/LCP).
     UV counting stays intact for real browsers; window.__duelAnalytics API
     remains synchronous. */
  function idle(fn) {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: 1500 });
    else window.setTimeout(fn, 1);
  }
  function sendUV() {
    try {
      if (!window.__duelUV) {
        window.__duelUV = 1;
        var uvPixel = new Image(1, 1);
        uvPixel.referrerPolicy = "no-referrer";
        uvPixel.src = "/__uv?t=" + Date.now();
      }
    } catch (e) { /* counting must never break the page */ }
  }
  idle(sendUV);

  var KEY = "duel_consent";
  function lsGet() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function lsSet(v) { try { if (v === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) {} }

  function grant() { lsSet("granted"); removeBanner(); }
  function deny() { lsSet("denied"); removeBanner(); }

  /* 事件 API：保留调用点兼容，不再向第三方上报。
     未来若接入可选分析，可在此按 consent 状态分发。 */
  window.__duelAnalytics = {
    track: function (name, params) { /* no-op: no third-party analytics */ },
    grant: grant,
    deny: deny,
    revoke: function () { lsSet(null); },
    showBanner: showBanner
  };

  // ---- 横幅 ----
  function bannerHTML() {
    return '' +
      '<div id="duel-consent" class="duel-consent" role="dialog" aria-live="polite" aria-label="Cookie consent" data-i18n-aria-label="consent.aria">' +
        '<div class="dc-inner">' +
          '<p class="dc-text" data-i18n="consent.text">We use a privacy-friendly, cookieless visit counter. No third-party tracking.</p>' +
          '<div class="dc-actions">' +
            '<button type="button" class="dc-reject" data-dc="reject" data-i18n="consent.reject">Reject</button>' +
            '<button type="button" class="dc-accept" data-dc="accept" data-i18n="consent.accept">Accept</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }
  function showBanner() {
    if (document.getElementById("duel-consent")) return;
    var wrap = document.createElement("div");
    wrap.innerHTML = bannerHTML();
    document.body.appendChild(wrap.firstChild);
    var el = document.getElementById("duel-consent");
    el.addEventListener("click", function (e) {
      var b = e.target.getAttribute && e.target.getAttribute("data-dc");
      if (b === "accept") grant();
      else if (b === "reject") deny();
    });
  }
  function removeBanner() {
    var el = document.getElementById("duel-consent");
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  ready(function () { idle(function () {
    var c = lsGet();
    if (c === "granted") { removeBanner(); }
    else if (c === "denied") { removeBanner(); }
    else { showBanner(); }
  }); });
})();
