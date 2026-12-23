/* ═══════════════════════════════════════════════════════════════
   W9-1 Duel Plus 意愿收集（2026-12-24）
   ---------------------------------------------------------------------------
   🔴 不接支付、不收款、不改共享 Worker、不建新表：
      复用既有 POST /api/md/track → D1 events(id,event,session_id,timestamp,props_json)
      · plus_view   ：页面浏览（fire-and-forget）
      · plus_intent ：意愿登记（email 可选 / perk / note 可选）
   隐私：邮箱仅在用户主动填写时写入 props_json，用于第 6 个月上线通知；
         不收集支付信息、不发营销邮件；同标签页重复提交本地去重。
   ═══════════════════════════════════════════════════════════════ */

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const PERKS = new Set(['none', 'ads', 'streak', 'history', 'weekly', 'badges']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEDUPE_KEY = 'md_plus_intent';
const URL_TRACK = ((typeof window !== 'undefined' && window.API_BASE) || '') + '/api/md/track';

const FALLBACK = {
  'plus.submitting': 'Sending…',
  'plus.ok': 'Thanks — your interest is recorded. No charge, no payment details.',
  'plus.err': 'Could not record right now. Please try again in a moment.',
  'plus.bad_email': 'Please enter a valid email address, or leave it blank.',
  'plus.dup': 'You\'ve already registered from this browser.',
};

export function t(key) {
  try {
    if (window.i18n && typeof window.i18n.t === 'function') {
      const v = window.i18n.t(key, {}, null, FALLBACK[key] || '');
      if (v) return v;
    }
  } catch (e) { /* ignore */ }
  return FALLBACK[key] || '';
}

function baseProps() {
  let lang = String(document.documentElement.lang || 'en').slice(0, 8);
  try { if (window.i18n && window.i18n.getLang) lang = String(window.i18n.getLang()).slice(0, 8); } catch (e) { /* ignore */ }
  const p = { lang, path: location.pathname, source: 'plus_page' };
  let utm = {};
  try { if (window.MD_UTM && window.MD_UTM.get) utm = window.MD_UTM.get() || {}; } catch (e) { /* ignore */ }
  if (!Object.keys(utm).length) {
    try { utm = JSON.parse(sessionStorage.getItem('md_utm') || 'null') || {}; } catch (e) { utm = {}; }
  }
  for (const k of UTM_KEYS) if (utm[k]) p[k] = utm[k];
  try { if (document.referrer) p.ref = new URL(document.referrer).host.slice(0, 80); } catch (e) { /* ignore */ }
  return p;
}

/** 纯函数：构造 plus_intent 事件 props（email 为空则不写该字段）。 */
export function buildIntentProps({ email = '', perk = 'none', note = '' } = {}) {
  const p = baseProps();
  const em = String(email || '').trim().slice(0, 160);
  if (em) p.email = em;
  p.perk = PERKS.has(perk) ? perk : 'none';
  const nt = String(note || '').trim().slice(0, 400);
  if (nt) p.note = nt;
  return p;
}

export function validateEmail(email) {
  const em = String(email || '').trim();
  return em === '' || (em.length <= 160 && EMAIL_RE.test(em));
}

/** 发送单条漏斗事件；返回是否成功落库（用于表单反馈，绝不谎报成功）。 */
export async function send(event, props) {
  try {
    const payload = JSON.stringify({
      events: [{
        event: String(event),
        sessionId: null,
        timestamp: new Date().toISOString(),
        props: Object.assign(baseProps(), props || {}),
      }],
    });
    const r = await fetch(URL_TRACK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
      credentials: 'same-origin',
    });
    if (!r.ok) return false;
    const j = await r.json();
    return !!(j && j.ok && j.count > 0);
  } catch (e) {
    return false;
  }
}

export function showMsg(msgEl, text, kind) {
  if (!msgEl) return;
  msgEl.hidden = false;
  msgEl.className = 'pl-msg ' + (kind || '');
  msgEl.textContent = text;
}

let _inited = false;

export function init() {
  if (_inited) return;
  _inited = true;
  // 浏览事件：不阻塞、不反馈
  send('plus_view').catch(function () {});

  const form = document.getElementById('plusIntentForm');
  if (!form) return;
  const emailEl = document.getElementById('plusEmail');
  const perkEl = document.getElementById('plusPerk');
  const noteEl = document.getElementById('plusNote');
  const btn = document.getElementById('plusSubmit');
  const msg = document.getElementById('plusMsg');

  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    try {
      if (sessionStorage.getItem(DEDUPE_KEY) === '1') {
        showMsg(msg, t('plus.dup'), 'err');
        return;
      }
    } catch (e) { /* ignore */ }

    const email = emailEl ? emailEl.value : '';
    if (!validateEmail(email)) {
      showMsg(msg, t('plus.bad_email'), 'err');
      if (emailEl) emailEl.focus();
      return;
    }
    const props = buildIntentProps({
      email,
      perk: perkEl ? perkEl.value : 'none',
      note: noteEl ? noteEl.value : '',
    });
    if (btn) { btn.disabled = true; showMsg(msg, t('plus.submitting'), ''); }
    const ok = await send('plus_intent', props);
    if (btn) btn.disabled = false;
    if (ok) {
      try { sessionStorage.setItem(DEDUPE_KEY, '1'); } catch (e) { /* ignore */ }
      form.reset();
      showMsg(msg, t('plus.ok'), 'ok');
    } else {
      showMsg(msg, t('plus.err'), 'err');
    }
  });
}

if (typeof document !== 'undefined' && document.getElementById && document.getElementById('plusIntentForm')) {
  init();
}
