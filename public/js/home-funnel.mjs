/* ═══════════════════════════════════════════════════════════════
   MemoryDuel 首页漏斗埋点（W2-1，2026-12-23）
   ---------------------------------------------------------------------------
   只做两件事，全部复用既有 POST /api/md/track（写 D1 events 表）：
     1. visit       —— 首页加载一次，带 lang / path / ref / UTM
     2. start_duel  —— 任意 [data-track="start_duel"] 首页 CTA 点击，
                       带 entry / mode + 同一份来源维度
   这样「主 CTA 点击率」= start_duel(entry=home_hero_ai) / visit，
   可按语言与 UTM 渠道拆分（对接 W1-1 埋点 schema / W1-6 UTM 规范）。

   🔴 三条红线（沿用 daily-teaser.mjs / search.js 的教训）：
     1. 绝不在首页调 POST /api/md/session —— 首页流量最大，建会话会打爆
        RL_LIMIT_SESSION_NEW=5/分钟，直接导致全网「建房失败」；
     2. 绝不阻塞跳转 —— sendBeacon / keepalive fetch，fire-and-forget；
     3. 任何异常都吞掉 —— 装饰性埋点，挂了不能影响 hero 与开局。
   ═══════════════════════════════════════════════════════════════ */

(function initHomeFunnel() {
  const URL_TRACK = (window.API_BASE || '') + '/api/md/track';

  function getLang() {
    try {
      if (window.i18n && window.i18n.getLang) return String(window.i18n.getLang()).slice(0, 8);
    } catch (e) { /* ignore */ }
    return String(document.documentElement.lang || 'en').slice(0, 8);
  }

  const qs = new URLSearchParams(location.search);
  const base = { lang: getLang(), path: location.pathname };
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = qs.get(k);
    if (v) base[k] = v.slice(0, 80);
  }
  try {
    if (document.referrer) base.ref = new URL(document.referrer).host.slice(0, 80);
  } catch (e) { /* ignore */ }

  function beacon(event, extra) {
    try {
      const payload = JSON.stringify({
        events: [{
          event: event,
          sessionId: null,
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
    beacon('visit', {});
  }

  /* start_duel：捕获阶段监听，不 preventDefault，不阻碍 home.mjs 的跳转逻辑 */
  document.addEventListener('click', function (e) {
    let t = e.target;
    if (t && !t.closest) t = t.parentElement;
    const a = t && t.closest ? t.closest('[data-track="start_duel"]') : null;
    if (!a) return;
    beacon('start_duel', {
      entry: a.dataset.entry || 'home_unknown',
      mode: a.dataset.mode || '',
    });
  }, true);
})();
