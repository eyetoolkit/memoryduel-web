/**
 * MemoryDuel · 知识对决（Knowledge Battle）大厅页逻辑
 * ────────────────────────────────────────────────────────────────
 * 页面模型（两层，与其余六款大厅页同构）：
 *   /games/knowledge-duel/lobby/   ← 本文件：只做「选分类 + 选模式 + 跳转」
 *        │  模式卡 href / API 调用是唯一真相
 *        ▼
 *   /train                         ← 真正的知识对决引擎（AI + 在线房间）
 *
 * 🔴 与其余六款大厅的关键差异（也是本页存在的理由）：
 *   那六款走 duel-lobby.ts（异步房码对战，服务端**没有**匹配队列与 AI），
 *   知识对决走的是**另一套**：train.html 内联引擎自带 AI 对手，
 *   且 /api/md/match/join 是真实存在的匹配端点。
 *   因此本页四个模式**全部真实可用**，不需要任何灰态占位：
 *     vs AI   → /train?mode=ai&cat=X
 *     在线匹配 → POST /api/md/match/join → poll → /train?room=CODE
 *     创建房间 → POST /api/md/room/create      → /train?room=CODE
 *     加入房间 → 校验 6 位码                    → /train?room=CODE
 *
 * 🔴 诚信铁律（2026-11-04 修订，系统修复后）：
 *   AI 局与在线房间已统一到**服务端唯一计分公式**
 *   （5~15 速度分，末题 ×2；G0-3 起 AI 局为纯练习局，不改 rating、不发币）。
 *   题目、答案、bot 作答、判分、结算全在 /api/md/duel/* 与 room.js，
 *   客户端不再持有正确答案，也不再自行判分。
 *   侧栏必须讲这套真实规则，不得再写「1 分/答对」或「~62% right」——
 *   旧文案对应的两套互斥口径已经下线。
 *
 * 本页不跑任何游戏逻辑，也不自行建房开局：建房/匹配只拿 code，
 * 真正的入局与错误态由 train.html 自己的引擎负责。
 */

/* P1-9：段位模块的类型契约（仅类型，编译后无运行时代码 —— 实现由
   /js/category-tiers.mjs 以 <script type="module"> 挂到 window.CategoryTiers）。
   🔴 不用 import 运行时值：那是 public/ 下的非打包文件，import 会把同一份规则
      再打一遍进本 chunk，两处口径迟早漂移。 */
import type { CategoryTiersApi } from '../shared/category-tiers';

/* P1-12：分享卡（Canvas 绘制 + 弹窗在 /shared/invite-card.mjs，运行时动态加载）。
   🔴 只 import 这层薄封装（~2KB），重引擎仍是 openShareCard() 内部的 import() ——
      本页不开图就不下载那 20 多 KB。 */
import { openShareCard } from '../games/share-card';
import { initViewTransitions } from '../shared/view-transition';

/* 🔴 刻意**不**用 declare global 扩展 Window：
   battle.ts 已经全局声明过 window.MemoryDuelQuiz（其 CATEGORIES 形状是 {id,label}），
   本文件若再 augment 一次，两个声明会合并成互不兼容的类型并报错
   （TS2669：非模块文件里不能 declare global；TS2339：合并后 loading/icon/en 不存在）。
   改为**局部断言**访问：既避开与 battle.ts 的全局冲突，又保留类型安全。 */
interface QuizCat { id: string; icon?: string; en?: string; [k: string]: unknown }
interface QuizApi {
  CATEGORIES?: readonly QuizCat[];
  byCategory?: (cat: string) => unknown[];
  categoryCount?: (cat: string) => number;
  loading?: () => boolean;
  ready?: boolean;
  ensureLoaded?: () => Promise<unknown>;
}
const W = window as unknown as {
  API_BASE?: string;
  i18n?: { getLang?: () => string };
  MemoryDuelQuiz?: QuizApi;
  Identity?: { current?: () => string };
  /* P1-9：分品类段位（/js/category-tiers.mjs 挂在 window 上，见同目录 d.ts）。
     没加载成功（离线/被拦截）时是 undefined —— tierBadge() 已按「不画徽章」处理。 */
  CategoryTiers?: CategoryTiersApi;
};

const POLL_MAX_MS = 15000; // W2-3：前端兜底上限（后端 8s 无人已自动 AI 兜底，正常不会走到这里）
const ROOM_CODE_RE = /^[A-Z2-9]{6}$/; // 服务端房间码格式（A-Z + 2-9，剔 I/O/0/1）

/* ─── 小工具 ─── */

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (m) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m] as string));
}

/** 当前语言：URL ?lang > i18n > en（与 train.html 的 getLang 同优先级） */
function curLang(): string {
  try {
    const u = new URLSearchParams(location.search).get('lang');
    if (u) {
      const ul = String(u).split('-')[0].toLowerCase();
      if (['en', 'zh', 'ja', 'es', 'fr', 'de'].indexOf(ul) >= 0) return ul;
    }
  } catch (_) { /* ignore */ }
  try {
    const l = W.i18n && W.i18n.getLang ? W.i18n.getLang() : '';
    if (l) return String(l).split('-')[0].toLowerCase();
  } catch (_) { /* ignore */ }
  try {
    const pm = (location.pathname || '').match(/^\/(zh|ja|de|es|fr)(\/|$)/);
    if (pm) return pm[1];
  } catch (_) { /* ignore */ }
  return 'en';
}

/** 路径语言前缀（本地化页 /zh/… 下的站内跳转要带上它） */
function langPrefix(): string {
  try {
    const pm = (location.pathname || '').match(/^\/(zh|ja|de|es|fr)(\/|$)/);
    if (pm) return '/' + pm[1];
  } catch (_) { /* ignore */ }
  return '';
}

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function setStatus(msg: string, show: boolean): void {
  const s = el<HTMLParagraphElement>('kbStatus');
  if (!s) return;
  s.hidden = !show;
  s.textContent = msg;
}

/**
 * 动态节点的译文（kbRules 内部用 innerHTML 生成，不能挂 data-i18n）。
 *
 * 🔴 2026-11-24 修：i18n 的签名是 `t(key, vars, lang, fallback)` ——
 *    **第四参才是兜底文案**，第二参是插值变量对象。
 *    旧写法 `t(key, fallback)` 把兜底串塞进了 vars 位，结果是：
 *    字典缺键（或首屏 i18n 还没加载完）时 `t()` 走不到兜底分支，
 *    屏幕上出现的是**裸 key**（如 `dl.rule_rounds`），而不是这里给的英文。
 *    这在本页静默了很久——因为正常情况下字典都在 30ms 内就位，
 *    只有慢网/被拦截/新加键这三种情况才会把裸 key 翻出来。
 */
function tr(key: string, fallback: string): string {
  try {
    const g = window as unknown as {
      __t?: (k: string, v?: unknown, l?: string, f?: string) => string;
      t?: (k: string, v?: unknown, l?: string, f?: string) => string;
    };
    const fn = g.__t || g.t;
    if (fn) {
      const v = fn(key, undefined, undefined, fallback);
      // 仍返回裸 key 说明 i18n 实现没认兜底参数 —— 自己也兜一层，绝不让裸 key 上屏
      if (typeof v === 'string' && v && v !== key) return v;
    }
  } catch (_) { /* ignore */ }
  return fallback;
}

/* ─── 会话：pid/token 由服务端签发，客户端不自造（F-010） ─── */

interface Sess { pid: string; token: string }
let sessionPromise: Promise<Sess> | null = null;

function getSession(): Promise<Sess> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async (): Promise<Sess> => {
    let s: Sess | null = null;
    try { s = JSON.parse(localStorage.getItem('md_session') || 'null') as Sess | null; } catch (_) { s = null; }
    if (s && s.pid && s.token) return s;
    const r = await fetch((W.API_BASE || '') + '/api/md/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
    });
    const j = (await r.json()) as { ok?: boolean; data?: { pid?: string; token?: string } };
    if (!j || !j.ok || !j.data || !j.data.pid) throw new Error('session failed');
    s = { pid: j.data.pid, token: j.data.token as string };
    try { localStorage.setItem('md_session', JSON.stringify(s)); } catch (_) { /* 隐私模式 */ }
    return s;
  })();
  return sessionPromise;
}

function authHeaders(s: Sess): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-Player-ID': s.pid, 'X-Player-Token': s.token };
}

/** 玩家名：取账号名，绝不回落成 'Player'（全站同名会让服务端按名字复用座位） */
function mdName(): string {
  const I = W.Identity;
  let n = (I && I.current && I.current()) || '';
  if (!n) { try { n = localStorage.getItem('mm_name') || ''; } catch (_) { n = ''; } }
  if (n) return n;
  n = 'Player-' + Math.random().toString(36).slice(2, 6);
  try { localStorage.setItem('mm_name', n); } catch (_) { /* ignore */ }
  return n;
}

/* ─── 分类网格 ───
   与首页 renderCategories 同源的 DOM 契约：
   <button class="cat cat-card" data-cat> + .ci/.cn/.cq 皮肤类 + on/selected 选中态
   两套 class 同时给：.cat/.ci/.cn/.cq 是设计稿皮肤，.cat-card/.selected 是 JS 契约。 */

let selectedCat = '';

/* 2026-11-04：三档难度终于有 UI 入口。此前全站只有 train.html 读
   ?difficulty= / sessionStorage['md-ai-diff']，没有任何按钮写入，
   所有真实玩家恒定落在 normal。 */
const DIFFS = ['easy', 'normal', 'hard'] as const;
let selectedDiff: string = 'normal';

function aiHref(): string {
  return `/train?mode=ai&cat=${encodeURIComponent(selectedCat || 'general')}` +
    `&difficulty=${encodeURIComponent(selectedDiff)}&lang=${curLang()}&from=kd`;
}

function syncAiHref(): void {
  const ai = el<HTMLAnchorElement>('kbAiBtn');
  if (ai) ai.setAttribute('href', aiHref());
}

function selectDiff(d: string): void {
  if (DIFFS.indexOf(d as typeof DIFFS[number]) < 0) return;
  selectedDiff = d;
  try { sessionStorage.setItem('md-ai-diff', d); } catch (_) { /* ignore */ }
  const grid = el<HTMLDivElement>('kbDiff');
  if (grid) grid.querySelectorAll<HTMLElement>('.kb-diff-btn').forEach((b) => {
    const on = b.dataset.diff === d;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  syncAiHref();
}

function initDiff(): void {
  let d = 'normal';
  try {
    d = String(new URLSearchParams(location.search).get('difficulty')
      || sessionStorage.getItem('md-ai-diff') || 'normal');
  } catch (_) { d = 'normal'; }
  selectedDiff = DIFFS.indexOf(d as typeof DIFFS[number]) >= 0 ? d : 'normal';
  const grid = el<HTMLDivElement>('kbDiff');
  if (grid) grid.querySelectorAll<HTMLElement>('.kb-diff-btn').forEach((b) => {
    const on = b.dataset.diff === selectedDiff;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  syncAiHref();
}

// 实时题量：服务端 /quiz/counts 返回的全分类真实总数。
// null = 尚未拉取（首渲用静态 COUNTS 兜底）；{} = 拉过但无/失败（同样退回静态）。
let liveCounts: Record<string, number> | null = null;

/** 题量显示：千分位。
    🔴 不能用 byCategory().length —— bundle 的 count 上限是 100，
    那得到的是「本次拉了多少题」，不是「题库有多少题」，恒显示 100。
    真实总数来自服务端 bundle.total（quiz-data.js 收进 COUNTS）。 */
function fmtCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 拉取实时题量（服务端 /quiz/counts，一次返回全部分类真实总数）。
   🔴 2026-11-04：Worker 的 ok() 统一包一层 `{ ok, data }`，真实 payload 在 data.counts。
   旧代码读顶层 j.counts 恒为 undefined → 实时数永远取不到，分类卡题量留空
   （P0-b 服务端给了真实数，前端却没显示）。同时兼容裸 counts，便于本地 dev。
   成功才重渲染；失败仅标记已尝试，保留首渲与静态 COUNTS，绝不误锁分类。 */
function loadLiveCounts(lang: string): void {
  type CountsResp = {
    ok?: boolean;
    counts?: Record<string, number>;
    data?: { ok?: boolean; counts?: Record<string, number> };
  };
  fetch((W.API_BASE || '') + '/api/md/quiz/counts?lang=' + encodeURIComponent(lang))
    .then((r) => r.json() as Promise<CountsResp>)
    .then((j) => {
      const counts = j && (j.counts || (j.data && j.data.counts));
      if (counts && Object.keys(counts).length) {
        liveCounts = counts;
        renderCategories();
      } else { liveCounts = {}; }
    })
    .catch(() => { liveCounts = {}; });
}

/**
 * P1-9 分品类段位徽章。
 *
 * 🔴 未定级时**也渲染一个空 span**，不是省略：分类卡是
 *    `display:flex;flex-direction:column`，少一个子元素会让「打过的分类」
 *    比「没打过的」高 19px，同一行卡片高低不齐，非常难看。
 *    空 span 带 min-height 占位，视觉上不存在、布局上稳定。
 *
 * 🔴 段位是 localStorage 里的两个整数，用户 F12 就能改成钻石 ——
 *    所以这里**只画徽章**，绝不用它排序、推荐、限制难度或影响匹配。
 */
function tierBadge(cat: string, lang: string): string {
  const api = W.CategoryTiers;
  if (!api) return '<span class="ct" aria-hidden="true"></span>';
  try {
    const b = api.badge(cat, lang);
    if (b.idx < 0 || !b.text) return '<span class="ct" aria-hidden="true"></span>';
    return `<span class="ct tier-${esc(b.key)}" title="${esc(b.title)}">${esc(b.text)}</span>`;
  } catch (_) {
    return '<span class="ct" aria-hidden="true"></span>';
  }
}

/**
 * 选中分类的段位摘要（给 #kbSelNote 用）。未定级返回空串 ——
 * 这里不放「未定级」三个字：它会和「Pick a category to start」抢注意力，
 * 而玩家真正需要的是「打几局就有了」的引导，那句在徽章的 title 里。
 */
function tierNote(cat: string, lang: string): string {
  const api = W.CategoryTiers;
  if (!api) return '';
  try {
    const b = api.badge(cat, lang);
    if (b.idx < 0) return '';
    const st = api.stat(cat);
    return `${b.text} ${Math.round(st.acc * 100)}%`;
  } catch (_) {
    return '';
  }
}

function renderCategories(): void {
  const grid = el<HTMLDivElement>('catGrid');
  const Q = W.MemoryDuelQuiz;
  if (!grid || !Q || !Q.CATEGORIES) return;

  const cats = Q.CATEGORIES;
  const lang = curLang();
  // 🔴 实时 count 优先于静态快照：liveCounts 到位后覆盖 COUNTS（daily-topup 每日增量，
  // 静态会漂移）；未取到（pending）时退回静态 COUNTS（仍是真实数，只是可能略旧）；
  // 两者皆无才留空——绝不在数据未到时误锁或闪「No questions yet」。
  const resolved = liveCounts !== null;
  const countFor = (c: QuizCat): number => {
    if (liveCounts && liveCounts[c.id] != null) return liveCounts[c.id];
    const total = Q.categoryCount ? Q.categoryCount(c.id) : 0;
    if (total) return total;
    return Q.byCategory ? (Q.byCategory(c.id) || []).length : 0;
  };

  grid.innerHTML = cats.map((c) => {
    const count = countFor(c);
    const raw = c[lang];
    const name = typeof raw === 'string' && raw ? raw : (c.en || c.id);
    const countText = count > 0 ? fmtCount(count) : (resolved ? tr('lobby_ui.no_questions', 'No questions yet') : '');
    const noQ = resolved && count === 0;
    return `<button class="cat cat-card${noQ ? ' locked' : ''}" data-cat="${esc(c.id)}"${
      noQ ? ' disabled' : ''} role="radio" aria-checked="false">
        <span class="ci cat-icon" aria-hidden="true">${categoryIconSvg(String(c.id || ''))}</span>
        <span class="cn cat-name">${esc(name)}</span>
        <span class="cq cat-count">${esc(countText)}</span>${
        tierBadge(c.id, lang)}
      </button>`;
  }).join('');

  // 保持已选（若该分类仍可用），否则落到第一个可用分类
  let target = grid.querySelector<HTMLElement>(`.cat[data-cat="${selectedCat}"]:not([disabled])`);
  if (!target) target = grid.querySelector<HTMLElement>('.cat:not([disabled])');
  if (target) selectCat(target);
}

function selectCat(card: HTMLElement): void {
  const grid = el<HTMLDivElement>('catGrid');
  if (!grid) return;
  grid.querySelectorAll<HTMLElement>('.cat').forEach((x) => {
    x.classList.remove('on', 'selected');
    x.setAttribute('aria-checked', 'false');
  });
  card.classList.add('on', 'selected');
  card.setAttribute('aria-checked', 'true');
  selectedCat = card.dataset.cat || '';

  // vs AI 卡：href 随选中分类 + 难度回填（无 JS 时也能落到默认分类开打）
  syncAiHref();
  const note = el<HTMLElement>('kbSelNote');
  const nm = card.querySelector('.cn');
  if (note && nm) {
    const tier = tierNote(selectedCat, curLang());
    note.textContent = `${nm.textContent || selectedCat}${tier ? ' · ' + tier : ''}` +
      tr('lobby_ui.note_suffix', ' · 10 questions · 15s each');
  }
}

/* ─── 在线匹配（真实端点：join → poll） ─── */

let matchCancelled = false;

/* W2-3：匹配过程始终展示真实可选项，绝不让用户空等。
   后端 /api/md/match/poll 8s 无人会自动 AI 兜底；这里给的是「不必等满 8s」的主动出口。
   影子对手(W10-1) 与 生成战书(W3-1) 后端就绪前不挂死按钮。 */
function showMatchFallback(show: boolean): void {
  const fb = el<HTMLElement>('kbMatchFallback');
  if (fb) fb.hidden = !show;
  if (show) {
    const ai = el<HTMLAnchorElement>('kbFbAi');
    if (ai) ai.href = `${langPrefix()}/train?mode=ai&cat=${encodeURIComponent(selectedCat || 'general')}`;
  }
}

function cancelMatch(): void {
  matchCancelled = true;
  showMatchFallback(false);
  setStatus('', false);
  const btn = el<HTMLButtonElement>('kbMatchBtn');
  if (btn) delete btn.dataset.busy;
}

function startMatch(): void {
  const btn = el<HTMLButtonElement>('kbMatchBtn');
  if (!btn || btn.dataset.busy) return;
  btn.dataset.busy = '1';
  matchCancelled = false;
  showMatchFallback(true);
  setStatus(tr('lobby_ui.status_matching', '⏳ Matching…'), true);

  getSession().then((s) =>
    fetch((W.API_BASE || '') + '/api/md/match/join', {
      method: 'POST', headers: authHeaders(s),
      body: JSON.stringify({ category: selectedCat || 'general', name: mdName() }),
    })
      .then((r) => r.json() as Promise<{ ok?: boolean; data?: { code?: string; matchId?: string; ai?: boolean; aiName?: string | null } }>)
      .then((j) => {
        if (j.ok && j.data && j.data.code) {
          goToRoom(j.data.code, !!j.data.ai, j.data.aiName || '');
          return;
        }
        if (j.ok && j.data && j.data.matchId) {
          pollMatch(j.data.matchId, s, Date.now(), 0);
          return;
        }
        throw new Error('failed');
      })
      .catch((e: Error) => {
        setStatus('❌ ' + (e.message || tr('lobby_ui.status_match_failed', 'Match failed')), true);
        showMatchFallback(true);
        delete btn.dataset.busy;
      })
  ).catch((e: Error) => {
    setStatus('❌ ' + (e.message || tr('lobby_ui.status_session_failed', 'Session failed')), true);
    showMatchFallback(true);
    delete btn.dataset.busy;
  });
}

function pollMatch(matchId: string, s: Sess, startedAt: number, attempt: number): void {
  const btn = el<HTMLButtonElement>('kbMatchBtn');
  if (matchCancelled) return;
  if (Date.now() - startedAt > POLL_MAX_MS) {
    setStatus(tr('lobby_ui.status_no_opponent', '⏰ No opponent right now — try vs AI or a private room.'), true);
    showMatchFallback(true);
    if (btn) delete btn.dataset.busy;
    return;
  }
  fetch((W.API_BASE || '') + '/api/md/match/poll?matchId=' + encodeURIComponent(matchId), {
    headers: authHeaders(s),
  })
    .then((r) => r.json() as Promise<{ ok?: boolean; data?: { code?: string; ai?: boolean; aiName?: string | null } }>)
    .then((j) => {
      if (j.ok && j.data && j.data.code) {
        goToRoom(j.data.code, !!j.data.ai, j.data.aiName || '');
        return;
      }
      setStatus(tr('lobby_ui.status_waiting', '⏳ Waiting for opponent…'), true);
      const delay = attempt < 3 ? 2000 : (attempt < 6 ? 3000 : 5000); // 退避 2s→3s→5s
      setTimeout(() => pollMatch(matchId, s, startedAt, attempt + 1), delay);
    })
    .catch(() => {
      setStatus(tr('lobby_ui.status_conn_err', '❌ Connection error'), true);
      showMatchFallback(true);
      if (btn) delete btn.dataset.busy;
    });
}

/* 2026-11-04 P1-1：服务端 /match/poll 在 8s 无人时返回 ai:true。
   此前 pollMatch() 只判 j.data.code，把 AI 兜底当成真人配对报「Matched!」，
   首页还写「水平相近的真人玩家」。现在必须明示，并给 1.4s 让玩家看到。 */
function goToRoom(code: string, isAi: boolean, aiName: string): void {
  showMatchFallback(false);
  const url = `${langPrefix()}/train?room=${encodeURIComponent(code)}&lang=${curLang()}&from=kd` + (isAi ? '&ai=1' : '');
  if (isAi) {
    setStatus('🤖 ' + tr('dl.match_ai_fallback', 'No players online — an AI rival has been arranged.')
      + (aiName ? ' (' + aiName + ')' : ''), true);
    setTimeout(() => { location.href = url; }, 1400);
    return;
  }
  setStatus('✅ ' + tr('dl.match_real', 'Matched with a real player! Joining room…'), true);
  location.href = url;
}

/* ═══════════════════════════════════════════════════════════════════
   P1-12 · 「战书」卡片（2026-11-24）
   ───────────────────────────────────────────────────────────────────
   建房成功后**不再**立刻 location.href 进 train.html。旧行为的问题是：
   房主自己一眼都没看到那个 6 位码，想把码发给朋友还得退回大厅、
   或者从对局页地址栏里手抄 —— 「异步约战」最关键的这一步（把码递出去）
   在 UI 上是完全缺失的。现在改成先出这张卡。

   🔴 房主停留在这张卡上时**必须盯房间**：好友一 join 房间就满员，
      服务端 autoStartIfFull() 会就地开局（worker index.js handleRoom），
      房主不在场的话，十道题的时间会在他看卡片时被白白扣光。
      所以 watchWarRoom() 一旦看到满员/playing，立刻把人送进对局。

   🔴 短链 /j/CODE 只是**分享用**的入口；卡片上的二维码仍然指向
      /train?room=CODE（二维码由 /api/md/qr 服务端渲染，见 share-card.ts
      的 qrSrcOf）。两条路径落到同一个房间，短链失效也不影响扫码。
   ═══════════════════════════════════════════════════════════════════ */

/** 短链前缀：memoryduel.com/j/CODE → CF Pages `_redirects` 302 → /train?room=CODE（一跳直达）。
    🔴 只在这里定义一次：卡片正文、复制按钮、系统分享、二维码全部由 shareUrl() 派生。
       将来若要回退成长链（/train?room=），改这一个常量即可。 */
const SHARE_PATH = '/j/';

const WAR_POLL_MS = 2500;          // 房间轮询间隔（好友一进来最多 2.5s 后房主就被送走）
const WAR_MAX_MS = 10 * 60 * 1000; // 最多盯 10 分钟，之后停止，绝不无限空转

let warCode = '';
let warTimer: number | null = null;
let warClosed = false;             // true = 已进对局/已放弃，后续回调一律早退

function shareUrl(code: string): string {
  return location.origin + SHARE_PATH + encodeURIComponent(code);
}

/** 复制文本。Clipboard API 要求安全上下文（https）且 iOS 上必须在用户手势内同步发起；
    不可用时退回 execCommand —— 微信内置浏览器里这条老路仍是主力。 */
function copyText(text: string): Promise<boolean> {
  const nav = navigator as Navigator & { clipboard?: { writeText?: (t: string) => Promise<void> } };
  if (nav.clipboard && typeof nav.clipboard.writeText === 'function') {
    // 有的 WebView 里 clipboard.writeText 存在但会 reject，必须接住再走老路
    return nav.clipboard.writeText(text).then(() => true).catch(() => legacyCopy(text));
  }
  return Promise.resolve(legacyCopy(text));
}

function legacyCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    // 不能 display:none —— 那样选不中；移出视口但保持可选中
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const okDone = document.execCommand('copy');
    document.body.removeChild(ta);
    return okDone;
  } catch (_) {
    return false;
  }
}

function stopWarWatch(): void {
  if (warTimer !== null) {
    clearTimeout(warTimer);
    warTimer = null;
  }
}

/** 卡片上的一次性反馈（复制成功/失败）。与「等好友」那行分开，
    否则复制提示会把等待状态顶掉，玩家会以为房间没在等。 */
function warMsg(msg: string, show: boolean): void {
  const m = el<HTMLParagraphElement>('kbWarMsg');
  if (!m) return;
  m.hidden = !show;
  if (show) m.textContent = msg;
}

function warWait(msg: string, show: boolean): void {
  const w = el<HTMLParagraphElement>('kbWarWait');
  if (!w) return;
  w.hidden = !show;
  if (show) w.textContent = msg;
}

function enterRoom(code: string): void {
  warClosed = true;
  stopWarWatch();
  location.href = `${langPrefix()}/train?room=${encodeURIComponent(code)}&lang=${curLang()}&from=kd`;
}

/**
 * 盯房间：好友进来（满员）或房间已开局，就把房主送进对局。
 * 🔴 判「满员」而不只是判 status === 'playing'：autoStartIfFull 是好友
 *    join 的**副作用**，status 的翻转要晚一次往返；先看人数能把房主
 *    早 1 个 RTT 送走，少丢第一题的时间。
 */
function watchWarRoom(s: Sess, code: string, startedAt: number): void {
  if (warClosed) return;
  if (Date.now() - startedAt > WAR_MAX_MS) { stopWarWatch(); return; }

  warTimer = window.setTimeout(() => {
    if (warClosed) return;
    fetch((W.API_BASE || '') + '/api/md/room/status?code=' + encodeURIComponent(code), {
      headers: authHeaders(s),
    })
      .then((r) => r.json() as Promise<{
        ok?: boolean;
        data?: { status?: string; players?: Array<{ pid?: string }> };
      }>)
      .then((j) => {
        if (warClosed) return;
        // 房间没了 / 会话过期：静默停表。这里不弹错，房主还能点「先开始」重试
        if (!j || !j.ok || !j.data) { stopWarWatch(); return; }
        const d = j.data;
        const seated = (d.players || []).length;
        if (d.status === 'playing' || d.status === 'finished' || seated >= 2) {
          warWait(tr('game.started', 'Game started'), true);
          enterRoom(code);
          return;
        }
        watchWarRoom(s, code, startedAt);
      })
      .catch(() => { if (!warClosed) watchWarRoom(s, code, startedAt); });
  }, WAR_POLL_MS);
}

function showWarCard(code: string, s: Sess): void {
  warCode = code;
  warClosed = false;

  const card = el<HTMLElement>('kbWar');
  const codeEl = el<HTMLElement>('kbWarCode');
  const linkEl = el<HTMLElement>('kbWarLink');
  const startEl = el<HTMLAnchorElement>('kbWarStart');
  const shareBtn = el<HTMLButtonElement>('kbWarShare');
  const url = shareUrl(code);

  if (codeEl) codeEl.textContent = code;
  if (linkEl) linkEl.textContent = url.replace(/^https?:\/\//, '');
  if (startEl) {
    startEl.setAttribute('href', `/train?room=${encodeURIComponent(code)}&lang=${curLang()}`);
  }

  /* 系统分享面板（手机上是微信/WhatsApp 的「发送给…」原生面板）：
     只在 navigator.share 真存在时显示这个按钮 —— 留一个点了没反应的
     按钮，比不放按钮更伤信任。 */
  if (shareBtn) {
    const canShare = typeof (navigator as Navigator & { share?: unknown }).share === 'function';
    shareBtn.hidden = !canShare;
  }

  warMsg('', false);
  warWait(tr('home.duel_waiting', 'Waiting for opponent to join…'), true);

  if (card) {
    card.hidden = false;
    try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { /* 老浏览器忽略平滑 */ }
    /* 焦点送到卡片上（tabindex="-1"），屏幕阅读器会先读标题与房码，
       而不是从页面顶部开始念整页。 */
    try { card.focus(); } catch (_) { /* ignore */ }
  }

  watchWarRoom(s, code, Date.now());
}

function warCopy(): void {
  if (!warCode) return;
  const btn = el<HTMLButtonElement>('kbWarCopy');
  copyText(shareUrl(warCode)).then((okDone) => {
    warMsg(okDone ? tr('md.share_copied', 'Link copied') : tr('md.share_copy_failed', 'Copy failed'), true);
    if (!okDone) {
      /* 复制失败时退无可退：把码选中，让玩家长按/⌘C ——
         总比"点了没反应"强。 */
      const codeEl = el<HTMLElement>('kbWarCode');
      if (codeEl && window.getSelection) {
        try {
          const range = document.createRange();
          range.selectNodeContents(codeEl);
          const sel = window.getSelection();
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        } catch (_) { /* ignore */ }
      }
    }
    if (btn) btn.blur();
    window.setTimeout(() => warMsg('', false), 2000);
  });
}

function warShare(): void {
  if (!warCode) return;
  const nav = navigator as Navigator & {
    share?: (d: { title?: string; text?: string; url?: string }) => Promise<void>;
  };
  if (typeof nav.share !== 'function') return;
  nav.share({
    title: tr('dl.war_title', 'Your challenge is ready'),
    text: tr('md.share_scan_sub', 'Invite a friend to your duel'),
    url: shareUrl(warCode),
  }).catch(() => { /* 用户取消分享不是错误，静默 */ });
}

/** 「存成图片」：复用 share-card.ts（与六款记忆对战同一套 Canvas 引擎）。 */
function warImage(): void {
  if (!warCode) return;
  void openShareCard({
    tone: 'amber',
    title: tr('md.share_invite_title', 'Invite a friend'),
    subtitle: 'Knowledge Battle · ' + warCode,
    big: warCode,
    bigLabel: tr('md.share_room_code', 'Room code'),
    stats: [
      [tr('md.share_stat_game', 'Game'), 'Knowledge Battle'],
      [tr('md.share_stat_status', 'Status'), tr('md.share_stat_waiting', 'Waiting')],
      [tr('md.share_stat_mode', 'Mode'), tr('md.share_stat_1v1', '1 v 1')],
    ],
    /* 🔴 url 用短链（卡片上印的、复制出来的是同一串），
       qrGame='quiz' 让 worker /api/md/qr 画知识对决的二维码 ——
       它与短链落到同一个房间（规范地址 /train?room=CODE）。 */
    url: shareUrl(warCode),
    qrGame: 'quiz',
  }).catch(() => { /* 引擎被拦/离线：卡片本身仍可复制链接，不影响分享主路径 */ });
}

/* ─── 建房 / 加房 ─── */

function createRoom(): void {
  const btn = el<HTMLButtonElement>('kbCreateBtn');
  if (!btn || btn.dataset.busy) return;
  btn.dataset.busy = '1';
  setStatus(tr('lobby_ui.status_create', '⏳ Creating room…'), true);

  getSession().then((s) =>
    fetch((W.API_BASE || '') + '/api/md/room/create', {
      method: 'POST', headers: authHeaders(s),
      /* 2026-11-04：补上 category。此前 createRoom() 不传，房间静默回落 general，
         玩家在大厅选的分类白选。 */
      body: JSON.stringify({ mode: '1v1', rounds: 10, maxPlayers: 2, category: selectedCat || 'general' }),
    })
      .then((r) => r.json() as Promise<{ ok?: boolean; data?: { code?: string } }>)
      .then((j) => {
        if (j.ok && j.data && j.data.code) {
          /* 🔴 P1-12：**不跳转**。先把房码摆出来让人分享，
             再给一个「先开始」的入口。旧行为是就地 location.href，
             房主连自己房间的码是什么都不知道，约战链路在这里断掉。 */
          setStatus('', false);
          delete btn.dataset.busy;
          showWarCard(String(j.data.code), s);
          return;
        }
        throw new Error('failed');
      })
      .catch((e: Error) => {
        setStatus('❌ ' + tr('lobby_ui.status_create_failed', 'Create room failed: ') + (e.message || tr('lobby_ui.network_error', 'network error')) + tr('lobby_ui.retry_hint', '. Please retry.'), true);
        delete btn.dataset.busy;
      })
  ).catch((e: Error) => {
    setStatus('❌ ' + (e.message || tr('lobby_ui.status_session_failed', 'Session failed')), true);
    delete btn.dataset.busy;
  });
}

function joinRoom(): void {
  const input = el<HTMLInputElement>('kbRoomInput');
  const err = el<HTMLParagraphElement>('kbRoomErr');
  if (!input) return;
  const code = String(input.value || '').trim().toUpperCase();
  // 只接受服务端房间码格式；伪造码直接报错，不浪费一次网络往返
  if (!ROOM_CODE_RE.test(code)) {
    if (err) err.hidden = false;
    input.focus();
    return;
  }
  if (err) err.hidden = true;
  location.href = `${langPrefix()}/train?room=${encodeURIComponent(code)}&lang=${curLang()}`;
}

const CATEGORY_PATHS: Record<string, string> = {
  science: 'flask',
  history: 'landmark',
  geography: 'globe',
  sports: 'ball',
  movies: 'film',
  tech: 'laptop',
  culture: 'palette',
  general: 'brain',
  games: 'gamepad',
  music: 'music',
  nature: 'leaf',
  arts: 'frame',
};

const ICON_BODY: Record<string, string> = {
  flask: '<path d="M9 3h6M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3"/><path d="M7 15h10"/>',
  landmark: '<path d="M3 21h18M4 10h16M12 3l9 5H3l9-5ZM6 10v11M10 10v11M14 10v11M18 10v11"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="m12 7 4.5 3.3-1.7 5.2H9.2l-1.7-5.2L12 7ZM12 3v4M4.5 9l3 1.3M5.7 18.5l2.5-3M18.3 18.5l-2.5-3M19.5 9l-3 1.3"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 7h4M3 12h4M3 17h4M17 7h4M17 12h4M17 17h4"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2a10 10 0 0 0 0 20 2.5 2.5 0 0 0 2.5-2.5c0-.6-.2-1.2-.6-1.6-.4-.4-.6-.9-.6-1.4a2.5 2.5 0 0 1 2.5-2.5H18a4 4 0 0 0 4-4c0-4.4-4.5-8-10-8Z"/>',
  brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M12 5v13"/>',
  gamepad: '<rect x="2" y="6" width="20" height="12" rx="5"/><path d="M7 10v4M5 12h4M15 11h.01M18 13h.01"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
  frame: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4"/><circle cx="9" cy="13" r=".6"/><circle cx="15" cy="13" r=".6"/><path d="M9 17h6"/>',
};

function lineIcon(id: string, size = 22): string {
  const body = ICON_BODY[id] || ICON_BODY.brain;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="stroke-width:1.75px;display:block">${body}</svg>`;
}

function categoryIconSvg(catId: string): string {
  const key = CATEGORY_PATHS[catId] || 'brain';
  return lineIcon(key, 22);
}

/* ─── 侧栏规则：只讲本游戏真实的规则 ─── */

function renderRules(): void {
  const host = el<HTMLDivElement>('kbRules');
  if (!host) return;
  const rows: Array<[string, string]> = [
    [lineIcon('target', 18), tr('dl.rule_rounds', '10 questions per duel')],
    [lineIcon('clock', 18), tr('dl.rule_time', '15 seconds per question')],
    [lineIcon('check', 18), tr('dl.rule_score', 'Correct = 5–15 pts by speed, final question ×2')],
    [lineIcon('bot', 18), tr('dl.rule_ai', 'vs AI: unranked practice — never changes rating')],
    [lineIcon('globe', 18), tr('dl.rule_online', 'Online: human-vs-human quiz rooms move rating (AI fallback does not)')],
  ];
  host.innerHTML = rows
    .map(([icoSvg, nm]) => `<div class="dc-side-row"><span class="ico" aria-hidden="true">${icoSvg}</span><span class="nm">${esc(nm)}</span></div>`)
    .join('');
}

/* ─── 装配 ─── */

function main(): void {
  initDiff();
  renderRules();

  // 题库异步到位后重渲染（补题量）；quiz-data.js 是 defer，可能晚于本模块
  const Q = W.MemoryDuelQuiz;
  if (Q && Q.CATEGORIES) renderCategories();

  window.addEventListener('memoryduel-quiz-ready', () => renderCategories());
  window.addEventListener('memoryduel-ready', () => renderCategories());

  if (Q && !Q.ready && Q.ensureLoaded) {
    Q.ensureLoaded().then(() => renderCategories()).catch(() => { /* 题量留空即可 */ });
  }

  // 实时题量：首渲后异步拉 /quiz/counts 覆盖静态快照（daily-topup 每日增量，静态会漂移）
  loadLiveCounts(curLang());
  // 语言切换（site-header/sidebar 派发 langchange）：题量 + 分类名一起刷新
  window.addEventListener('langchange', (e: Event) => {
    const d = (e as CustomEvent<{ lang?: string }>).detail;
    loadLiveCounts(d && d.lang ? String(d.lang).split('-')[0].toLowerCase() : curLang());
    renderCategories();
    renderRules();
    syncAiHref();
  });

  const grid = el<HTMLDivElement>('catGrid');
  if (grid) {
    grid.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.cat, .cat-card');
      if (!card || (card as HTMLButtonElement).disabled) return;
      selectCat(card);
    });
  }

  const diffGrid = el<HTMLDivElement>('kbDiff');
  if (diffGrid) diffGrid.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.kb-diff-btn');
    if (btn && btn.dataset.diff) selectDiff(btn.dataset.diff);
  });

  el<HTMLButtonElement>('kbMatchBtn')?.addEventListener('click', startMatch);
  /* W2-3：匹配兜底三选一（AI 陪练是 <a> 直接跳转，这里只绑「约战好友」与「取消」） */
  el<HTMLButtonElement>('kbFbCreate')?.addEventListener('click', () => {
    cancelMatch();
    createRoom();
  });
  el<HTMLButtonElement>('kbFbCancel')?.addEventListener('click', cancelMatch);
  el<HTMLButtonElement>('kbCreateBtn')?.addEventListener('click', createRoom);
  el<HTMLButtonElement>('kbJoinBtn')?.addEventListener('click', joinRoom);

  /* P1-12 战书卡：复制 / 系统分享 / 存图 / 先开始。
     「先开始」是 <a href>，这里只负责停表 —— 点了就别再轮询房间，
     否则导航过程中还可能触发一次 enterRoom() 造成二次跳转。 */
  el<HTMLButtonElement>('kbWarCopy')?.addEventListener('click', warCopy);
  el<HTMLButtonElement>('kbWarShare')?.addEventListener('click', warShare);
  el<HTMLButtonElement>('kbWarImg')?.addEventListener('click', warImage);
  el<HTMLAnchorElement>('kbWarStart')?.addEventListener('click', () => {
    warClosed = true;
    stopWarWatch();
  });

  /* P1-9：从对局页按「返回大厅」走 bfcache 回来时，DOM 会被原样复活 ——
     段位徽章还是开局前的旧值。pageshow(persisted) 是唯一可靠信号：
     DOMContentLoaded 不会重跑，visibilitychange 也不一定触发。 */
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) renderCategories();
  });


  // 房间码输入：回车即加入 + 输入时清错误
  const input = el<HTMLInputElement>('kbRoomInput');
  if (input) {
    input.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') joinRoom();
    });
    input.addEventListener('input', () => {
      const err = el<HTMLParagraphElement>('kbRoomErr');
      if (err) err.hidden = true;
    });
  }
}

initViewTransitions();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
