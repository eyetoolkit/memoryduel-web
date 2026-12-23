/* ═══════════════════════════════════════════════════════════════
   MemoryDuel · 异步战书 /r/<id> 交互客户端（W3–4）
   ────────────────────────────────────────────────────────────────
   Worker SSR 壳（challengeOgHtml）为爬虫输出静态 OG 与首屏；浏览器加载本模块：
     · GET  /api/md/challenge/:id          读题面 + creator + 战报榜（免登录）
     · POST /api/md/challenge              发起新战书（匿名会话）
     · POST /api/md/challenge/:id/submit   交卷（服务端判分 + 逐题对比）
   🔴 红线：
     · 只在真正要发起/交卷时才 POST /api/md/session（绝不首屏就建会话）
     · 题面不含答案；判分只信服务端；同一战书同一人幂等
     · /api/md/* 只认 X-Player-ID + X-Player-Token（不读 cookie）
   ═══════════════════════════════════════════════════════════════ */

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
    badge: res.versus && res.versus.outcome === 'win' ? '🏆 ' + t('challenge.win') : null,
    grid,
    gridText: `${res.correct}/${res.total || TOTAL}`,
    cta: t('challenge.accept'),
    url: `https://www.memoryduel.com/r/${id}`,
  };
}
function shareText(id, res) {
  const vs = res.versus;
  const tail = vs ? ` (vs ${vs.creator_score})` : '';
  return `${t('challenge.title')}: ${res.score} pts · ${res.correct}/${res.total}${tail}\n${location.origin}/r/${id}`;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { return false; }
}

/* ─── 发起新战书（入口按钮调用）─── */
export async function createChallengeAndGo(opts = {}) {
  try {
    const d = await api(API, { method: 'POST', auth: true, body: { category: opts.category || 'general', lang: lang() } });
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
    renderReport(id, data, initial, questions, mePid);
    return;
  }

  /* 未完成：先展示挑战首屏 + 发起按钮 */
  function showIntro() {
    const creator = data.creator;
    el.innerHTML = header() + `<div class="ch-card">
      <span class="ch-chip">⚔️ ${esc(t('challenge.title'))}</span>
      <h1 class="ch-h1">${esc(creator ? `${creator.name} · ${creator.score} pts` : t('challenge.title'))}</h1>
      <p class="ch-sub">${esc(t('challenge.sub'))}</p>
      ${creator ? renderGrid(creator.marks) : ''}
      <div class="ch-actions">
        <button class="ch-btn" id="chStart">${esc(t('challenge.accept'))}</button>
        <button class="ch-btn secondary" id="chSendOwn">${esc(t('challenge.create'))}</button>
      </div>
      <div id="chErr" class="ch-err"></div>
    </div>` + renderBoard(data.results, data.players, mePid);
    el.querySelector('#chStart').addEventListener('click', () => runQuiz(id, questions, data, mePid, el));
    el.querySelector('#chSendOwn').addEventListener('click', () => createChallengeAndGo({ lang: lang() }));
  }
  showIntro();
}

function runQuiz(id, questions, data, mePid, el) {
  track('start_duel', { surface: 'challenge', mode: 'async', challenge_id: id, entry: 'r_landing' });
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
      track('finish_duel', { surface: 'challenge', mode: 'async', challenge_id: id, score: res.score, total: res.total, correct: res.correct, duration_ms: res.ms });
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
  const card = shareCardData(id, res, questions);
  el.innerHTML = header() + `<div class="ch-card">
      <span class="ch-chip">⚔️ ${esc(t('challenge.title'))}</span>
      <h1 class="ch-h1">${res.score} <span style="font-size:16px;color:var(--text-muted,#6B7280);font-weight:600">/ ${res.total || TOTAL}</span></h1>
      <p class="ch-sub">${res.correct}/${res.total || TOTAL} correct${res.replayed ? ' · ' + esc(t('challenge.replayed')) : ''}</p>
      ${renderGrid(res.marks)}
      ${renderVersus(res.versus)}
      <div class="ch-actions">
        <button class="ch-btn" id="chCopy">${esc(t('challenge.share_text'))}</button>
        <button class="ch-btn secondary" id="chCard">${esc(t('challenge.share_card'))}</button>
        <button class="ch-btn secondary" id="chNew">${esc(t('challenge.create'))}</button>
      </div>
      <div id="chTip" class="ch-sub" style="margin:10px 0 0"></div>
    </div>` + renderBoard(data.results || res.results, data.players || res.players, mePid)
    + `<div class="ch-foot">${esc(location.origin)}/r/${esc(id)}</div>`;

  el.querySelector('#chCopy').addEventListener('click', async () => {
    const ok = await copyText(shareText(id, res));
    el.querySelector('#chTip').textContent = ok ? t('challenge.share_done') : shareText(id, res);
    if (ok) track('share', { surface: 'challenge', type: 'text', challenge_id: id });
  });
  el.querySelector('#chCard').addEventListener('click', () => {
    try {
      const url = window.ShareCard && window.ShareCard.buildCardDataURL(card);
      if (!url) throw new Error('no_card');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'memoryduel-challenge.png';
      document.body.appendChild(a); a.click(); a.remove();
      track('share', { surface: 'challenge', type: 'card', challenge_id: id });
    } catch (_) { el.querySelector('#chTip').textContent = t('challenge.net_err'); }
  });
  el.querySelector('#chNew').addEventListener('click', () => createChallengeAndGo({ lang: lang() }));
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

window.MD_CHALLENGE = { createChallengeAndGo, mount };
