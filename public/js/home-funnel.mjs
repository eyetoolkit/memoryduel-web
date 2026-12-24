/* ═══════════════════════════════════════════════════════════════
   MemoryDuel 首页/开局漏斗埋点 + UTM 归因（W2-1 + W1-6，2026-12-23）
   ---------------------------------------------------------------------------
   全站入口共用（首页 / /play/ / /daily/），只走既有 POST /api/md/track：
     1. visit       —— 页面加载一次，带 lang / path / ref / UTM
     2. start_duel  —— 任意 [data-track="start_duel"] CTA 点击，带 entry / mode / UTM
   UTM 规范对齐 v2 方案 §6.4 / §8 与 scripts/utm-link.mjs：
     utm_source / utm_medium / utm_campaign（+ 可选 utm_content），
     首次落地写入 sessionStorage（首触归因、关标签页即失效），
     站内跳转到开局/每日页时沿用同一来源，串起「渠道 → 开局 → 完局」漏斗。
     window.MD_UTM = { get, build, clear } 供其它页面脚本复用。

   🔴 三条红线（沿用 daily-teaser.mjs / search.js 的教训）：
     1. 绝不在首页调 POST /api/md/session —— 会打爆 RL_LIMIT_SESSION_NEW=5/分钟；
     2. 绝不阻塞跳转 —— sendBeacon / keepalive fetch，fire-and-forget；
     3. 任何异常都吞掉 —— 装饰性埋点，挂了不能影响 hero 与开局。
   ═══════════════════════════════════════════════════════════════ */

(function initHomeFunnel() {
  const URL_TRACK = (window.API_BASE || '') + '/api/md/track';
  const STORE_KEY = 'md_utm';
  const SID_KEY = 'md_funnel_sid_v1';
  const SID_RE = /^[A-Za-z0-9_-]{10,64}$/;

  function getSessionId() {
    try {
      const cached = String(window.__MD_FUNNEL_SID || '');
      if (SID_RE.test(cached)) return cached;
    } catch (e) { /* ignore */ }
    let sid = '';
    try { sid = String(sessionStorage.getItem(SID_KEY) || ''); } catch (e) { sid = ''; }
    if (!SID_RE.test(sid)) {
      try {
        const arr = new Uint8Array(16);
        if (crypto && crypto.getRandomValues) crypto.getRandomValues(arr);
        else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
        sid = 's_' + Array.from(arr, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      } catch (e) {
        sid = 's_' + Math.random().toString(36).slice(2, 18) + Date.now().toString(36);
      }
      try { sessionStorage.setItem(SID_KEY, sid); } catch (e) { /* ignore */ }
    }
    try { window.__MD_FUNNEL_SID = sid; } catch (e) { /* ignore */ }
    return sid;
  }
  const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  const FIELD_RE = /^[a-z0-9_-]{1,40}$/;

  function getLang() {
    try {
      if (window.i18n && window.i18n.getLang) return String(window.i18n.getLang()).slice(0, 8);
    } catch (e) { /* ignore */ }
    return String(document.documentElement.lang || 'en').slice(0, 8);
  }

  function readUrlUtm() {
    const qs = new URLSearchParams(location.search);
    const out = {};
    for (const k of UTM_KEYS) {
      const v = qs.get(k);
      if (v && FIELD_RE.test(v)) out[k] = v;
    }
    return out;
  }

  /* 首触归因：本标签页已有来源则保留，不因站内跳转/二次点击覆盖 */
  function getUtm() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (saved && typeof saved === 'object' && saved.utm_source) return saved;
    const fromUrl = readUrlUtm();
    if (fromUrl.utm_source) {
      try { sessionStorage.setItem(STORE_KEY, JSON.stringify(fromUrl)); } catch (e) { /* ignore */ }
      return fromUrl;
    }
    return {};
  }

  const utm = getUtm();
  const base = Object.assign({ lang: getLang(), path: location.pathname }, utm);
  try {
    if (document.referrer) base.ref = new URL(document.referrer).host.slice(0, 80);
  } catch (e) { /* ignore */ }

  /* 供站内其它脚本把已归因 UTM 透传到开局/分享链接 */
  window.MD_UTM = {
    get: getUtm,
    build: function (path) {
      const u = new URL(path || '/play/', location.href);
      const cur = getUtm();
      for (const k of UTM_KEYS) if (cur[k]) u.searchParams.set(k, cur[k]);
      return u.pathname + u.search + u.hash;
    },
    clear: function () { try { sessionStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } },
  };

  function beacon(event, extra) {
    try {
      const payload = JSON.stringify({
        events: [{
          event: event,
          sessionId: getSessionId(),
          timestamp: new Date().toISOString(),
          props: Object.assign({}, base, extra || {}),
        }],
      });
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        navigator.sendBeacon(URL_TRACK, new Blob([payload], { type: 'application/json' }));
      } else {
        fetch(URL_TRACK, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
          credentials: 'same-origin',
        }).catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }

  /* visit：每页一次，用全局标记防止重复加载时双计 */
  if (!window.__MD_HOME_VISIT_SENT) {
    window.__MD_HOME_VISIT_SENT = true;
    window.__MD_FUNNEL_VISIT_SENT = true;
    beacon('visit', {});
  }

  /* start_duel：捕获阶段监听，不 preventDefault，不阻碍 home.mjs 的跳转逻辑 */
  document.addEventListener('click', function (e) {
    let t = e.target;
    if (t && !t.closest) t = t.parentElement;
    const a = t && t.closest ? t.closest('[data-track="start_duel"]') : null;
    if (!a) return;
    beacon('start_duel', {
      entry: a.dataset.entry || 'unknown',
      mode: a.dataset.mode || '',
    });
  }, true);
})();
