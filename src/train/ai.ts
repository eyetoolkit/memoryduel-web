/**
 * P1-1：AI 对决与本地降级练习编排（DOM / 定时器 / 网络副作用层）。
 * 所有纯状态迁移委托给 state.ts 的 battleReducer；计分与降级结算委托给 score.ts 纯函数。
 */
import { $id, T, zhOnly, getLang, shuffleArr, escHtml } from './i18n.ts';
import { arenaEnabled, cat, params } from './config.ts';
import { playSfx } from '../shared/sfx.ts';
import {
  TOTAL_ROUNDS, PER_QUESTION_MS, STREAK_FIRE_AT, streakStep, scoreAt, isFinalRound,
  localStreakBefore, computePracticeResult, FINAL_MULT,
} from './score.ts';
import { createBattleState, battleReducer, flushTiers, markTier, resetTiers } from './state.ts';
import { mdApi } from './net.ts';
import { renderOptionsHtml, bindOptionButtons, showError, showStreakToast, revealHeadFor } from './render.ts';
import { buildResultActionsHtml, bindResultActions, closeResultCardModal } from './result.ts';
import type { BattleState, BotStep, QuestionItem, StartBattleCfg } from './types.ts';

let B: BattleState = createBattleState();
let battleTimer: ReturnType<typeof setInterval> | null = null;
let botThinkTimer: ReturnType<typeof setTimeout> | null = null;
let revealPending: Promise<unknown> | null = null;
let timerStart = 0;

export function getBattleSnapshot(): BattleState {
  return B;
}

/* AI 难度档：三档改抢答延迟 + 正确率 + 抽题难度，与服务端 /duel/start 档位名一致 */
export const BOT_TIERS: Record<string, { min: number; max: number; acc: number; diff: number[] }> = {
  easy:   { min: 1600, max: 2600, acc: 0.55, diff: [1] },
  normal: { min: 900,  max: 1800, acc: 0.80, diff: [1, 2] },
  hard:   { min: 350,  max: 900,  acc: 0.95, diff: [2, 3] },
};

export let AI_DIFF = 'normal';
try {
  const _d = String(params.get('difficulty') || sessionStorage.getItem('md-ai-diff') || 'normal');
  if (BOT_TIERS[_d]) AI_DIFF = _d;
} catch (e) { /* ignore */ }

function botTier(): { min: number; max: number; acc: number; diff: number[] } {
  return BOT_TIERS[AI_DIFF] || BOT_TIERS.normal;
}

const BOT_NAMES_BY_LANG: Record<string, string[]> = (() => {
  const m: Record<string, string[]> = {};
  ['zh', 'en', 'ja', 'es', 'fr', 'de'].forEach((l) => {
    const v = T('train.bot_names', '');
    m[l] = v ? v.split(',') : [];
  });
  return m;
})();

function pickBotName(): string {
  const list = BOT_NAMES_BY_LANG[getLang()] || BOT_NAMES_BY_LANG.en;
  return list[Math.floor(Math.random() * list.length)];
}

/* P0-2：客户端重开前恢复 #battleCard 初始内部 DOM（结算 innerHTML 会销毁选项/计分节点）。
   module script 天然在 HTML 解析完成后执行，此处快照时机与原版内联脚本一致。 */
const BATTLE_CARD_INITIAL_HTML = (document.getElementById('battleCard') as HTMLElement | null)?.innerHTML || '';

function clearBattleHandles(): void {
  if (battleTimer) { clearInterval(battleTimer); battleTimer = null; }
  if (botThinkTimer) { clearTimeout(botThinkTimer); botThinkTimer = null; }
}

function startBattle(cfg: StartBattleCfg): void {
  if (!cfg || !cfg.questions || cfg.questions.length === 0) {
    showError('No questions available for this category.');
    return;
  }
  B = battleReducer(B, { type: 'START_BATTLE', cfg });
  // G1-2 后半段：AI/练习开局埋点（与 renderResult 的 finish_duel 同一 session_id 配对）
  if (typeof (window as any).MD_FUNNEL_TRACK === 'function') {
    (window as any).MD_FUNNEL_TRACK('start_duel', {
      surface: 'train', mode: B.practiceMode ? 'practice' : 'ai',
      entry: 'train_start', category: cfg.category || '',
    });
  }
  $id('battleStage').classList.add('active');
  $id('battleTotal').textContent = String(B.questions.length);
  $id('battleBotName').textContent = pickBotName();
  const youNameEl = $id('battleYouName');
  youNameEl.textContent = T('train.you_label', 'You');
  const pill = $id('battleTitle');
  function applyPillText(): void {
    if (!pill) return;
    pill.textContent = B.practiceMode
      ? ('⚔️ ' + T('duel.practice_title', 'Practice · not ranked'))
      : ('⚔️ ' + T('duel.ranked_title', 'AI Duel · Practice') + ' · ' + AI_DIFF);
  }
  applyPillText();
  /* P0-3：若开局早于字典就绪，pill 等 i18n:ready 后用目标语言重刷一次 */
  if (pill && document.documentElement.getAttribute('data-i18n-ready') !== 'true') {
    window.addEventListener('i18n:ready', function onPillI18nReady() {
      if (pill.textContent.indexOf('🌐') === 0) return; // 已切到在线房标题则不覆盖
      applyPillText();
      youNameEl.textContent = T('train.you_label', 'You');
    }, { once: true });
  }
  updateScores();
  if (arenaEnabled) playSfx('start');
  nextQuestion();
}

function updateScores(): void {
  $id('battleYouScore').textContent = String(B.youScore);
  $id('battleBotScore').textContent = String(B.botScore);
  $id('battleCur').textContent = String(B.idx + 1);
}

function nextQuestion(): void {
  if (B.idx >= B.questions.length) { submitResult(); return; }

  const q = B.questions[B.idx];
  const lang = getLang();
  // Prefer raw q/options when the bundle was fetched for this UI lang (_rawLang).
  // Avoid qn[lang]||qn.en falling through to a poisoned/mismatched slot.
  let text: string, options: string[];
  if (q._rawLang && q._rawLang === lang && q.q) {
    text = q.q;
    options = q.options || [];
  } else {
    text = (q.qn && (q.qn[lang] || q.qn.en)) || q.q || '';
    options = (q.op && (q.op[lang] || q.op.en)) || q.options || [];
  }
  $id('battleQuestion').textContent = text;
  $id('battleExplain').classList.remove('show');
  $id('battleExplain').innerHTML = '';
  $id('battleBotThinking').style.display = 'none';
  $id('battleActions').innerHTML = '';
  const finalBadge = document.getElementById('battleFinalBadge');
  if (finalBadge) finalBadge.classList.toggle('on', isFinalRound(B.idx, B.questions.length));

  $id('battleOptions').innerHTML = renderOptionsHtml(options);
  bindOptionButtons(onUserAnswer);

  startTimer();
  scheduleBotAnswer();   // bot 按服务端预生成的节奏独立作答，不受玩家点击影响
  renderHintButton();
}

function startTimer(): void {
  timerStart = Date.now();
  if (battleTimer) clearInterval(battleTimer);
  const fill = $id('battleTimerFill');
  const val = $id('battleTimerVal');
  battleTimer = setInterval(() => {
    const elapsed = Date.now() - timerStart;
    const left = Math.max(0, PER_QUESTION_MS - elapsed);
    const pct = (left / PER_QUESTION_MS) * 100;
    fill.style.width = pct + '%';
    val.textContent = String(Math.ceil(left / 1000));
    if (left <= 0) {
      if (battleTimer) clearInterval(battleTimer);
      battleTimer = null;
      if (!B.answered) onUserTimeout();
    }
  }, 100);
}

function scheduleBotAnswer(): void {
  if (botThinkTimer) clearTimeout(botThinkTimer);
  const plan = B.botPlan[B.idx] || { thinkMs: 1200, option: -1, gained: 0 };
  const thinking = $id('battleBotThinking');
  thinking.style.display = 'block';
  botThinkTimer = setTimeout(() => {
    botThinkTimer = null;
    thinking.style.display = 'none';
    B = battleReducer(B, { type: 'BOT_ANSWER', gained: Number(plan.gained) || 0 });
    const btns = document.querySelectorAll('.battle-opt');
    if (btns[plan.option]) btns[plan.option].classList.add('bot-pick');
    updateScores();
    maybeAdvance();
  }, plan.thinkMs);
}

function maybeAdvance(): void {
  if (!B.answered || !B.botAnswered) return;  // 等双方都落子才进下一题
  if (B.advanceScheduled) return;             // 双方谁后落子都可能触发，只排一次
  B = battleReducer(B, { type: 'SCHEDULE_ADVANCE' });
  // 揭晓请求没回来就先等它：保证玩家一定看到对错与解释
  const pending = revealPending || Promise.resolve();
  pending.then(() => { setTimeout(showNextButton, 450); },
               () => { setTimeout(showNextButton, 450); });
}

function revealRound(option: number, ms: number): void {
  const round = B.idx;
  if (B.practiceMode || !B.duelId) { revealLocal(round, option, ms); return; }
  const p = mdApi('POST', '/api/md/duel/reveal', {
    duelId: B.duelId, round, option, ms,
  }).then((r) => {
    paintReveal(r);
    return r;
  }).catch((e: any) => {
    /* 揭晓失败不阻塞对局：结算时 /duel/result 仍会给出完整结果 */
    console.warn('[duel reveal]', e && (e.msg || e.message));
  });
  revealPending = p;
}

/* 练习模式（无服务端对局）用本地题库的 ans 判分，公式与服务端一致 */
function revealLocal(round: number, option: number, ms: number): void {
  const q = B.questions[round];
  if (!q || typeof q.ans !== 'number' || q.ans < 0) return;
  const correct = option === q.ans;
  const before = localStreakBefore(B.questions, B.answers, round);
  const step = streakStep(before, correct);
  const roundM = isFinalRound(round, B.questions.length) ? FINAL_MULT : 1;
  const gained = scoreAt(correct, ms, round, B.questions.length, before);
  paintReveal({
    round, yourOption: option, correctOption: q.ans, correct,
    yourGained: gained, mult: roundM,
    streak: step.streak, streakMult: step.mult, totalMult: roundM * step.mult,
    explain: q.explain || q.ex || null,
  });
}


function paintReveal(r: any): void {
  /* P1-9：这里是对错唯一落点 —— 服务端揭晓与本地练习降级都汇到 paintReveal */
  markTier(r && r.round, r && r.correct);
  B = battleReducer(B, { type: 'APPLY_REVEAL', reveal: r });
  if (arenaEnabled) playSfx(r && r.correct ? 'win' : 'lose');
  const btns = document.querySelectorAll('.battle-opt');
  const ci = Number(r.correctOption);
  const yi = Number(r.yourOption);
  if (btns[ci] && ci >= 0) btns[ci].classList.add('correct');
  if (yi >= 0 && !r.correct && btns[yi]) btns[yi].classList.add('wrong');

  updateScores();

  const roundQ = B.questions[r.round];
  const roundOpts: string[] = (roundQ && (roundQ.options as string[])) || [];
  const head = revealHeadFor(r, roundOpts);
  const ex = $id('battleExplain');
  ex.innerHTML = head + (r.explain
    ? '<div class="ex-text">' + escHtml(String(r.explain)) + '</div>' : '');
  ex.classList.add('show');

  /* P1-10：连对 3 题起飘火，服务端揭晓与本地降级共用同一入口 */
  const stk = Number(r.streak) || 0;
  if (r.correct && stk >= STREAK_FIRE_AT) showStreakToast(stk);
}


/* T7：提示按钮移出 #battleActions（紧邻 2×2 选项区易误触），改挂 #battleCard 外的 #arenaHintSlot。
   #arenaHintSlot 不在 #battleCard 内，restartAiBattle 还原 innerHTML 与 nextQuestion 清空 battleActions 都不会误伤它；
   同时必须由 clearTrainHintSlot 在作答/超时/交卷时显式收起，防留场误点。 */
function clearTrainHintSlot(): void {
  const slot = document.getElementById('arenaHintSlot') as HTMLElement | null;
  if (slot) { slot.hidden = true; slot.innerHTML = ''; }
}

function renderHintButton(): void {
  const slot = arenaEnabled ? document.getElementById('arenaHintSlot') as HTMLElement | null : null;
  const host = slot || document.getElementById('battleActions');
  if (!host) return;
  host.innerHTML = '';
  if (slot) slot.hidden = true;
  if (B.practiceMode || B.hintUsed >= B.hintMax || B.phase !== 'question' || B.answered) return;
  const btn = document.createElement('button');
  btn.className = 'btn battle-hint';
  btn.style.display = 'inline-flex';
  btn.style.alignItems = 'center';
  btn.style.justifyContent = 'center';
  btn.style.gap = '6px';
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>';
  const hintLabel = document.createElement('span');
  hintLabel.textContent = T('duel.hint', 'Hint') + ' −' + B.hintCost + ' ' +
    T('duel.coins', 'coins') + ' (' + (B.hintMax - B.hintUsed) + ')';
  btn.appendChild(hintLabel);
  btn.addEventListener('click', () => {
    if (B.answered || B.phase !== 'question' || btn.disabled || !B.duelId) return;
    btn.disabled = true;
    mdApi('POST', '/api/md/duel/hint', { duelId: B.duelId, round: B.idx })
      .then((r) => {
        B = battleReducer(B, { type: 'USE_HINT', hintsUsed: Number(r.hintsUsed) });
        /* 用户在提示请求在途时已作答/翻题：只记账提示次数，不覆盖已揭晓解析、不把按钮复活 */
        if (B.answered || B.phase !== 'question') { renderHintButton(); return; }
        (r.exclude || []).forEach((i: number) => {
          const b = document.querySelector('.battle-opt[data-idx="' + i + '"]') as HTMLButtonElement | null;
          if (b) { b.classList.add('hint-excluded'); b.disabled = true; }
        });
        const ex = $id('battleExplain');
        ex.innerHTML = T('duel.hint_ok', 'Two wrong answers removed. Choose quickly!');
        ex.classList.add('show');
        renderHintButton();
      })
      .catch((e: any) => {
        if (B.answered || B.phase !== 'question') { renderHintButton(); return; }
        btn.disabled = false;
        const msg = (e && e.msg) || '';
        const text = msg === 'login_required' ? T('duel.hint_login', 'Sign in to use hints.') :
                     msg === 'insufficient_coins' ? T('duel.hint_no_coins', 'Not enough coins.') :
                     (T('duel.hint_fail', 'Hint unavailable. ') + escHtml(e && e.message));
        const ex = $id('battleExplain');
        ex.innerHTML = text;
        ex.classList.add('show');
      });
  });
  host.appendChild(btn);
  if (slot) slot.hidden = false;
}

function onUserAnswer(idx: number): void {
  if (B.answered) return;
  const ms = Math.max(0, Date.now() - timerStart);
  B = battleReducer(B, { type: 'USER_ANSWER', option: idx, ms });
  if (battleTimer) { clearInterval(battleTimer); battleTimer = null; }
  const btns = document.querySelectorAll('.battle-opt');
  if (btns[idx]) btns[idx].classList.add('picked');
  Array.prototype.forEach.call(btns, (b: HTMLButtonElement) => { b.disabled = true; });
  $id('battleActions').innerHTML = '';
  clearTrainHintSlot();
  if (arenaEnabled) playSfx('place');
  revealRound(idx, ms);
  maybeAdvance();
}

function onUserTimeout(): void {
  if (B.answered) return;
  B = battleReducer(B, { type: 'USER_ANSWER', option: -1, ms: PER_QUESTION_MS });
  const btns = document.querySelectorAll('.battle-opt');
  Array.prototype.forEach.call(btns, (b: HTMLButtonElement) => { b.disabled = true; });
  $id('battleActions').innerHTML = '';
  clearTrainHintSlot();
  revealRound(-1, PER_QUESTION_MS);
  maybeAdvance();   // bot 定时器照常跑完，不因玩家超时被取消
}

function showNextButton(): void {
  const isLast = B.idx >= B.questions.length - 1;
  const label = isLast ? T('battle.see_result', 'See Result') : T('battle.next', 'Next →');
  $id('battleActions').innerHTML =
    '<button class="btn" id="battleNext">' + label + '</button>';
  $id('battleNext').addEventListener('click', () => {
    if (isLast) { submitResult(); return; }
    B = battleReducer(B, { type: 'NEXT_ROUND' });
    updateScores();
    nextQuestion();
  });
}

function submitResult(): void {
  if (B.submitting) return;
  B = battleReducer(B, { type: 'SUBMIT_START' });
  clearTrainHintSlot();
  /* P1-9：题已答满先落段位（localStorage 同步写，不存在竞态） */
  flushTiers();
  clearBattleHandles();
  const answers = [];
  for (let i = 0; i < B.questions.length; i++) {
    const a = B.answers[i];
    answers.push(a ? { option: a.option, ms: a.ms } : { option: -1, ms: PER_QUESTION_MS });
  }
  if (B.practiceMode) { renderResult(localPracticeResult(answers)); return; }
  const card = $id('battleCard');
  card.innerHTML = '<div class="battle-result"><h2>' + T('duel.settling', 'Settling…') + '</h2>' +
    '<p>' + T('duel.settling_sub', 'Saving practice result (no rating or coins).') + '</p></div>';
  mdApi('POST', '/api/md/duel/result', { duelId: B.duelId, answers })
    .then((r) => { renderResult(r); })
    .catch((e: any) => {
      B = battleReducer(B, { type: 'SUBMIT_FAIL' });
      card.innerHTML = '<div class="battle-result"><h2>😕 ' + T('duel.settle_failed', 'Could not save this duel') + '</h2>' +
        '<p>' + escHtml(e && e.message) + '</p><div class="battle-actions">' +
        '<button class="btn" id="battleRetry">' + T('duel.retry', 'Retry') + '</button>' +
        '<button class="btn ghost" id="battleReload">🔁 ' + T('train.battle_retry', 'Play again') + '</button>' +
        '</div></div>';
      const rb = document.getElementById('battleRetry');
      if (rb) rb.addEventListener('click', submitResult);
      const rl = document.getElementById('battleReload');
      // P1-1：重开也走客户端状态机 reset，不整页刷新
      if (rl) rl.addEventListener('click', restartAiBattle);
    });
}

function localPracticeResult(answers: Array<{ option: number; ms: number }>): ReturnType<typeof computePracticeResult> {
  return computePracticeResult(B.questions, B.botPlan, answers);
}

function renderResult(r: any): void {
  const outcome = r.outcome || 'draw';
  // W1-1：完局漏斗事件（训练/AI 对局主引擎）
  if (typeof (window as any).MD_FUNNEL_TRACK === 'function') {
    (window as any).MD_FUNNEL_TRACK('finish_duel', {
      surface: 'train', mode: B.practiceMode ? 'practice' : 'ai',
      score: Number(r.youScore) || 0, total: (B.questions || []).length,
      outcome: outcome,
      duration_ms: (B.answers || []).reduce((a, x) => a + (Number(x && x.ms) || 0), 0),
    });
  }
  B = battleReducer(B, { type: 'SHOW_RESULT' });
  const title = outcome === 'win' ? T('battle.you_win', '🎉 You win!') :
                outcome === 'lose' ? T('battle.you_lose', '😔 You lose. Try again!') :
                T('battle.draw', '🤝 Draw!');
  let chips = '';
  if (r.practice) {
    chips = '<span class="res-chip">' + T('duel.practice_note', 'Practice mode · no rank or coins') + '</span>';
  } else {
    chips += '<span class="res-chip">' + T('duel.rating', 'Rating') + ' ' +
      (r.rating != null ? r.rating : '—') +
      (r.ratingDelta ? ' (' + (r.ratingDelta > 0 ? '+' : '') + r.ratingDelta + ')' : '') + '</span>';
    if (r.tier) chips += '<span class="res-chip">' + escHtml(String(r.tier)) + '</span>';
    if (r.coinsEarned) chips += '<span class="res-chip">+' + r.coinsEarned + ' ' + T('duel.coins', 'coins') + '</span>';
  }
  const youVal = r.youScore, botVal = r.botScore;
  $id('battleCard').innerHTML =
    '<div class="battle-result ' + outcome + '">' +
      '<h2>' + title + '</h2>' +
      '<div class="score-big">' + youVal + ' : ' + botVal + '</div>' +
      '<p>' + T('duel.score_note', zhOnly('答对 5~15 分（越快越高），第 10 题双倍。',
        'Correct = 5–15 pts by speed · final question ×2.')) + '</p>' +
      '<div class="res-meta">' + chips + '</div>' +
      '<div id="resReviewSlot"></div>' +
      '<div class="battle-actions">' + buildResultActionsHtml(true) + '</div>' +
      '<p class="res-share-note" id="resShareNote" role="status" aria-live="polite"></p>' +
    '</div>';
  bindResultActions({
    ai: true, questions: B.questions, revealCache: B.revealCache,
    perQuestion: r.perQuestion || null, answers: B.answers,
    youScore: Number(youVal) || 0, botScore: Number(botVal) || 0,
    category: cat || 'general', totalRounds: B.questions.length,
  }, { onPlayAgain: restartAiBattle, getRoomCode: () => '' });
}

export function restartAiBattle(): void {
  clearBattleHandles();
  revealPending = null;
  B = battleReducer(B, { type: 'RESET_FOR_RESTART' });
  resetTiers();
  const card = document.getElementById('battleCard');
  if (card && BATTLE_CARD_INITIAL_HTML) card.innerHTML = BATTLE_CARD_INITIAL_HTML;
  const fb = document.getElementById('battleFinalBadge');
  if (fb) fb.classList.remove('on');
  const tf = document.getElementById('battleTimerFill');
  if (tf) tf.style.width = '100%';
  const tv = document.getElementById('battleTimerVal');
  if (tv) tv.textContent = String(Math.ceil(PER_QUESTION_MS / 1000));
  const bt = document.getElementById('battleBotThinking');
  if (bt) bt.style.display = 'none';
  const be = document.getElementById('battleExplain');
  if (be) { be.classList.remove('show'); be.innerHTML = ''; }
  closeResultCardModal();
  startAiBattle(cat);
}

export function startAiBattle(category: string): void {
  mdApi('POST', '/api/md/duel/start', {
    category, difficulty: AI_DIFF, lang: getLang(),
  }).then((d) => {
    if (!d || !d.duelId || !d.questions || d.questions.length < TOTAL_ROUNDS) {
      throw new Error('bad start payload');
    }
    const lang = getLang();
    const questions: QuestionItem[] = d.questions.map((q: any) => ({
      q: q.q, options: q.options, _qid: q.qid, _rawLang: lang,
      diff: ({ easy: 1, medium: 2, hard: 3 } as Record<string, number>)[q.difficulty] || 2,
      ans: -1, ex: null, explain: '',
    }));
    startBattle({
      questions, bot: d.bot as BotStep[], duelId: d.duelId, practice: false,
      hintMax: (d.hint && d.hint.maxPerDuel) || 2,
      hintCost: (d.hint && d.hint.cost) || 20,
    });
  }).catch((err: any) => {
    /* 降级路径：后端不可用绝不白屏，改成明确的「练习模式 · 不计战绩」。 */
    console.warn('[MD duel] 服务端开局失败，降级练习模式：', err && err.message);
    startPracticeBattle(category);
  });
}

export function startPracticeBattle(category: string): void {
  const Q = (window as any).MemoryDuelQuiz;
  function build(rawPool: QuestionItem[]): void {
    let pool = rawPool;
    const tier = botTier();
    const filtered = pool.filter((q) => !q.diff || tier.diff.indexOf(q.diff) >= 0);
    if (filtered.length >= TOTAL_ROUNDS) pool = filtered;
    pool = shuffleArr(pool.slice()).slice(0, TOTAL_ROUNDS);
    // P1-10：bot 按自己的答题序列推进连击，与服务端 botAnswerFor 同口径
    let botStreak = 0;
    const bot: BotStep[] = pool.map((q, qi) => {
      const n = (q.options || []).length || 4;
      const correct = Math.random() < tier.acc;
      let option = q.ans as number;
      const wrong: number[] = [];
      if (!correct) {
        for (let i = 0; i < n; i++) if (i !== q.ans) wrong.push(i);
        option = wrong.length ? wrong[Math.floor(Math.random() * wrong.length)] : (q.ans as number);
      }
      const thinkMs = Math.round(tier.min + Math.random() * (tier.max - tier.min));
      const before = botStreak;
      const step = streakStep(before, correct);
      botStreak = step.streak;
      const gained = scoreAt(correct, thinkMs, qi, pool.length, before);
      return { thinkMs, option, correct, streak: step.streak, gained };
    });
    startBattle({ questions: pool, bot, practice: true });
  }
  if (!Q || !Q.fetchBundle) {
    window.addEventListener('memoryduel-quiz-ready', function once() {
      startPracticeBattle(category);
    }, { once: true });
    return;
  }
  try { if (Q.setLang) Q.setLang(getLang()); } catch (e) { /* ignore */ }
  const curLang = (Q.getLang && Q.getLang()) || 'en';
  const pool = ((Q.byCategory && Q.byCategory(category)) || [])
    .filter((q: QuestionItem) => !q._rawLang || q._rawLang === curLang);
  if (pool.length >= TOTAL_ROUNDS) { build(pool); return; }
  Q.fetchBundle(category, 1).then((arr: QuestionItem[]) => {
    if (arr && arr.length && Q.QUESTIONS) {
      for (let i = 0; i < arr.length; i++) Q.QUESTIONS.push(arr[i]);
    }
    const p2 = ((Q.byCategory && Q.byCategory(category)) || [])
      .filter((q: QuestionItem) => !q._rawLang || q._rawLang === curLang);
    if (p2.length) build(p2);
    else showError('"' + category + '" ' + T('battle.quiz_empty_inline', 'Quiz bank is empty. Please choose another category.'));
  }).catch((e: any) => {
    console.error('[MD fetchBundle catch]', e);
    showError(T('battle.load_failed', 'Failed to load quiz data. Please refresh and try again.'));
  });
}
