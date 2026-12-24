/* ═══════════════════════════════════════════════════════════════
   MemoryDuel 漏斗事件统一发射器（W1-1，2026-12-23）
   ---------------------------------------------------------------------------
   Schema 兼容（不改共享 Worker、不改名、不建新表）：
     POST /api/md/track  →  D1 events(id, event, session_id, timestamp, props_json)
     G1-2 后半段：sessionId 取 sessionStorage.md_funnel_sid_v1（同标签页跨页贯通，关页失效）。
   事件（§8）：visit / start_duel / finish_duel / share / signup / daily_done / plus_view
   统一 props 基线：lang / path / ref / utm_*（读 window.MD_UTM 或 sessionStorage.md_utm）
   用法：
     import { track } from '/js/funnel-track.mjs';
     或内联脚本 window.MD_FUNNEL_TRACK('finish_duel', {...});

   🔴 红线：绝不在页面调 POST /api/md/session（限 5/分钟，会打爆建房）；
      sendBeacon / keepalive 不阻塞跳转；任何异常吞掉。
   ═══════════════════════════════════════════════════════════════ */

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const SID_KEY = 'md_funnel_sid_v1';
const SID_RE = /^[A-Za-z0-9_-]{10,64}$/;

/* sessionStorage 标签页会话 ID：跨页面共享，关闭标签页即销毁；storage 禁用时退化为页面内存值 */
function getSessionId() {
  try {
    const cached = String(window.__MD_FUNNEL_SID || '');
    if (SID_RE.test(cached)) return cached;
  } catch (e) { /* ignore */ }
  let sid = '';
  try { sid = String(window.sessionStorage.getItem(SID_KEY) || ''); } catch (e) { sid = ''; }
  if (!SID_RE.test(sid)) {
    try {
      const arr = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
      else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
      sid = 's_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      sid = 's_' + Math.random().toString(36).slice(2, 18) + Date.now().toString(36);
    }
    try { window.sessionStorage.setItem(SID_KEY, sid); } catch (e) { /* ignore */ }
  }
  try { window.__MD_FUNNEL_SID = sid; } catch (e) { /* ignore */ }
  return sid;
}
const URL_TRACK = (window.API_BASE || '') + '/api/md/track';

function readUtm() {
  try {
    if (window.MD_UTM && window.MD_UTM.get) return window.MD_UTM.get() || {};
  } catch (e) { /* ignore */ }
  try { return JSON.parse(sessionStorage.getItem('md_utm') || 'null') || {}; } catch (e) { return {}; }
}

function baseProps() {
  let lang = String(document.documentElement.lang || 'en').slice(0, 8);
  try { if (window.i18n && window.i18n.getLang) lang = String(window.i18n.getLang()).slice(0, 8); } catch (e) { /* ignore */ }
  const p = { lang, path: location.pathname };
  const utm = readUtm();
  for (const k of UTM_KEYS) if (utm[k]) p[k] = utm[k];
  try { if (document.referrer) p.ref = new URL(document.referrer).host.slice(0, 80); } catch (e) { /* ignore */ }
  return p;
}

export function track(event, props) {
  try {
    const payload = JSON.stringify({
      events: [{
        event: String(event),
        sessionId: getSessionId(),
        timestamp: new Date().toISOString(),
        props: Object.assign(baseProps(), props || {}),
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

window.MD_FUNNEL_TRACK = track;

if (typeof window !== 'undefined') window.MD_FUNNEL_SID = { get: getSessionId, key: SID_KEY };
