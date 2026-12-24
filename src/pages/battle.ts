/**
 * MemoryDuel · Battle 页（M3 2026-10-01；公开入口 2026-10-14）
 * ────────────────────────────────────────────────────────────────
 * **两种模式，同一套引擎：**
 *
 *   A. 课堂局（教师邀请）
 *      https://memoryduel.com/?mode=battle&c=XXXXXX&tid=1
 *      home.ts 看到 ?mode=battle 会跳到本页，query 全保留。
 *      流程：检测 tid=1 → 弹代号 → ensureStudentCode(ic) 校核
 *            → 等题库加载 → 抽 10 题 → 每题 15s → reportRound 逐题上报
 *            → 终局 outcome = solved >= 6 ? 'win' : 'loss'
 *
 *   B. 公开自由局（无房码，2026-10-14 新增）
 *      https://memoryduel.com/battle/
 *      首页 Knowledge Duel 卡片与投放广告都走这条。出题 / 计时 / 判分 / 结算
 *      与课堂局完全一致，**只是不调用 reportRound**。
 *      原先无码直接跳终局并提示「从教师邀请链接进入」，导致首页导流过来
 *      是个死页面 —— 广告点进来 0 转化。这是 Knowledge Duel 不能投放的唯一卡点。
 *
 * 设计取舍：复用 quiz-data.js 的题目加载管线（同站 SEO 题库），不另起数据。
 */
import '../styles/battle.css';
import {
  isClassroom,
  urlRoomCode,
  reportRound,
  ensureStudentCode,
} from '../shared/teacher-track';

declare global {
  interface Window {
    MemoryDuelQuiz?: {
      CATEGORIES: ReadonlyArray<{ id: string; label: string }>;
      // 实际形状见下方 Question：qn/op 按语言分槽、ans 是下标
      QUESTIONS: Array<{
        cn?: string;
        diff?: number;
        qn?: Record<string, string>;
        op?: Record<string, string[]>;
        ans?: number;
        q?: string;
        options?: string[];
        _qid?: string;
        _rawLang?: string;
      }>;
      byCategory: (cat: string) => any[];
      ensureLoaded: () => Promise<{ total: number; categoriesOk: number }>;
      ready: boolean;
      getLang?: () => string;
      setLang?: (l: string) => void;
      detectLang?: () => string;
    };
  }
}

const TOTAL = 10;
const SECS_PER_Q = 15;
const PASS_THRESHOLD = 0.6;     // 60% 通过率

/** quiz-data.js 的**实际**契约（2026-10-14 修正）。
 *
 * 🔴 本页此前按一个早已废弃的形状在读：`a`（答案文本）、`opts`（选项数组）、`c`（分类）。
 *    quiz-data.js 的 `wrap()` 产出的其实是：
 *      qn: { [lang]: 题面 }   op: { [lang]: 选项[] }   ans: 正确选项**下标**(number)   cn: 分类 id
 *    于是 q.a / q.opts 全是 undefined → 掉进 `__wrong1__` 占位分支，
 *    界面上四个按钮显示 `__wrongN__` + 一个空按钮；
 *    更糟的是 `choice === correct` 恒为 false → **每一题都判错**，
 *    课堂局的 reportRound 也就把整局记成全错。
 *
 *    之所以一直没人发现：本页以前没有房码就直接跳终局（死页面），
 *    根本走不到出题这一步 —— 公开入口一开，这个休眠缺陷立刻现形。 */
interface Question {
  cn?: string;
  diff?: number;
  qn?: Record<string, string>;
  op?: Record<string, string[]>;
  ans?: number;
  q?: string;
  options?: string[];
  /** 解析：quiz-data 同时产出 ex（简）与 explain（详），取任一非空者 */
  ex?: string;
  explain?: string;
  _rawLang?: string;
}

/** 取解析：explain 优先，回退 ex；两者都空则返回空串（UI 不渲染解析块） */
function qExplain(q: Question): string {
  return String(q.explain || q.ex || '').trim();
}

/** 取题面：优先当前语言槽位，回退 raw 便捷字段 */
function qText(q: Question, lang: string): string {
  return (q.qn && q.qn[lang]) || q.q || '';
}

/** 取选项：优先当前语言槽位，回退 raw 便捷字段 */
function qOptions(q: Question, lang: string): string[] {
  const slot = q.op && q.op[lang];
  return (slot && slot.length ? slot : (q.options || [])).slice();
}

/** 当前题库语言（与 quiz-data.js 的 LANG 同步） */
function curLang(): string {
  const Q = window.MemoryDuelQuiz;
  return (Q && Q.getLang && Q.getLang()) || 'en';
}

let questions: Question[] = [];
let roomCode = '';
let startedAt = 0;
let solvedCount = 0;
let answeredCount = 0;
let timerHandle: number | null = null;
let currentIdx = 0;
/** 本题开始时刻：用于算单题耗时（复盘展示 + 与 AI 局口径一致） */
let questionStartedAt = 0;

/* 逐题复盘缓冲（2026-12-08）。
   与 tierBuf 同纪律：局内只往数组里塞，finish() 一次性渲染。
   recSeenIdx 防重入重复入账 —— onAnswer 有三条可能重入的路径
   （倒计时到点 / 用户点击 / 题库残缺直接判错），与 tierSeenIdx 同一套去重。 */
interface RoundRecord {
  idx: number;
  correct: boolean;
  /** 玩家选的选项下标；-1 = 超时或题库残缺未作答 */
  chosenIdx: number;
  correctIdx: number;
  question: string;
  chosenText: string;
  correctText: string;
  explain: string;
  ms: number;
}
const roundRecords: RoundRecord[] = [];
const recSeenIdx = new Set<number>();

/* P1-9 分品类段位缓冲：局内只往数组里塞，finish() 时一次性写 localStorage。
   tierSeenIdx 防同一题被记两次（onAnswer 可能因超时/点击并发重入）。
   规则实现与红线见 public/js/category-tiers.mjs（打包页与遗留页共用同一份）。 */
const tierBuf: Array<{ cat: string; ok: boolean }> = [];
const tierSeenIdx = new Set<number>();

/** 把本局作答一次性落盘。
 *  🔴 三条纪律：
 *    ① 只在 finish() 调一次 —— 逐题写 localStorage 在 iOS 私密模式会撞
 *       QuotaExceeded 被静默吞掉，而且写 10 次纯属浪费；
 *    ② 整段 try/catch —— 段位是纯装饰，绝不能让存储异常打断结算渲染；
 *    ③ 模块没加载成功（离线/被拦截）就静默跳过，不降级、不报错。 */
function flushTiers() {
  if (!tierBuf.length) return;
  const api = window.CategoryTiers;
  if (api) {
    try { api.record(tierBuf.slice()); } catch { /* 装饰性数据，失败即放弃 */ }
  }
  tierBuf.length = 0;
  tierSeenIdx.clear();
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

/* i18n（2026-12-16）：静态节点走 data-i18n，动态文案走 T()。
   第四参 fallback 保证词典未加载/缺键时仍显示英文而不是裸 key。 */
function T(key: string, vars?: Record<string, string | number>, fb?: string): string {
  const i = (window as any).i18n;
  if (i && typeof i.t === 'function') {
    try {
      const v = i.t(key, vars || {}, null, fb ?? key);
      if (v && v !== key) return v;
    } catch { /* fall through to English */ }
  }
  return fb ?? key;
}

/** 等 i18n 词典就绪（最多等 1.2s，超时按当前状态继续，不阻塞开局） */
function whenI18nReady(): Promise<void> {
  return new Promise((resolve) => {
    const ready = () => {
      const st = document.documentElement.getAttribute('data-i18n-ready');
      return st === 'true' || st === 'error';
    };
    if (ready()) return resolve();
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    window.addEventListener('i18n:ready', fin, { once: true });
    setTimeout(fin, 1200);
  });
}

function show(elId: string) {
  document.querySelectorAll<HTMLElement>('.bd-card').forEach((c) => (c.hidden = true));
  $(elId)?.removeAttribute('hidden');
}

function clearTimer() {
  if (timerHandle !== null) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 从题库抽 10 题：默认 general 分类；不足则跨分类补 */
function pickQuestions(): Question[] {
  const Q = window.MemoryDuelQuiz;
  if (!Q || Q.QUESTIONS.length === 0) return [];

  const curLang = (Q.getLang && Q.getLang()) || 'en';
  const general = (Q.byCategory('general') as Question[]).filter(
    (q: any) => !q._rawLang || q._rawLang === curLang,
  );
  let pool = general.slice();
  if (pool.length < TOTAL) {
    // 跨分类补足
    const ids = Q.CATEGORIES.map((c) => c.id);
    for (const id of ids) {
      if (id === 'general') continue;
      const more = (Q.byCategory(id) as Question[]).filter(
        (q: any) => !q._rawLang || q._rawLang === curLang,
      );
      pool = pool.concat(more);
      if (pool.length >= TOTAL * 2) break;
    }
  }
  return shuffle(pool).slice(0, TOTAL);
}

function renderQuestion(q: Question, idx: number) {
  const headEl = $<HTMLSpanElement>('bd-progress');
  const qEl = $<HTMLHeadingElement>('bd-question');
  const optsEl = $<HTMLDivElement>('bd-options');
  const fbEl = $<HTMLDivElement>('bd-feedback');
  if (headEl) headEl.textContent = T('bd.progress', { n: idx + 1, total: TOTAL }, `Q ${idx + 1} / ${TOTAL}`);
  if (qEl) qEl.textContent = qText(q, curLang());
  if (fbEl) { fbEl.textContent = ''; fbEl.className = 'bd-feedback'; }
  if (optsEl) optsEl.innerHTML = '';
  questionStartedAt = Date.now();

  // 倒计时
  let remaining = SECS_PER_Q;
  const tEl = $<HTMLSpanElement>('bd-timer');
  if (tEl) tEl.textContent = T('bd.seconds', { n: remaining }, `${remaining}s`);
  clearTimer();
  timerHandle = window.setInterval(() => {
    remaining -= 1;
    if (tEl) tEl.textContent = T('bd.seconds', { n: remaining }, `${remaining}s`);
    if (remaining <= 0) {
      clearTimer();
      onAnswer(false);          // 超时算错
    }
  }, 1000);

  // 🔴 选项与正确答案来自 quiz-data 的 op[lang] / ans(下标)。
  //    打乱的是**下标**而不是文本，这样正确答案的位置才是随机的，
  //    且任何时候都有且只有一个正确项。
  const opts = qOptions(q, curLang());
  const correctIdx = Number(q.ans);
  if (!opts.length || !Number.isInteger(correctIdx) || opts[correctIdx] === undefined) {
    // 题库数据不完整：宁可跳过这题，也不要再渲染 __wrongN__ 之类的占位符给用户看
    console.error('[MD] battle: malformed question', { qid: (q as any)._qid, ans: q.ans, nOpts: opts.length });
    onAnswer(false);
    return;
  }

  shuffle(opts.map((_, i) => i)).forEach((oi) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bd-opt';
    b.dataset.choice = opts[oi];
    b.dataset.oi = String(oi);
    b.textContent = opts[oi];
    b.addEventListener('click', () => onAnswer(oi === correctIdx, oi, correctIdx, opts));
    optsEl?.appendChild(b);
  });
}

/**
 * 作答结算。chosenIdx = -1 表示超时或题库残缺（未作答）。
 * 2026-12-08：新增逐题揭晓 —— 正确答案 + 解析，并写入 roundRecords 供终局复盘。
 * 复盘与解析此前只有 /train 主引擎有，本页（公开免费入口 + 课堂局）缺失，
 * 玩家答错学不到东西。
 */
function onAnswer(correct: boolean, chosenIdx = -1, correctIdx = -1, opts: string[] = []) {
  clearTimer();
  answeredCount += 1;
  if (correct) solvedCount += 1;

  const cq = questions[currentIdx];
  const explain = cq ? qExplain(cq) : '';

  /* P1-9 分品类段位（localStorage，纯展示）。
     🔴 每轮只记一次：onAnswer 有两条可能重入的路径
        （倒计时到点 + 用户点击几乎同时；题库残缺分支也会直接判错），
        用 currentIdx 去重，避免同一题算两次。
     真正的落盘在 finish()，一局一次写。 */
  if (!tierSeenIdx.has(currentIdx)) {
    tierSeenIdx.add(currentIdx);
    tierBuf.push({
      cat: String((cq && (cq.cn || (cq as { cat?: string }).cat)) || 'general'),
      ok: correct === true,
    });
  }

  /* 逐题复盘记录：与段位同一套去重纪律，避免重入写两条 */
  if (!recSeenIdx.has(currentIdx)) {
    recSeenIdx.add(currentIdx);
    roundRecords.push({
      idx: currentIdx,
      correct,
      chosenIdx,
      correctIdx,
      question: cq ? qText(cq, curLang()) : '',
      chosenText: chosenIdx >= 0 ? String(opts[chosenIdx] ?? '') : '',
      correctText: correctIdx >= 0 ? String(opts[correctIdx] ?? '') : '',
      explain,
      ms: questionStartedAt ? Date.now() - questionStartedAt : 0,
    });
  }

  // 单题上报（每题一次 round，最细粒度；后端去重靠 round 序号）
  if (roomCode) {
    reportRound(roomCode, {
      round: answeredCount,
      solved: correct,
      duration_ms: SECS_PER_Q * 1000,
    });
  }

  // 高亮选项（禁用按钮）
  document.querySelectorAll<HTMLButtonElement>('.bd-opt').forEach((b) => {
    b.setAttribute('disabled', 'true');
    const oi = Number(b.dataset.oi);
    if (correctIdx >= 0 && oi === correctIdx) b.classList.add('is-correct');
    else if (chosenIdx >= 0 && oi === chosenIdx && !correct) b.classList.add('is-wrong');
  });

  // 显示反馈：对错 + 正确答案（答错/超时时）+ 解析
  const fb = $<HTMLDivElement>('bd-feedback');
  if (fb) {
    const head = correct
      ? T('bd.correct', undefined, '✓ Correct')
      : chosenIdx < 0
        ? T('bd.time_up', undefined, '⏱ Time up')
        : T('bd.wrong', undefined, '✗ Not quite');
    const answerText = correctIdx >= 0 && opts[correctIdx] !== undefined ? escHtml(String(opts[correctIdx])) : '';
    const answer = !correct && correctIdx >= 0 && opts[correctIdx] !== undefined
      ? `<div class="bd-fb-answer">${T('bd.answer_was', { answer: answerText }, `The answer was <b>${answerText}</b>`)}</div>`
      : '';
    const ex = explain ? `<div class="bd-fb-explain">${escHtml(explain)}</div>` : '';
    fb.className = 'bd-feedback ' + (correct ? 'is-ok' : 'is-bad');
    fb.innerHTML = `<div class="bd-fb-head">${head}</div>${answer}${ex}`;
  }

  // 有解析时多留阅读时间；无解析保持原 1.4s 节奏
  const dwell = explain ? 2600 : 1400;
  setTimeout(() => {
    currentIdx += 1;
    if (currentIdx >= TOTAL) finish();
    else renderQuestion(questions[currentIdx], currentIdx);
  }, dwell);
}

/** HTML 转义：解析与选项文本来自题库，进 innerHTML 必须转义 */
function escHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

function finish() {
  clearTimer();
  /* P1-9：先落段位再渲染结算 —— 反过来一旦渲染抛错，这一局的得分就白打了。
     纯 localStorage，无网络、无并发、不会失败到影响下面任何一步。 */
  flushTiers();
  const elapsed = Date.now() - startedAt;
  const pass = solvedCount >= TOTAL * PASS_THRESHOLD;
  const outcome = pass ? 'win' : 'loss';

  // 终局汇总上报（额外 round=0 标记 'final'）
  if (roomCode) {
    reportRound(roomCode, {
      round: 0,                  // 0 = 终局汇总（服务端白名单：round 字段当前仅记录）
      solved: pass,
      duration_ms: elapsed,
      outcome,
    });
  }

  show('bd-result');
  const scoreEl = $<HTMLParagraphElement>('bd-result-score');
  const detailEl = $<HTMLParagraphElement>('bd-result-detail');
  const pct = Math.round((solvedCount / TOTAL) * 100);
  if (scoreEl) scoreEl.textContent = T('bd.score', { n: solvedCount, total: TOTAL }, `${solvedCount} / ${TOTAL} correct`);
  if (detailEl) {
    if (roomCode) {
      // 课堂局：保留教师视角文案
      detailEl.textContent = pass
        ? T('bd.class_pass', { pct }, `Pass · ${pct}% · Your teacher will see this result.`)
        : T('bd.class_fail', { pct }, `Below threshold (${pct}%) · Keep practicing!`);
    } else {
      // 公开自由局：🔴 绝不能出现 "Your teacher" —— 公开访客没有教师，
      // 那句话在投放落地页上既假又劝退。
      detailEl.textContent = pass
        ? T('bd.free_pass', { pct }, `${pct}% · Sharp. Try to beat it.`)
        : T('bd.free_fail', { pct }, `${pct}% · Play again and beat it.`);
    }
  }

  // 逐题复盘（2026-12-08）：与 /train 主引擎的 res-review 对齐
  const reviewEl = $<HTMLDetailsElement>('bd-review');
  if (reviewEl) {
    if (!roundRecords.length) {
      reviewEl.hidden = true;
    } else {
      const items = roundRecords.map((r) => {
        const mark = r.correct ? '✅' : (r.chosenIdx < 0 ? '⏱' : '❌');
        const picked = escHtml(r.chosenText);
        const rightText = escHtml(r.correctText);
        const your = r.chosenIdx < 0
          ? `<span class="bd-rv-miss">${T('bd.no_answer', undefined, 'No answer')}</span>`
          : T('bd.you', { answer: picked }, `You: <b>${picked}</b>`);
        const right = r.correct || !r.correctText
          ? ''
          : `<div class="bd-rv-right">${T('bd.answer_line', { answer: rightText }, `Answer: <b>${rightText}</b>`)}</div>`;
        const ex = r.explain ? `<div class="bd-rv-ex">${escHtml(r.explain)}</div>` : '';
        const secs = r.ms > 0 ? ` · ${(r.ms / 1000).toFixed(1)}s` : '';
        return `<li><div class="bd-rv-q">${mark} #${r.idx + 1}${secs} — ${escHtml(r.question)}</div>` +
               `<div class="bd-rv-a">${your}</div>${right}${ex}</li>`;
      }).join('');
      const body = reviewEl.querySelector('.bd-rv-list');
      if (body) body.innerHTML = items;
      reviewEl.hidden = false;
    }
  }
  /* W1-1：完局漏斗事件（复用 /api/md/track，不改 Worker schema） */
  (window as any).MD_FUNNEL_TRACK?.('finish_duel', {
    surface: 'battle', mode: roomCode ? 'room' : 'free',
    score: solvedCount, total: TOTAL, correct: solvedCount,
    duration_ms: elapsed, outcome, pct,
  });
  bindShare(solvedCount, TOTAL, pct);
}

/* W0-5：结果页「复制战绩 + 挑战链接」与 PNG 分享卡（复用 /shared/share-card.js） */
const CHALLENGE_URL = 'https://www.memoryduel.com/battle?ref=challenge';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落 textarea 兜底 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function bindShare(n: number, total: number, pct: number): void {
  const tip = $<HTMLElement>('bd-share-tip');
  const say = (msg: string) => {
    if (!tip) return;
    tip.textContent = msg;
    tip.hidden = false;
    setTimeout(() => { tip.hidden = true; }, 2600);
  };
  const shareText = T('bd.share_text',
    { n, total, pct, url: CHALLENGE_URL },
    `MemoryDuel · ${n}/${total} correct (${pct}%) · Can you beat me? ${CHALLENGE_URL}`);

  $('bd-share-copy')?.addEventListener('click', async () => {
    const ok = await copyText(shareText);
    if (ok) (window as any).MD_FUNNEL_TRACK?.('share', { surface: 'battle', type: 'text' });
    say(ok
      ? T('bd.share_copied', undefined, 'Result & challenge link copied!')
      : T('bd.share_copy_failed', undefined, 'Copy failed — please select and copy manually.'));
  });

  /* W3-4：完局后「发起战书」→ 固化 10 题并跳 /r/<id> 公开战报页 */
  $('bd-challenge')?.addEventListener('click', () => {
    const ch = (window as any).MD_CHALLENGE;
    if (ch && typeof ch.createChallengeAndGo === 'function') ch.createChallengeAndGo({ lang: document.documentElement.lang || 'en' });
  });

  $('bd-share-card')?.addEventListener('click', async () => {
    const sc = (window as any).ShareCard;
    const cv = document.createElement('canvas');
    if (sc && typeof sc.renderCard === 'function' && typeof sc.downloadCard === 'function') {
      try {
        sc.renderCard(cv, {
          game: 'knowledge-duel',
          icon: '🧠',
          gameName: T('kd_battle.complete', undefined, 'Knowledge Battle'),
          title: `${n} / ${total}`,
          subtitle: T('bd.share_card_sub', undefined, 'MemoryDuel · Knowledge Battle'),
          badge: { icon: '⚡', text: `${pct}%` },
          cta: T('bd.share_card_cta', undefined, 'Can you beat my score?'),
          metaLines: [T('bd.score', { n, total }, `${n} / ${total} correct`)],
          url: 'www.memoryduel.com/battle?ref=challenge',
        }, 'memory');
        sc.downloadCard(cv, 'memoryduel-battle.png', 'memory');
        (window as any).MD_FUNNEL_TRACK?.('share', { surface: 'battle', type: 'card' });
        say(T('bd.share_card_saved', undefined, 'Result card saved!'));
        return;
      } catch { /* 分享卡失败降级为文本复制 */ }
    }
    const ok = await copyText(shareText);
    say(ok
      ? T('bd.share_copied', undefined, 'Result & challenge link copied!')
      : T('bd.share_copy_failed', undefined, 'Copy failed — please select and copy manually.'));
  });
}

async function bootstrap() {
  await whenI18nReady();
  const ic = urlRoomCode();
  /* 2026-10-14：房码改为**可选**。
   * 原来没有 ?c= 就直接跳终局并提示「从教师邀请链接进入」—— 那是课堂场景的设计，
   * 但 Knowledge Duel 卡片在首页面向所有访客导流到本页，无码进入就变成死页面，
   * 广告点进来 0 转化。现在无码 = **公开自由练习**：照常出题、计时、判分、结算，
   * 只是不调用 reportRound（下面所有上报本来就由 if (roomCode) 守着）。 */
  roomCode = ic || '';

  if (roomCode) {
    const codeEl = $<HTMLSpanElement>('bd-code');
    if (codeEl) codeEl.textContent = roomCode;
    const roomEl = $<HTMLSpanElement>('bd-room');
    if (roomEl) roomEl.textContent = T('bd.room_label', undefined, 'Room — ');
  } else {
    const roomEl = $<HTMLSpanElement>('bd-room');
    if (roomEl) roomEl.textContent = T('bd.free_play', undefined, 'Free play');
  }

  // M3（2026-10-01）：classroom 邀请链接先弹代号（无房码的公开局不需要）
  if (roomCode && isClassroom()) {
    await ensureStudentCode(roomCode);   // 代号落 localStorage，后续 reportRound 自动取
  }

  // 等题目加载；同步 URL/站点语言（本页无 i18n，chrome 为英文，题库须跟 ?lang / storage）
  const Q = window.MemoryDuelQuiz;
  if (!Q) {
    show('bd-result');
    const s = $<HTMLParagraphElement>('bd-result-score');
    if (s) s.textContent = T('bd.quiz_fail', undefined, 'Quiz data failed to load — please refresh.');
    return;
  }
  try {
    const want = new URLSearchParams(location.search).get('lang');
    if (want && Q.setLang) Q.setLang(want);
    else if (Q.detectLang && Q.setLang) Q.setLang(Q.detectLang());
  } catch { /* ignore */ }
  try {
    await Q.ensureLoaded();
  } catch {
    /* 加载失败 → finish() 会因 questions=[] 自动跳终局 */
  }

  questions = pickQuestions();
  if (questions.length < TOTAL) {
    show('bd-result');
    const s = $<HTMLParagraphElement>('bd-result-score');
    if (s) s.textContent = roomCode
      ? T('bd.pool_short_class', { n: questions.length, total: TOTAL }, `Question pool is short (${questions.length}/${TOTAL}) — please ask your teacher.`)
      : T('bd.pool_short_free', { n: questions.length, total: TOTAL }, `Question pool is short (${questions.length}/${TOTAL}) — please try again later.`);
    return;
  }

  /* G1-2 后半段：开局漏斗埋点（与 finish() 的 finish_duel 同一 session_id 配对） */
  (window as any).MD_FUNNEL_TRACK?.('start_duel', {
    surface: 'battle', mode: roomCode ? 'room' : 'free', entry: 'battle_bootstrap',
  });
  startedAt = Date.now();
  currentIdx = 0;
  show('bd-stage');
  renderQuestion(questions[0], 0);
}

document.addEventListener('DOMContentLoaded', bootstrap);

/* 结算页「Play again」：直接重开一局。
 * 用 reload 而不是改 URL —— 课堂局要回到**同一个** ?c= 房间，
 * 公开局的 ?lang=en 也不能丢（否则题库语言会从 URL 回落到探测值）。 */
document.addEventListener('DOMContentLoaded', () => {
  $<HTMLButtonElement>('bd-replay')?.addEventListener('click', () => location.reload());
});