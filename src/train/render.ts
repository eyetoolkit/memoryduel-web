/**
 * P1-1：通用 DOM 渲染辅助（选项 HTML 转义、错误卡、连对飘火）。
 */
import { $id, escHtml, T, zhOnly } from './i18n.ts';
import { STREAK_FIRE_AT } from './score.ts';

export { STREAK_FIRE_AT };

export function renderOptionsHtml(options: string[]): string {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  let optsHtml = '';
  for (let i = 0; i < options.length; i++) {
    optsHtml +=
      '<button class="battle-opt" data-idx="' + i + '"' + (i < 4 ? ' aria-keyshortcuts="' + (i + 1) + '"' : '') + '>' +
        '<span class="opt-letter">' + (letters[i] || '?') + '</span>' +
        (i < 4 ? '<kbd class="opt-num" aria-hidden="true">' + (i + 1) + '</kbd>' : '') +
        '<span>' + escHtml(options[i]) + '</span>' +
      '</button>';
  }
  return optsHtml;
}

export function bindOptionButtons(onPick: (idx: number) => void): void {
  const optsEl = $id('battleOptions');
  Array.prototype.forEach.call(optsEl.querySelectorAll('.battle-opt'), (btn: Element) => {
    btn.addEventListener('click', () => onPick(parseInt((btn as HTMLElement).dataset.idx || '0', 10)));
  });
}

export function showError(msg: string): void {
  const stage = document.getElementById('battleStage');
  if (!stage) { alert(msg); return; }
  stage.classList.add('active');
  /* T7：错误卡展示时同步收起 arena 提示槽，避免提示按钮悬在错误提示上方 */
  const hintSlot = document.getElementById('arenaHintSlot') as HTMLElement | null;
  if (hintSlot) { hintSlot.hidden = true; hintSlot.innerHTML = ''; }
  const card = $id('battleCard');
  /* 安全：msg 可能拼自 URL 参数（如 ?cat=），必须统一 escHtml 防反射型 DOM XSS */
  card.innerHTML =
    '<div style="text-align:center;padding:40px 20px">' +
      '<h2 style="color:#dc2626;margin-bottom:12px">⚠️ Error</h2>' +
      '<p style="color:#5b6079;margin-bottom:20px">' + escHtml(msg) + '</p>' +
      '<button class="btn" data-go-lobby="1">Back to Lobby</button>' +
    '</div>';
}

/* P1-10：连对 3 题起飘一个 🔥 提示。动态创建、1.4s 后自毁，重复触发先移除旧节点 */
export function showStreakToast(n: number): void {
  const old = document.getElementById('streakToast');
  if (old && old.parentNode) old.parentNode.removeChild(old);
  const el = document.createElement('div');
  el.id = 'streakToast';
  el.className = 'streak-toast';
  const fallback = '🔥 {n} in a row';
  let msg = fallback;
  try {
    /* window.t(key, vars, lang, fallback) —— 第 2 参才是插值变量，第 4 参才是兜底 */
    if ((window as any).t) msg = (window as any).t('duel.streak_toast', { n: n }, undefined, fallback) || fallback;
  } catch (e) { /* ignore */ }
  el.textContent = String(msg).replace(/\{n\}/g, String(n));
  document.body.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 1400);
}

export function revealHeadFor(r: any, optionsOfRound: string[]): string {
  let head: string;
  const ci = Number(r.correctOption);
  const yi = Number(r.yourOption);
  if (r.correct) {
    const dbl = (Number(r.mult) || 1) > 1
      ? ' <i class="ex-x2">×' + (Number(r.mult) || 1) + '</i>' : '';
    const sm = Number(r.streakMult) || 1;
    const fire = sm > 1 ? ' <i class="ex-streak">🔥 ×' + sm + '</i>' : '';
    head = '<b class="ex-ok">✓ ' +
           T('duel.correct', zhOnly('答对', 'Correct')) + dbl + fire +
           ' +' + (Number(r.yourGained) || 0) + '</b>';
  } else if (yi < 0) {
    head = '<b class="ex-bad">⏱ ' +
           T('duel.timeout', zhOnly('时间到', 'Time up')) + '</b> ' +
           T('duel.answer_was', zhOnly('正确答案是', 'The answer was')) + ' ' +
           escHtml(String(optionsOfRound[ci] || ''));
  } else {
    /* P0-2：答错也直接展示正确答案文本（aria-live 同步播报给读屏），解析进复盘四要素 */
    const wAns = (ci >= 0 && optionsOfRound[ci] != null) ? String(optionsOfRound[ci]) : '';
    head = '<b class="ex-bad">✕ ' +
           T('duel.wrong', zhOnly('答错', 'Not quite')) + '</b>' +
           (wAns ? ' · ' + T('duel.answer_was', zhOnly('正确答案是', 'The answer was')) +
             ' <b>' + escHtml(wAns) + '</b>' : '');
  }
  return head;
}
