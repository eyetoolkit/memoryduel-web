/**
 * P1-1：完局复盘与分享回流组件胶水层（P0-2 原逻辑原样抽离）。
 * 数据源全部来自本局内存，不额外请求 reveal/result；重资源按需动态 import。
 */
import { $id, T, escHtml, getLang, homeUrl } from './i18n.ts';
import type { ResultActionHooks, ResultBindOptions } from './types.ts';

/** 运行时 URL 动态 import：避免 Rollup/Vite 把 public 下的路径当构建期模块打包 */
export function runtimeImport(url: string): Promise<any> {
  return import(/* @vite-ignore */ url);
}

let duelResultModP: Promise<any> | null = null;
function loadDuelResultMod(): Promise<any> {
  const w = window as any;
  if (w.MDDuelResult) return Promise.resolve(w.MDDuelResult);
  if (!duelResultModP) {
    const url = '/js/duel-result.mjs?v=1';
    duelResultModP = runtimeImport(url).then((m) => {
      return w.MDDuelResult || m;
    }).catch((e) => { duelResultModP = null; throw e; });
  }
  return duelResultModP;
}

let shareCardJsP: Promise<any> | null = null;
function loadShareCardJs(): Promise<any> {
  const w = window as any;
  if (w.ShareCard) return Promise.resolve(w.ShareCard);
  if (!shareCardJsP) {
    shareCardJsP = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/shared/share-card.js?v=1';
      s.async = true;
      s.onload = () => {
        if (w.ShareCard) resolve(w.ShareCard);
        else { shareCardJsP = null; reject(new Error('sharecard unavailable')); }
      };
      s.onerror = () => { shareCardJsP = null; reject(new Error('sharecard load failed')); };
      document.head.appendChild(s);
    });
  }
  return shareCardJsP;
}

function reviewLabels(): Record<string, string> {
  return {
    review: T('duel.review', 'Review all questions'),
    correct: T('duel.correct', 'Correct'),
    wrong: T('duel.wrong', 'Wrong'),
    yourAnswer: T('daily.your_answer', 'Your pick'),
    rightAnswer: T('daily.right_answer', 'Correct answer'),
    noAnswer: T('daily.no_answer', 'No answer'),
    youScore: T('duel.your_score', 'You'),
    botScore: T('duel.bot_score', 'AI'),
  };
}

function shareUrlFor(category: string): string {
  return location.origin + '/train?cat=' + encodeURIComponent(category || 'general') +
    '&lang=' + encodeURIComponent(getLang()) + '&ref=share';
}

function setResultNote(text: string): void {
  const n = document.getElementById('resShareNote');
  if (n) n.textContent = text || '';
}

function flashBtnLabel(btn: HTMLElement | null, tempText: string): void {
  if (!btn) return;
  const orig = btn.textContent;
  btn.textContent = tempText;
  setTimeout(() => { btn.textContent = orig; }, 1800);
}

function legacyCopyText(text: string, onOk: () => void): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  if (ta.parentNode) ta.parentNode.removeChild(ta);
  if (ok) { onOk(); return; }
  try { window.prompt(T('daily.share_copy_prompt', 'Copy your result:'), text); } catch (e) { /* ignore */ }
  setResultNote(T('duel.copy_manual', 'Select and copy'));
}

function copyResultText(text: string, onOk: () => void): void {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onOk, () => legacyCopyText(text, onOk));
  } else {
    legacyCopyText(text, onOk);
  }
}

function buildResultShareModel(opts: ResultBindOptions, m: any, hooks: ResultActionHooks): { text: string; url: string; card: any } {
  const items = m.buildReviewItems(opts);
  const cells = items.map((it: any) => !!it.correct).slice(0, 10);
  const total = cells.length || (Number(opts.totalRounds) || 10);
  const correctCount = cells.filter(Boolean).length;
  const url = shareUrlFor(opts.category);
  const cta = T('bd.share_card_cta', 'Can you beat my score?');
  const text = m.buildShareText({
    correctCount, total,
    youScore: opts.youScore, botScore: opts.botScore,
    cells, url, ctaLabel: cta,
  });
  const scoreLine = T('bd.score', '{n} / {total} correct')
    .replace('{n}', String(correctCount)).replace('{total}', String(total));
  const card = m.buildShareCard({
    youScore: opts.youScore, botScore: opts.botScore,
    cells, scoreLine,
    subtitle: opts.ai ? T('train.ai_battle', 'AI Battle') : ('Room ' + (hooks.getRoomCode() || '')),
    ctaLabel: cta,
    cardUrl: 'www.memoryduel.com/train?cat=' + encodeURIComponent(opts.category || 'general'),
  });
  return { text, url, card };
}

function doShareResultText(opts: ResultBindOptions, btn: HTMLElement, hooks: ResultActionHooks): void {
  loadDuelResultMod().then((m) => {
    const model = buildResultShareModel(opts, m, hooks);
    const onCopied = () => {
      setResultNote('✓ ' + T('daily.share_done', 'Copied'));
      flashBtnLabel(btn, '✓ ' + T('daily.share_done', 'Copied'));
      if (typeof (window as any).MD_FUNNEL_TRACK === 'function') (window as any).MD_FUNNEL_TRACK('share', { surface: 'train', type: 'text' });
    };
    if (navigator.share) {
      navigator.share({ text: model.text }).then(() => {
        if (typeof (window as any).MD_FUNNEL_TRACK === 'function') (window as any).MD_FUNNEL_TRACK('share', { surface: 'train', type: 'text' });
      }).catch((err) => {
        if (err && err.name === 'AbortError') return;
        copyResultText(model.text, onCopied);
      });
      return;
    }
    copyResultText(model.text, onCopied);
  }).catch(() => { setResultNote(T('bd.share_copy_failed', 'Copy failed — please copy manually.')); });
}

export function closeResultCardModal(): void {
  const modal = document.getElementById('resCardModal');
  if (modal) modal.hidden = true;
}

function openResultCardModal(canvas: HTMLCanvasElement, sc: any): void {
  let modal = document.getElementById('resCardModal') as any;
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'resCardModal';
    modal.className = 'res-card-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML =
      '<div class="rcm-backdrop" data-rcm-close="1"></div>' +
      '<div class="rcm-box">' +
        '<img class="rcm-img" id="rcmImg" alt="' + escHtml(T('dc.share_alt', 'Score card preview')) + '">' +
        '<div class="rcm-actions">' +
          '<button type="button" class="btn" id="rcmDownload">⬇ ' + escHtml(T('dc.share_download', 'Download image')) + '</button>' +
          '<button type="button" class="btn ghost" id="rcmClose">' + escHtml(T('md.share_close', 'Close')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target && target.getAttribute('data-rcm-close')) { closeResultCardModal(); return; }
      if (target && target.id === 'rcmClose') { closeResultCardModal(); return; }
      if (target && target.id === 'rcmDownload' && modal.__canvas && modal.__sc) {
        modal.__sc.downloadCard(modal.__canvas, 'memoryduel-duel-card.png', 'memory');
        setResultNote(T('bd.share_card_saved', 'Result card saved!'));
        flashBtnLabel(target.closest('button'), '✓ ' + T('bd.share_card_saved', 'Result card saved!'));
      }
    });
    document.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modal && !modal.hidden) closeResultCardModal();
    });
  }
  modal.__canvas = canvas;
  modal.__sc = sc;
  const img = document.getElementById('rcmImg') as HTMLImageElement | null;
  if (img) img.src = sc.toDataURL ? sc.toDataURL(canvas) : canvas.toDataURL('image/png');
  modal.hidden = false;
  const dl = document.getElementById('rcmDownload') as HTMLElement | null;
  if (dl && dl.focus) { try { dl.focus({ preventScroll: true }); } catch (e) { try { dl.focus(); } catch (e2) { /* ignore */ } } }
}

function doShareResultCard(opts: ResultBindOptions, btn: HTMLElement, hooks: ResultActionHooks): void {
  Promise.all([loadDuelResultMod(), loadShareCardJs()]).then((rs) => {
    const m = rs[0], sc = rs[1];
    const model = buildResultShareModel(opts, m, hooks);
    const cv = document.createElement('canvas');
    sc.renderCard(cv, model.card, 'memory');
    openResultCardModal(cv, sc);
    if (typeof (window as any).MD_FUNNEL_TRACK === 'function') (window as any).MD_FUNNEL_TRACK('share', { surface: 'train', type: 'card' });
  }).catch(() => {
    /* 卡片引擎加载/渲染失败时降级为文字分享，保证回流不中断 */
    doShareResultText(opts, btn, hooks);
  });
}

/* 动态加载 challenge-report.mjs：按钮绝不加 data-challenge-create，防一次点击发出两张战书 */
function doCreateChallenge(category: string, btn: HTMLElement, isRecall: boolean): void {
  if (!btn || (btn as HTMLButtonElement).disabled) return;
  const btnEl = btn as HTMLButtonElement;
  const orig = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = T('challenge.loading', 'Loading…');
  runtimeImport('/js/challenge-report.mjs?v=1').then((m) => {
    const ch = (window as any).MD_CHALLENGE || (m && m.MD_CHALLENGE);
    if (!ch || typeof ch.createChallengeAndGo !== 'function') throw new Error('challenge api missing');
    return ch.createChallengeAndGo(isRecall
      ? { mode: 'recall', category: 'general', lang: getLang() }
      : { category: category || 'general', lang: getLang() });
  }).then((id) => {
    /* 成功已跳 /r/<id>；返回 null（失败/开关关闭）时恢复按钮可点 */
    if (!id) { btnEl.disabled = false; btnEl.textContent = orig; }
  }).catch(() => {
    btnEl.disabled = false;
    btnEl.textContent = orig;
    setResultNote(T('challenge.net_err', 'Network error, please retry'));
  });
}

export function buildResultActionsHtml(isAi: boolean): string {
  return (isAi
    ? '<button type="button" class="btn" id="resPlayAgain">🔁 ' + escHtml(T('train.battle_retry', 'Play again')) + '</button>'
    : '') +
    '<button type="button" class="btn ghost" id="resShareText">📣 ' + escHtml(T('daily.share', 'Share result')) + '</button>' +
    '<button type="button" class="btn ghost" id="resShareCard">🖼️ ' + escHtml(T('bd.share_card', 'Save result card')) + '</button>' +
    '<button type="button" class="btn ghost" id="resChallenge">⚔️ ' + escHtml(T('challenge.create', 'Send a challenge')) + '</button>' +
    '<button type="button" class="btn ghost" id="resRecall" hidden>🧠 ' + escHtml(T('challenge.rc_chip', 'Recall Duel')) + '</button>' +
    '<button type="button" class="btn ghost" data-res-home="1">← ' + escHtml(T('battle.back_lobby', 'Back to Lobby')) + '</button>';
}

export function bindResultActions(opts: ResultBindOptions, hooks: ResultActionHooks): void {
  opts.lang = opts.lang || getLang();
  loadDuelResultMod().then((m) => {
    const items = m.buildReviewItems(opts);
    const slot = document.getElementById('resReviewSlot');
    if (slot) slot.innerHTML = m.reviewHtml(items, reviewLabels());
  }).catch(() => { /* ignore */ });

  const again = document.getElementById('resPlayAgain');
  if (again) again.addEventListener('click', hooks.onPlayAgain);
  const st = document.getElementById('resShareText') as HTMLElement | null;
  if (st) st.addEventListener('click', () => doShareResultText(opts, st, hooks));
  const scBtn = document.getElementById('resShareCard') as HTMLElement | null;
  if (scBtn) scBtn.addEventListener('click', () => doShareResultCard(opts, scBtn, hooks));
  const chBtn = document.getElementById('resChallenge') as HTMLElement | null;
  if (chBtn) chBtn.addEventListener('click', () => doCreateChallenge(opts.category, chBtn, false));
  const rcBtn = document.getElementById('resRecall') as HTMLButtonElement | null;
  if (rcBtn) {
    rcBtn.addEventListener('click', () => doCreateChallenge('general', rcBtn, true));
    runtimeImport('/js/recall-mode.mjs?v=1').then((m) => {
      if (m && typeof m.recallEnabled === 'function' && m.recallEnabled()) rcBtn.hidden = false;
    }).catch(() => { /* ignore */ });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-res-home]'), (b: Element) => {
    b.addEventListener('click', () => { location.href = homeUrl(); });
  });
}

export function resetResultNoteIfPresent(): void {
  const n = $id('resShareNote');
  if (n) n.textContent = '';
}
