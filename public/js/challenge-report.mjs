/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · 异步战书 /r/<id> 交互客户端（W3–4）
   ────────────────────────────────────────────────────────────────
   Worker SSR 壳（challengeOgHtml）为爬虫输出静态 OG 与首屏；浏览器加载本模块：
     · GET  /api/md/challenge/:id          读题面 + creator + 战报榜（免登录）
     · POST /api/md/challenge              发起新战书（匿名会话）
     · POST /api/md/challenge/:id/submit   交卷（服务端判分 + 逐题对比）
     · POST /api/md/challenge/:id/revenge  一键回敬（G1-1）：同一套 10 题 + 本人已核验比分生成新战书链接
   🔴 红线：
     · 只在真正要发起/交卷时才 POST /api/md/session（绝不首屏就建会话）
     · 题面不含答案；判分只信服务端；同一战书同一人幂等
     · /api/md/* 只认 X-Player-ID + X-Player-Token（不读 cookie）
   ═══════════════════════════════════════════════════════════════ */

import { benchmarkLine, benchmarkCardLine, benchmarkBadge } from './share-benchmark.mjs?v=1';
import { platformButtonsHtml, bindPlatformButtons } from './share-platform-copy.mjs?v=1';
import { RECALL_STUDY_MS, recallEnabled, isRecallData, cardsOf, runRecallStudy, rcT } from './recall-mode.mjs?v=1';

const SESSION_KEY = 'md_session';
const API = '/api/md/challenge';
const TOTAL = 10;
const WINDOW_MS = 15000;

/* 默认英文兜底（i18n.js 尚未加载或字典缺键时） */
const EN = {
  'challenge.title': 'Knowledge Battle',
  'challenge.sub': 'Same 10 questions, 15s each · No login required',
  'challenge.accept': 'Accept the challenge →',
  'challenge.create': 'Send a challenge',
  'challenge.start': 'Start the 10-question duel',
  'challenge.creator': 'Creator',
  'challenge.board': 'Leaderboard',
  'challenge.players': '{n} players',
  'challenge.your_score': 'Your score',
  'challenge.creator_score': 'Challenge score',
  'challenge.win': 'You win!',
  'challenge.lose': 'Creator wins',
  'challenge.tie': 'It’s a tie',
  'challenge.share_text': 'Copy result',
  'challenge.share_card': 'Download card',
  'challenge.share_done': 'Copied!',
  'challenge.time': '{s}s',
  'challenge.loading': 'Loading…',
  'challenge.submitting': 'Submitting…',
  'challenge.expired': 'This challenge has expired',
  'challenge.net_err': 'Network error, please retry',
  'challenge.replayed': 'You already played this challenge',
  'challenge.back': '← Back to report',
  'challenge.home': 'MemoryDuel',
  /* G1-1 战书 2.0 复仇循环 */
  'challenge.revenge_chip': 'Rematch · Same 10 questions',
  'challenge.revenge_title': 'Send your score back to them',
  'challenge.revenge': 'Challenge them back with these 10 questions',
  'challenge.revenge_sub': 'Get your own challenge link with your score on the card — send it back and see if they can beat you. Valid 48 hours.',
  'challenge.revenge_loading': 'Creating your rematch link…',
  'challenge.revenge_ready': 'Rematch link ready! Copy and send it back to them:',
  'challenge.copy_link': 'Copy challenge link',
  'challenge.share_link': 'Share',
  'challenge.open_link': 'Open my link',
  'challenge.result_required': 'Finish these 10 questions first to unlock your rematch link.',
  'challenge.share_invite': 'I scored {score} on these 10 questions — can you beat me? Take the challenge:',
  'challenge.share_invite_reply': 'I scored {score} on these exact 10 questions. Can you beat my score? Take my rematch:',
  'challenge.pf_label': 'Share to:',
  'challenge.pf_wechat': 'WeChat',
};

function t(key, vars) {
  let s;
  try { s = typeof window.t === 'function' ? window.t(key, vars) : null; } catch (_) { s = null; }
  if (!s || s === key) {
    s = EN[key] || key;
    if (vars) for (const k of Object.keys(vars)) s = s.replace('{' + k + '}', String(vars[k]));
  }
  return s;
}
function lang() {
  try { return (window.localStorage.getItem('memoryduel_lang') || 'en').slice(0, 5); } catch (_) { return 'en'; }
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}
function readSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (s && s.pid && s.token) return { pid: s.pid, token: s.token };
  } catch (_) { /* ignore */ }
  return null;
}
function saveSession(pid, token) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ pid, token })); } catch (_) { /* ignore */ }
}
function authHeaders(cred) {
  const h = { 'Content-Type': 'application/json', 'X-Lang': lang() };
  if (cred) { h['X-Player-ID'] = cred.pid; h['X-Player-Token'] = cred.token; }
  return h;
}
let sessionPromise = null;
async function ensureSession() {
  const cur = readSession();
  if (cur) return cur;
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const r = await fetch('/api/md/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
    const b = await r.json().catch(() => ({}));
    const d = b && b.data;
    if (!r.ok || !d || !d.pid) throw new Error('session_failed');
    saveSession(d.pid, d.token);
    return { pid: d.pid, token: d.token };
  })();
  try { return await sessionPromise; } finally { sessionPromise = null; }
}
async function api(path, { method = 'GET', body, auth = false } = {}) {
  const cred = auth ? await ensureSession() : readSession();
  const r = await fetch(path, { method, headers: authHeaders(cred), body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error((b && b.error && b.error.code) || ('HTTP_' + r.status));
    err.code = (b && b.error && b.error.code) || '';
    err.msg = (b && b.error && b.error.msg) || '';
    throw err;
  }
  return b && b.data !== undefined ? b.data : b;
}
function track(event, props) {
  try { if (typeof window.MD_FUNNEL_TRACK === 'function') window.MD_FUNNEL_TRACK(event, props); } catch (_) { /* ignore */ }
}

function root() {
  let el = document.getElementById('chRoot');
  if (!el) { el = document.createElement('div'); el.id = 'chRoot'; document.body.appendChild(el); }
  return el;
}
function header() {
  return `<div class="ch-top"><a class="ch-brand" href="/">${esc(t('challenge.home'))}</a></div>`;
}

function renderBoard(results, players, mePid) {
  if (!Array.isArray(results) || !results.length) return '';
  const rows = results.slice(0, 20).map((r) => {
    const isMe = mePid && r.pid === mePid;
    return `<tr class="${isMe ? 'me' : ''}"><td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.correct}/${TOTAL}</td><td>${r.score}</td></tr>`;
  }).join('');
  return `<div class="ch-card"><h2 class="ch-h1" style="font-size:18px">${esc(t('challenge.board'))}</h2>
    <p class="ch-sub" style="margin-bottom:10px">${esc(t('challenge.players', { n: players || results.length }))}</p>
    <table class="ch-board"><thead><tr><th>#</th><th>Player</th><th>Correct</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table>
  </div>`;
}
function renderGrid(marks) {
  if (!Array.isArray(marks) || !marks.length) return '';
  const cells = marks.map((m, i) => `<div class="ch-cell ${m.ok ? 'ok' : 'no'}" title="Q${i + 1}">${m.ok ? '✓' : '✕'}</div>`).join('');
  return `<div class="ch-grid">${cells}</div>`;
}
function renderVersus(vs) {
  if (!vs) return '';
  const label = vs.outcome === 'win' ? t('challenge.win') : vs.outcome === 'lose' ? t('challenge.lose') : t('challenge.tie');
  return `<div class="ch-versus"><div>
      <div class="ch-vs-label">${esc(t('challenge.your_score'))}</div>
      <div class="ch-vs-score">${vs.my_score}</div>
    </div><div style="font-weight:800;color:var(--brand-600,#4F46E5)">${esc(label)}</div><div style="text-align:right">
      <div class="ch-vs-label">${esc(t('challenge.creator_score'))}</div>
      <div class="ch-vs-score">${vs.creator_score}</div>
    </div></div>`;
}

function shareCardData(id, res, questions) {
  const marks = res.marks || [];
  const grid = marks.slice(0, TOTAL).map((m) => !!m.ok);
  return {
    game: 'knowledge-duel',
    icon: '⚔️',
    gameName: t('challenge.title'),
    title: `${res.score} / ${(questions && questions.length) || TOTAL}`,
    subtitle: `${res.correct}/${res.total || TOTAL} correct · Knowledge Battle`,
    badge: benchmarkBadge(res.benchmark) || (res.versus && res.versus.outcome === 'win' ? '🏆 ' + t('challenge.win') : null),
    ...(benchmarkCardLine(res.benchmark) ? { metaLines: [benchmarkCardLine(res.benchmark)] } : {}),
    grid,
    gridText: `${res.correct}/${res.total || TOTAL}`,
    cta: t('challenge.accept'),
    url: `https://www.memoryduel.com/r/${id}`,
  };
}
/* 分享链接统一用规范域名（预览域/localhost 测试时生成的链接也可直接外发） */
function canonicalOrigin() {
  try {
    if (/(^|\.)memoryduel\.com$/.test(location.host)) return location.origin;
  } catch (_) { /* ignore */ }
  return 'https://www.memoryduel.com';
}
function shareText(id, res, recall = false) {
  const bm = benchmarkLine(res.benchmark);
  const lead = recall ? rcT('share_invite', { score: res.score }) : t('challenge.share_invite', { score: res.score });
  return `${lead}${bm ? '\n' + bm : ''}\n${canonicalOrigin()}/r/${id}`;
}
function revengeShareText(url, res, recall = false) {
  const bm = benchmarkLine(res.benchmark);
  const lead = recall ? rcT('share_invite_reply', { score: res.score }) : t('challenge.share_invite_reply', { score: res.score });
  return `${lead}${bm ? '\n' + bm : ''}\n${url}`;
}

/* ─── G1-1：一键回敬（服务端复制同 qids + 服务端判分的本人比分，幂等防刷）─── */
export async function createRevengeLink(id) {
  const d = await api(API + '/' + encodeURIComponent(id) + '/revenge', {
    method: 'POST', auth: true, body: { lang: lang() },
  });
  if (!d || !d.id) throw new Error('no_id');
  return d;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { return false; }
}

/* ─── 发起新战书（入口按钮调用）─── */
export async function createChallengeAndGo(opts = {}) {
  try {
    if (opts.mode === 'recall' && !recallEnabled()) return null;
    const body = { category: opts.category || 'general', lang: lang(), ...(opts.mode === 'recall' ? { mode: 'recall' } : {}) };
    const d = await api(API, { method: 'POST', auth: true, body });
    if (!d || !d.id) throw new Error('no_id');
    location.href = '/r/' + encodeURIComponent(d.id);
    return d.id;
  } catch (e) {
    alert(t(e.code === 'RATE_LIMITED' ? 'challenge.net_err' : 'challenge.net_err'));
    return null;
  }
}

/* ─── 战书答题 + 战报渲染 ─── */
async function mount(id) {
  try {
    if (!window.__MD_FUNNEL_VISIT_SENT) {
      window.__MD_FUNNEL_VISIT_SENT = true;
      window.__MD_HOME_VISIT_SENT = true; /* 防止 home-funnel.mjs 重复发 visit */
      track('visit', { surface: 'challenge', mode: 'async', challenge_id: id, entry: 'r_landing' });
    }
  } catch (_) { /* ignore */ }
  const el = root();
  el.innerHTML = `<div class="ch-card"><p class="ch-sub">${esc(t('challenge.loading'))}</p></div>`;
  let data;
  try { data = await api(API + '/' + encodeURIComponent(id)); }
  catch (e) {
    el.innerHTML = header() + `<div class="ch-card"><h1 class="ch-h1">${esc(t(e.code === 'CHALLENGE_EXPIRED' ? 'challenge.expired' : 'challenge.net_err'))}</h1></div>`;
    return;
  }
  const questions = data.questions || [];
  const mePid = (() => { const s = readSession(); return s ? s.pid : null; })();
  const initial = data.me || null;

  /* 已完成：直接渲染战报 */
  if (initial && Array.isArray(initial.marks) && initial.marks.length) {
    renderReport(id, data, Object.assign({}, initial, { benchmark: initial.benchmark || data.benchmark || null }), questions, mePid);
    return;
  }

  /* 未完成：先展示挑战首屏 + 发起按钮 */
  function showIntro() {
    const creator = data.creator;
    const recall = isRecallData(data);
    el.innerHTML = header() + `<div class="ch-card">
      <span class="ch-chip">${recall ? '🧠 ' + esc(rcT('chip')) : '⚔️ ' + esc(t('challenge.title'))}</span>
      <h1 class="ch-h1">${esc(creator ? `${creator.name} · ${creator.score} pts` : (recall ? rcT('chip') : t('challenge.title')))}</h1>
      <p class="ch-sub">${esc(recall ? rcT('sub') : t('challenge.sub'))}</p>
      ${creator ? renderGrid(creator.marks) : ''}
      <div class="ch-actions">
        <button class="ch-btn" id="chStart">${esc(recall ? rcT('start_study') : t('challenge.accept'))}</button>
        <button class="ch-btn secondary" id="chSendOwn">${esc(t('challenge.create'))}</button>
      </div>
      <div id="chErr" class="ch-err"></div>
    </div>` + renderBoard(data.results, data.players, mePid);
    el.querySelector('#chStart').addEventListener('click', () => {
      if (recall) {
        const studyCards = cardsOf(data);
        runRecallStudy(el, {
          cards: studyCards,
          studyMs: Number(data.study_ms) || RECALL_STUDY_MS,
          headerHtml: header(),
          onDone: (info) => {
            // 学习区 DOM 已被 runRecallStudy 清空，丢弃闪卡引用后才进入答题
            runQuiz(id, questions, data, mePid, el, { recall: true, studyMs: info.studyMs });
          },
        });
      } else {
        runQuiz(id, questions, data, mePid, el);
      }
    });
    el.querySelector('#chSendOwn').addEventListener('click', () => createChallengeAndGo(recall ? { lang: lang(), mode: 'recall' } : { lang: lang() }));
  }
  showIntro();
}

function runQuiz(id, questions, data, mePid, el, opts = {}) {
  const isRc = opts.recall === true || isRecallData(data);
  track('start_duel', { surface: 'challenge', mode: isRc ? 'recall' : 'async', challenge_id: id, entry: isRc ? 'recall_study_done' : 'r_landing', ...(isRc ? { study_ms: Math.round(Number(opts.studyMs) || 0) } : {}) });
  let idx = 0;
  const answers = [];
  let started = Date.now();

  function step() {
    if (idx >= questions.length) return submit();
    const q = questions[idx];
    const left = (WINDOW_MS / 1000).toFixed(1);
    el.innerHTML = header() + `<div class="ch-card">
      <div class="ch-top" style="margin-bottom:8px"><span class="ch-chip">${idx + 1} / ${questions.length}</span><span class="ch-timer" id="chTimer">${left}s</span></div>
      <div class="ch-progress"><i style="width:${Math.round(idx / questions.length * 100)}%"></i></div>
      ${isRc ? `<p class="ch-chip" id="rcQuizBanner" style="display:inline-block;margin:6px 0">🧠 ${esc(rcT('quiz_banner'))}</p>` : ''}
      <p class="ch-q">${esc(q.q)}</p>
      <div class="ch-opts">${(q.options || []).map((o, i) => `<button class="ch-opt" data-pick="${i}">${String.fromCharCode(65 + i)}. ${esc(o)}</button>`).join('')}</div>
      <div id="chErr" class="ch-err"></div>
    </div>`;
    started = Date.now();
    const timerEl = el.querySelector('#chTimer');
    const tick = setInterval(() => {
      const remain = Math.max(0, WINDOW_MS - (Date.now() - started));
      timerEl.textContent = (remain / 1000).toFixed(1) + 's';
      if (remain <= 0) finishOne(-1);
    }, 100);
    let done = false;
    function finishOne(pick) {
      if (done) return;
      done = true;
      clearInterval(tick);
      const ms = Math.min(WINDOW_MS, Math.max(0, Date.now() - started));
      answers.push({ qid: q.qid, pick, ms });
      idx++;
      step();
    }
    el.querySelectorAll('.ch-opt').forEach((b) => b.addEventListener('click', () => finishOne(Number(b.dataset.pick))));
  }
  async function submit() {
    el.innerHTML = header() + `<div class="ch-card"><p class="ch-sub">${esc(t('challenge.submitting'))}</p></div>`;
    try {
      const res = await api(API + '/' + encodeURIComponent(id) + '/submit', { method: 'POST', auth: true, body: { answers, lang: lang() } });
      track('finish_duel', { surface: 'challenge', mode: isRc ? 'recall' : 'async', challenge_id: id, score: res.score, total: res.total, correct: res.correct, duration_ms: res.ms, ...(isRc ? { study_ms: Math.round(Number(opts.studyMs) || 0) } : {}) });
      renderReport(id, Object.assign({}, data, { results: res.results, players: res.players, creator: res.creator }), res, questions, mePid);
    } catch (e) {
      el.innerHTML = header() + `<div class="ch-card"><h1 class="ch-h1">${esc(t(e.code === 'CHALLENGE_EXPIRED' ? 'challenge.expired' : 'challenge.net_err'))}</h1>
        <div class="ch-actions"><button class="ch-btn secondary" id="chBack">${esc(t('challenge.back'))}</button></div></div>`;
      el.querySelector('#chBack').addEventListener('click', () => location.reload());
    }
  }
  step();
}

function renderReport(id, data, res, questions, mePid) {
  const el = root();
  let activeShareId = id;
  const isRcReport = isRecallData(res) || isRecallData(data);
  el.innerHTML = header() + `<div class="ch-card">
      <span class="ch-chip">${isRcReport ? '🧠 ' + esc(rcT('chip')) : '⚔️ ' + esc(t('challenge.title'))}</span>
      <h1 class="ch-h1">${res.score} <span style="font-size:16px;color:var(--text-muted,#6B7280);font-weight:600">/ ${res.total || TOTAL}</span></h1>
      <p class="ch-sub">${res.correct}/${res.total || TOTAL} correct${res.replayed ? ' · ' + esc(t('challenge.replayed')) : ''}</p>
      ${renderGrid(res.marks)}
      ${benchmarkLine(res.benchmark) ? `<p id="chBenchmark" style="margin:12px 0 4px;font-weight:700;font-size:15px;color:var(--brand-600,#4F46E5)">🏆 ${esc(benchmarkLine(res.benchmark))}</p>` : ''}
      ${renderVersus(res.versus)}
      <div class="ch-rev-box" style="margin:20px 0 6px;padding:18px;border-radius:14px;border:2px solid var(--brand-600,#4F46E5);background:color-mix(in srgb, var(--brand-600,#4F46E5) 6%, transparent)">
        <span class="ch-chip">⚔️ ${esc(t('challenge.revenge_chip'))}</span>
        <h2 class="ch-h1" style="font-size:20px;margin-bottom:6px">${esc(t('challenge.revenge_title'))}</h2>
        <p class="ch-sub" style="margin-bottom:12px">${esc(t('challenge.revenge_sub'))}</p>
        <div class="ch-actions" style="margin-top:0">
          <button type="button" class="ch-btn" id="chRevenge" data-challenge-revenge="${esc(id)}">${esc(t('challenge.revenge'))} →</button>
        </div>
        <div id="chRevOut" style="margin-top:14px" hidden></div>
        <div id="chRevErr" class="ch-err" role="alert"></div>
      </div>
      <div class="ch-actions">
        <button class="ch-btn secondary" id="chCopy">${esc(t('challenge.share_text'))}</button>
        <button class="ch-btn secondary" id="chCard">${esc(t('challenge.share_card'))}</button>
        <button class="ch-btn secondary" id="chNew">${esc(t('challenge.create'))}</button>
      </div>
      <div id="chPlatformRow" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px">
        <span class="ch-sub" style="margin:0;font-size:12px">${esc(t('challenge.pf_label'))}</span>
        ${platformButtonsHtml({ className: 'ch-btn secondary', wechatLabel: t('challenge.pf_wechat') })}
      </div>
      <div id="chTip" class="ch-sub" style="margin:10px 0 0"></div>
    </div>` + renderBoard(data.results || res.results, data.players || res.players, mePid)
    + `<div class="ch-foot">${esc(location.origin)}/r/${esc(id)}</div>`;

  el.querySelector('#chCopy').addEventListener('click', async () => {
    const ok = await copyText(shareText(id, res, isRcReport));
    el.querySelector('#chTip').textContent = ok ? t('challenge.share_done') : shareText(id, res, isRcReport);
    if (ok) track('share', { surface: 'challenge', type: 'text', challenge_id: id, ...(isRcReport ? { mode: 'recall' } : {}) });
  });
  bindPlatformButtons(el.querySelector('#chPlatformRow'), () => ({
    surface: 'challenge', score: res.score, total: res.total || TOTAL, correct: res.correct,
    marks: res.marks, benchmark: res.benchmark,
    baseUrl: canonicalOrigin() + '/r/' + encodeURIComponent(activeShareId),
    lang: lang(),
  }), {
    copy: copyText,
    onTrack: (platform, ok) => {
      if (ok) track('share', { surface: 'challenge', type: 'platform_copy', platform, challenge_id: id, ...(isRcReport ? { mode: 'recall' } : {}) });
    },
  });
  el.querySelector('#chCard').addEventListener('click', () => {
    try {
      const url = window.ShareCard && window.ShareCard.buildCardDataURL(shareCardData(activeShareId, res, questions));
      if (!url) throw new Error('no_card');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'memoryduel-challenge.png';
      document.body.appendChild(a); a.click(); a.remove();
      track('share', { surface: 'challenge', type: 'card', challenge_id: id, ...(isRcReport ? { mode: 'recall' } : {}) });
    } catch (_) { el.querySelector('#chTip').textContent = t('challenge.net_err'); }
  });
  el.querySelector('#chNew').addEventListener('click', () => createChallengeAndGo(isRcReport ? { lang: lang(), mode: 'recall' } : { lang: lang() }));

  /* G1-1：一键生成回敬链接（点击才建会话/请求；成功后原地展示链接与回发工具，不强制跳走） */
  const revBtn = el.querySelector('#chRevenge');
  revBtn.addEventListener('click', async () => {
    if (revBtn.disabled) return;
    const out = el.querySelector('#chRevOut');
    const errEl = el.querySelector('#chRevErr');
    errEl.textContent = '';
    revBtn.disabled = true;
    const origLabel = revBtn.textContent;
    revBtn.textContent = t('challenge.revenge_loading');
    track('challenge_revenge_click', { surface: 'challenge', challenge_id: id });
    try {
      const d = await createRevengeLink(id);
      const path = '/r/' + encodeURIComponent(d.id);
      const url = canonicalOrigin() + path;
      out.hidden = false;
      out.innerHTML = `
        <p class="ch-sub" style="margin:0 0 8px;font-weight:700;color:var(--text,#111827)">${esc(t('challenge.revenge_ready'))}</p>
        <input type="text" readonly class="ch-rev-input" id="chRevUrl" aria-label="Challenge link" value="${esc(url)}"
          style="width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid var(--border,#E5E7EB);font:600 14px system-ui,sans-serif;margin-bottom:10px;background:var(--surface,#fff);color:inherit">
        <div class="ch-actions" style="margin-top:0">
          <button type="button" class="ch-btn" id="chRevCopy">${esc(t('challenge.copy_link'))}</button>
          <button type="button" class="ch-btn secondary" id="chRevText">${esc(t('challenge.share_text'))}</button>
          ${typeof navigator.share === 'function' ? `<button type="button" class="ch-btn secondary" id="chRevShare">${esc(t('challenge.share_link'))}</button>` : ''}
          <a class="ch-btn secondary" href="${esc(path)}">${esc(t('challenge.open_link'))}</a>
        </div>`;
      out.querySelector('#chRevUrl').addEventListener('focus', (ev) => { try { ev.target.select(); } catch (_) {} });
      out.querySelector('#chRevCopy').addEventListener('click', async () => {
        const ok = await copyText(url);
        if (!ok) { const inp = out.querySelector('#chRevUrl'); inp.focus(); inp.select(); }
        errEl.style.color = ok ? '#059669' : 'var(--text-muted,#6B7280)';
        errEl.textContent = ok ? t('challenge.share_done') : url;
        track('share', { surface: 'challenge', type: 'revenge_link', challenge_id: id, revenge_id: d.id, reused: !!d.reused });
      });
      out.querySelector('#chRevText').addEventListener('click', async () => {
        const txt = revengeShareText(url, res, isRcReport);
        const ok = await copyText(txt);
        errEl.style.color = ok ? '#059669' : 'var(--text-muted,#6B7280)';
        errEl.textContent = ok ? t('challenge.share_done') : txt;
        track('share', { surface: 'challenge', type: 'revenge_text', challenge_id: id, revenge_id: d.id });
      });
      const shareBtn = out.querySelector('#chRevShare');
      if (shareBtn) {
        shareBtn.addEventListener('click', async () => {
          try {
            await navigator.share({ title: t('challenge.title'), text: t('challenge.share_invite_reply', { score: res.score }), url });
            track('share', { surface: 'challenge', type: 'revenge_native', challenge_id: id, revenge_id: d.id });
          } catch (_) { /* 用户取消系统分享 */ }
        });
      }
      activeShareId = d.id; /* 生成回敬链接后，下载成绩卡也指向新链接 */
      track('challenge_revenge_create', { surface: 'challenge', challenge_id: id, revenge_id: d.id, reused: !!d.reused });
    } catch (e) {
      errEl.style.color = '';
      errEl.textContent = t(
        e.code === 'CHALLENGE_EXPIRED' ? 'challenge.expired'
          : (e.code === 'BAD_PARAM' && e.msg === 'result_required' ? 'challenge.result_required' : 'challenge.net_err'),
      );
    } finally {
      revBtn.disabled = false;
      revBtn.textContent = origLabel;
    }
  });
}

/* ─── 入口按钮绑定（/play/、/battle、/daily/ 等）─── */
document.querySelectorAll('[data-challenge-create]').forEach((btn) => {
  btn.addEventListener('click', (e) => { e.preventDefault(); createChallengeAndGo({ category: btn.dataset.category || 'general', lang: lang() }); });
});

/* ─── 战报页自动挂载 ─── */
const cid = document.body && document.body.getAttribute('data-challenge-id');
if (cid) {
  document.body.classList.remove('ch-nojs');
  mount(cid);
} else if (document.body) {
  document.body.classList.add('ch-nojs');
}

window.MD_CHALLENGE = { createChallengeAndGo, createRevengeLink, mount };
