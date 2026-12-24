/* ═══════════════════════════════════════════════════════════════
   W5-2 周榜前端（2026-12-24）
   ---------------------------------------------------------------------------
   · 只读 GET /api/md/leaderboard/weekly（匿名可读；Worker 侧 5 分钟 KV 缓存）
   · 未登录/无会话：不调用任何会话创建接口（避免给访客/爬虫造 session）
     仅读取 localStorage.md_session，有就带 X-Player-ID/X-Player-Token 拿「我的名次」
   · Tab：全球 / 语言（按当前界面语言）；国家/好友/主题榜缺身份与社交数据源，
     不放置假 Tab，页脚如实说明
   · 积分口径：本周(UTC 周一至今) 每日挑战得分 + 战书得分
   ═══════════════════════════════════════════════════════════════ */

export const API_WEEKLY = '/api/md/leaderboard/weekly';

const FALLBACK = {
  'leaderboard.loading': 'Loading…',
  'leaderboard.empty': "No one is on this week's board yet. Play a match to take first place.",
  'leaderboard.err': 'Leaderboard unavailable right now.',
  'leaderboard.me_guest': "Play to join this week's board",
  'leaderboard.me_zero': 'No points this week yet',
  'leaderboard.me_ranked': '#{rank} · {points} pts this week',
  'leaderboard.me_gap': '#{rank} · {points} pts · {gap} pts to Top 100',
  'leaderboard.cta_play': 'Play now',
  'leaderboard.me': 'My rank',
  'leaderboard.tier_bronze': 'Bronze',
  'leaderboard.tier_silver': 'Silver',
  'leaderboard.tier_gold': 'Gold',
  'leaderboard.tier_platinum': 'Platinum',
  'leaderboard.tier_diamond': 'Diamond',
  'leaderboard.tier_master': 'Master',
};

export function t(key, vars) {
  const fb = FALLBACK[key] || '';
  let out = '';
  try {
    if (typeof window !== 'undefined' && window.i18n && typeof window.i18n.t === 'function') {
      out = window.i18n.t(key, vars || {}, null, fb) || '';
    }
  } catch (e) { out = ''; }
  if (!out) out = fb || key;
  if (vars && typeof out === 'string') {
    out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
  }
  return out;
}

export function currentLang() {
  let lang = 'en';
  try {
    if (typeof window !== 'undefined' && window.i18n && typeof window.i18n.getLang === 'function') lang = window.i18n.getLang();
  } catch (e) { /* ignore */ }
  if (!lang && typeof document !== 'undefined') lang = document.documentElement.lang || 'en';
  lang = String(lang || 'en').toLowerCase().slice(0, 2);
  return /^[a-z]{2}$/.test(lang) ? lang : 'en';
}

/** 纯函数：拼接周榜请求 URL（scope 仅 global/lang，非法值回退 global）。 */
export function buildWeeklyUrl({ scope = 'global', lang = 'en', limit = 100 } = {}) {
  const s = scope === 'lang' ? 'lang' : 'global';
  const l = /^[a-z]{2}$/.test(String(lang || '').toLowerCase()) ? String(lang).toLowerCase() : 'en';
  const n = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(200, Number(limit)) : 100;
  return `${API_WEEKLY}?scope=${s}&lang=${l}&limit=${n}`;
}

/** 纯函数：读取本地会话（只读，不创建）。 */
export function readSession() {
  try {
    const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem('md_session') : null;
    const c = raw ? JSON.parse(raw) : null;
    if (c && c.pid && c.token) return { pid: String(c.pid), token: String(c.token) };
  } catch (e) { /* ignore */ }
  return null;
}

/** 纯函数：把 me 渲染状态归类（guest / zero / ranked / gap）。 */
export function meSummary(me, hasSession) {
  if (!hasSession || !me) return { kind: 'guest', key: 'leaderboard.me_guest', vars: {}, cta: true };
  if (!me.rank || Number(me.points) <= 0) return { kind: 'zero', key: 'leaderboard.me_zero', vars: {}, cta: true };
  if (me.gap_to_top100 != null && Number(me.gap_to_top100) > 0) {
    return { kind: 'gap', key: 'leaderboard.me_gap', vars: { rank: me.rank, points: me.points, gap: me.gap_to_top100 }, cta: true };
  }
  return { kind: 'ranked', key: 'leaderboard.me_ranked', vars: { rank: me.rank, points: me.points }, cta: false };
}

/** 纯函数：拉取周榜（带可选会话头）。成功返回 data，失败抛错。 */
export async function fetchWeekly({ scope = 'global', lang = 'en', session = null, fetchImpl } = {}) {
  const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!f) throw new Error('fetch_unavailable');
  const headers = { Accept: 'application/json' };
  if (session && session.pid && session.token) {
    headers['X-Player-ID'] = session.pid;
    headers['X-Player-Token'] = session.token;
  }
  const r = await f(buildWeeklyUrl({ scope, lang }), { headers, credentials: 'omit' });
  const j = await r.json();
  if (!j || !j.ok || !j.data || !Array.isArray(j.data.entries)) throw new Error('bad_response');
  return j.data;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setState(doc, msg, show) {
  const e = doc.getElementById('lb-state');
  if (!e) return;
  if (show) { e.textContent = msg; e.hidden = false; } else { e.hidden = true; e.textContent = ''; }
}

function tierLabel(tier) {
  const k = String(tier || 'bronze').toLowerCase();
  const safe = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master'].includes(k) ? k : 'bronze';
  return t('leaderboard.tier_' + safe);
}

function renderRows(doc, data) {
  const body = doc.getElementById('lb-body');
  const table = doc.getElementById('lb-table');
  if (!body || !table) return;
  const meRank = data.me && data.me.rank ? Number(data.me.rank) : -1;
  body.innerHTML = data.entries.map((e, i) => {
    const rank = Number(e.rank) || (i + 1);
    const cls = [rank <= 3 ? 'top' + rank : '', rank === meRank ? 'me-row' : ''].filter(Boolean).join(' ');
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' +
      '<td class="no">' + rank + '</td>' +
      '<td class="nm">' + esc(e.name) + '</td>' +
      '<td class="tr">' + esc(tierLabel(e.tier)) + '</td>' +
      '<td class="pt">' + Number(e.points || 0) + '</td>' +
      '</tr>';
  }).join('');
  table.hidden = false;
}

function renderMe(doc, data, hasSession) {
  const el = doc.getElementById('lb-me-text');
  const cta = doc.getElementById('lb-me-cta');
  if (!el) return;
  const s = meSummary(data ? data.me : null, hasSession);
  el.textContent = t(s.key, s.vars);
  if (cta) {
    cta.hidden = !s.cta;
    if (s.cta) cta.textContent = t('leaderboard.cta_play');
  }
}

export function init() {
  if (typeof document === 'undefined') return;
  const doc = document;
  const root = doc.getElementById('lb-root');
  if (!root) return;
  const tabs = Array.from(doc.querySelectorAll('.lb-tab'));
  const lang = currentLang();
  const session = readSession();
  let scope = 'global';
  let seq = 0;

  function syncTabs() {
    tabs.forEach((b) => {
      const on = b.getAttribute('data-scope') === scope;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.classList.toggle('is-on', on);
    });
  }

  async function load() {
    const my = ++seq;
    setState(doc, t('leaderboard.loading'), true);
    const table = doc.getElementById('lb-table');
    if (table) table.hidden = true;
    try {
      const data = await fetchWeekly({ scope, lang, session });
      if (my !== seq) return; // 过期响应（快速切换 Tab）直接丢弃
      doc.querySelectorAll('.lb-week').forEach((n) => { n.textContent = t('leaderboard.week', { date: data.week }); });
      renderMe(doc, data, !!session);
      if (!data.entries.length) {
        setState(doc, t('leaderboard.empty'), true);
        return;
      }
      setState(doc, '', false);
      renderRows(doc, data);
    } catch (e) {
      if (my !== seq) return;
      setState(doc, t('leaderboard.err'), true);
      renderMe(doc, null, false);
    }
  }

  tabs.forEach((b) => b.addEventListener('click', () => {
    const next = b.getAttribute('data-scope') === 'lang' ? 'lang' : 'global';
    if (next === scope) return;
    scope = next;
    syncTabs();
    load();
  }));

  syncTabs();
  renderMe(doc, null, false);
  // 首屏前先展示「开始一局」而不是误导性的空状态
  const st = doc.getElementById('lb-state');
  if (st) { st.hidden = true; }
  load();
}

if (typeof document !== 'undefined' && document.getElementById && document.getElementById('lb-root')) {
  init();
}
